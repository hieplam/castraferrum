#!/usr/bin/env bun
// Watches the CI of the default branch (a loop of kind `command` runs it). It uses no model.
//
//   bun scripts/ci-red-watch.mjs -R <owner/name> [--dry-run]
//
// For each workflow, only the newest finished run of the default branch counts, and only a run that a push or a schedule
// started: a pull request cannot start one, so the text of a stranger never reaches an issue (CLAUDE.md, "Outside
// contributions"). A run that failed, timed out or could not start is red. For each red run, the first match wins:
//   1. an open issue with the label `ci-red` and the same title or fingerprint: one comment for a run that the issue does
//      not name yet (updated), else nothing (known)
//   2. a closed issue with the same fingerprint: closed as not planned -> nothing (muted); closed before the run began ->
//      reopen and comment (reopened); else nothing, because the next run decides (waiting)
//   3. else: a new issue with the label `ci-red` (created)
// The fingerprint (spec 2.11 of the goal-driven loop) is made from the repository, the workflow and the failed jobs with
// their failed steps, so the same failure finds its issue again. The body holds `<!-- fingerprint:<hash> -->`.
// The title and the label are those of .github/workflows/ci-red-issue.yml, so a repository with both never gets two issues for one workflow.
// Only issues by the owner (the owner part of -R) or app/github-actions count. A stranger's issue is data.
//
// The last line is the result: {"v":1,"branch","red":[<workflow>],"created","updated","reopened","known","muted","waiting"},
// each of the six a list of fingerprints. Exit 0: done, also with nothing to do. Exit 2: usage. Exit 1: a gh call failed.
// `LOOPS_GH_BIN` replaces `gh`; a path that ends in `.mjs` runs with the runtime of this script.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { fingerprint } from '../shared/domain/fingerprint.ts';

const USAGE = 'usage: ci-red-watch.mjs -R <owner/name> [--dry-run]';
const REPO = /^[\w.-]+\/[\w.-]+$/;
const LABEL = 'ci-red';
const TRUSTED_EVENTS = new Set(['push', 'schedule']);
const RED = new Set(['failure', 'timed_out', 'startup_failure']);
const LOG_LINES = 150;
const LOG_WIDTH = 300;
const FENCE = '````';

function fail(code, message) {
  process.stderr.write('ci-red-watch: ' + message + '\n');
  process.exit(code);
}

let options;
try {
  options = parseArgs({ options: { repo: { type: 'string', short: 'R' }, 'dry-run': { type: 'boolean', default: false } } }).values;
} catch (e) {
  fail(2, (e instanceof Error ? e.message : String(e)) + '\n' + USAGE);
}
const repo = options.repo ?? '';
if (!REPO.test(repo)) fail(2, USAGE);
const dryRun = options['dry-run'];
const owner = repo.split('/')[0];

/** Runs gh and returns its stdout. A failed call stops the script with exit 1, or gives null with `optional`. */
function gh(args, { optional = false } = {}) {
  const bin = process.env.LOOPS_GH_BIN || 'gh';
  const limits = { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 };
  let r;
  if (bin.endsWith('.mjs')) r = spawnSync(process.execPath, [bin, ...args], limits);
  else if (/\.(cmd|bat)$/i.test(bin)) r = spawnSync('"' + bin + '" ' + args.join(' '), { ...limits, shell: true });
  else r = spawnSync(bin, args, limits);
  if (!r.error && r.status === 0) return String(r.stdout);
  if (optional) return null;
  const why = r.error?.message ?? String(r.stderr || r.stdout || 'exit ' + r.status).trim();
  fail(1, 'gh ' + args.slice(0, 2).join(' ') + ' failed: ' + why);
}
function ghJson(args) {
  const text = gh(args);
  try {
    return JSON.parse(text);
  } catch {
    fail(1, 'gh ' + args.slice(0, 2).join(' ') + ' gave no JSON');
  }
}

const branch = ghJson(['repo', 'view', repo, '--json', 'defaultBranchRef']).defaultBranchRef?.name;
if (!branch) fail(1, 'gh repo view gave no default branch');

const runs = ghJson(['run', 'list', '-R', repo, '--branch', branch, '--limit', '100', '--json', 'databaseId,workflowName,status,conclusion,event,headSha,createdAt,url']);
const newest = new Map();
for (const run of runs) {
  if (run.status !== 'completed' || !TRUSTED_EVENTS.has(run.event)) continue;
  const seen = newest.get(run.workflowName);
  if (!seen || seen.createdAt < run.createdAt) newest.set(run.workflowName, run);
}
const red = [...newest.values()].filter((run) => RED.has(run.conclusion)).sort((a, b) => a.workflowName.localeCompare(b.workflowName));

const result = { v: 1, branch, red: red.map((run) => run.workflowName), created: [], updated: [], reopened: [], known: [], muted: [], waiting: [] };
function finish() {
  process.stdout.write(JSON.stringify(result) + '\n');
  process.exit(0);
}
if (red.length === 0) finish();

const issues = ghJson(['issue', 'list', '-R', repo, '--label', LABEL, '--state', 'all', '--limit', '200', '--json', 'number,title,body,state,stateReason,closedAt,author,comments']).filter(
  (issue) => issue.author?.login === owner || issue.author?.login === 'app/github-actions',
);
const isOpen = (issue) => String(issue.state).toUpperCase() === 'OPEN';
const marker = (hash) => '<!-- fingerprint:' + hash + ' -->';

/** One line for each failed job: its name and its failed steps. */
function failedJobs(run) {
  const jobs = ghJson(['run', 'view', String(run.databaseId), '-R', repo, '--json', 'jobs']).jobs ?? [];
  const failedSteps = (job) => (job.steps ?? []).filter((step) => RED.has(step.conclusion)).map((step) => step.name);
  return jobs
    .filter((job) => RED.has(job.conclusion))
    .map((job) => job.name + ': ' + failedSteps(job).join(', '))
    .sort();
}

/** The end of the failed log, with no colour codes, no byte order mark, no time stamps and no fence of its own. */
function logTail(run) {
  const log = gh(['run', 'view', String(run.databaseId), '-R', repo, '--log-failed'], { optional: true });
  if (log === null || log.trim() === '') return 'The log could not be read.';
  return log
    .replace(/(\x1b|\^\[)\[[0-9;]*m/g, '')
    .replace(/\u{FEFF}/gu, '')
    .replace(/\t\d{4}-[0-9T:.-]+Z /g, '\t')
    .replaceAll(FENCE, "''''")
    .trimEnd()
    .split(/\r?\n/)
    .slice(-LOG_LINES)
    .map((line) => line.slice(0, LOG_WIDTH))
    .join('\n');
}

function report(run, jobs) {
  const lines = ['- Run: ' + run.url, '- Commit: ' + run.headSha, '- Failed jobs:', ...jobs.map((job) => '  - ' + job)];
  return [...lines, '', 'The end of the failed log:', '', FENCE + 'text', logTail(run), FENCE, ''].join('\n');
}

/** Runs one writing gh call that needs a body file. */
function withBody(text, call) {
  const dir = mkdtempSync(join(tmpdir(), 'lc-ci-red-'));
  try {
    const file = join(dir, 'body.md');
    writeFileSync(file, text);
    call(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const comment = (issue, run, jobs) => withBody(report(run, jobs), (file) => gh(['issue', 'comment', String(issue.number), '-R', repo, '--body-file', file]));

for (const run of red) {
  const jobs = failedJobs(run);
  const hash = fingerprint(repo, 'ci-red ' + run.workflowName, jobs.join('; '));
  const title = 'CI red on the default branch: ' + run.workflowName;
  const same = (issue) => String(issue.body ?? '').includes(marker(hash));

  const open = issues.filter((issue) => isOpen(issue) && (issue.title === title || same(issue))).sort((a, b) => a.number - b.number)[0];
  if (open) {
    const named = [open.body, ...(open.comments ?? []).map((c) => c.body)].some((text) => String(text ?? '').includes(run.url));
    result[named ? 'known' : 'updated'].push(hash);
    if (!named && !dryRun) comment(open, run, jobs);
    continue;
  }

  const closed = issues.filter((issue) => !isOpen(issue) && same(issue)).sort((a, b) => b.number - a.number)[0];
  if (closed) {
    if (String(closed.stateReason).toUpperCase() === 'NOT_PLANNED') result.muted.push(hash);
    else if (closed.closedAt && closed.closedAt < run.createdAt) {
      result.reopened.push(hash);
      if (!dryRun) {
        gh(['issue', 'reopen', String(closed.number), '-R', repo]);
        comment(closed, run, jobs);
      }
    } else result.waiting.push(hash);
    continue;
  }

  result.created.push(hash);
  if (dryRun) continue;
  gh(['label', 'create', LABEL, '-R', repo, '--force', '--color', 'B60205', '--description', 'The CI of the default branch is red']);
  withBody(marker(hash) + '\n\n' + report(run, jobs), (file) => gh(['issue', 'create', '-R', repo, '--title', title, '--label', LABEL, '--body-file', file]));
}
finish();
