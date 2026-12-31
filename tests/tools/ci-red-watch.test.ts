// Oracle of scripts/ci-red-watch.mjs: every test runs the real script as a child process against the fake gh (F2),
// so no test reaches the network or a real repository.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fingerprint } from '../../shared/domain/fingerprint.ts';
import { createFakeGh, type FakeGh, type FakeIssue, type FakeRun } from '../support/fake-gh-kit.ts';

const SCRIPT = join(import.meta.dirname, '..', '..', 'scripts', 'ci-red-watch.mjs');
const REPO = 'hieplam/tribe';
const TITLE = 'CI red on the default branch: ci';
const HASH = fingerprint(REPO, 'ci-red ci', 'test: Unit tests');
const MARKER = `<!-- fingerprint:${HASH} -->`;
const runUrl = (id: number) => `https://github.com/hieplam/tribe/actions/runs/${id}`;

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

function redRun(patch: Partial<FakeRun> = {}): FakeRun {
  const id = patch.databaseId ?? 100;
  return {
    databaseId: id,
    workflowName: 'ci',
    status: 'completed',
    conclusion: 'failure',
    event: 'push',
    headBranch: 'main',
    headSha: 'a'.repeat(40),
    createdAt: '2026-11-10T10:00:00Z',
    url: runUrl(id),
    jobs: [
      { name: 'lint', conclusion: 'success', steps: [{ name: 'Lint', conclusion: 'success' }] },
      { name: 'test', conclusion: 'failure', steps: [{ name: 'Install', conclusion: 'success' }, { name: 'Unit tests', conclusion: 'failure' }] },
    ],
    failedLog: 'test\tUnit tests\t2026-11-10T10:01:02.1234567Z \u{1b}[31mFAIL\u{1b}[0m shared/x.test.ts\n',
    ...patch,
  };
}

function ciIssue(patch: Partial<FakeIssue> = {}): FakeIssue {
  const number = patch.number ?? 7;
  return {
    number,
    title: TITLE,
    body: MARKER,
    state: 'OPEN',
    labels: [{ name: 'ci-red' }],
    comments: [],
    author: { login: 'hieplam' },
    url: `https://github.com/hieplam/tribe/issues/${number}`,
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
    closedAt: null,
    ...patch,
  };
}

function setup(seed: { runs?: FakeRun[]; issues?: FakeIssue[] } = {}) {
  const gh = createFakeGh();
  cleanups.push(() => gh.dispose());
  const w = gh.read();
  w.runs = seed.runs ?? [];
  w.issues = seed.issues ?? [];
  if (w.issues.length) w.labels.push('ci-red');
  writeFileSync(gh.world, JSON.stringify(w));
  const watch = (...args: string[]) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, LOOPS_GH_BIN: gh.script, FAKE_GH_WORLD: gh.world } });
    return { code: r.status, out: r.stdout, err: r.stderr, result: r.stdout.trim() ? JSON.parse(r.stdout.trim().split('\n').pop()!) : null };
  };
  return { gh, watch };
}

const calls = (gh: FakeGh) => gh.read().calls.map((c) => c.args.slice(0, 2).join(' '));
const WRITES = ['issue create', 'issue comment', 'issue reopen', 'label create'];
const writes = (gh: FakeGh) => calls(gh).filter((c) => WRITES.includes(c));
const NOTHING = { created: [], updated: [], reopened: [], known: [], muted: [], waiting: [] };

describe('ci-red-watch', () => {
  it('prints the usage and exits 2 with no repository, before any gh call', () => {
    const { gh, watch } = setup();
    const r = watch('--dry-run');
    expect(r.code).toBe(2);
    expect(r.err).toContain('usage: ci-red-watch.mjs -R <owner/name> [--dry-run]');
    expect(gh.read().calls).toEqual([]);
  });

  it('a green default branch costs two reading calls and writes nothing', () => {
    const { gh, watch } = setup({ runs: [redRun({ conclusion: 'success' })] });
    const r = watch('-R', REPO);
    expect(r.code).toBe(0);
    expect(r.result).toEqual({ v: 1, branch: 'main', red: [], ...NOTHING });
    expect(calls(gh)).toEqual(['repo view', 'run list']);
  });

  it('a red run opens one issue with the label, the fingerprint, the failed step and the end of the log', () => {
    const { gh, watch } = setup({ runs: [redRun()] });
    const r = watch('-R', REPO);
    expect(r.code).toBe(0);
    expect(r.result).toEqual({ v: 1, branch: 'main', red: ['ci'], ...NOTHING, created: [HASH] });
    const w = gh.read();
    expect(w.labels).toEqual(['ci-red']);
    expect(w.issues).toHaveLength(1);
    const issue = w.issues[0]!;
    expect(issue.title).toBe(TITLE);
    expect(issue.labels).toEqual([{ name: 'ci-red' }]);
    expect(issue.body.startsWith(MARKER)).toBe(true);
    expect(issue.body).toContain(`- Run: ${runUrl(100)}`);
    expect(issue.body).toContain(`- Commit: ${'a'.repeat(40)}`);
    expect(issue.body).toContain('  - test: Unit tests');
    expect(issue.body).not.toContain('lint');
    expect(issue.body).toContain('test\tUnit tests\tFAIL shared/x.test.ts'); // no colour code and no time stamp
  });

  it('only the newest finished run of a workflow counts', () => {
    const { gh, watch } = setup({
      runs: [
        redRun({ databaseId: 100, createdAt: '2026-11-10T10:00:00Z' }),
        redRun({ databaseId: 101, createdAt: '2026-11-10T11:00:00Z', conclusion: 'success' }),
        redRun({ databaseId: 102, createdAt: '2026-11-10T12:00:00Z', status: 'in_progress', conclusion: null }),
      ],
    });
    expect(watch('-R', REPO).result).toEqual({ v: 1, branch: 'main', red: [], ...NOTHING });
    expect(writes(gh)).toEqual([]);
  });

  it('a run that a pull request or a person started is no signal, and neither is a run of another branch', () => {
    const { gh, watch } = setup({
      runs: [
        redRun({ databaseId: 100, event: 'pull_request' }), // a fork can name its branch main
        redRun({ databaseId: 101, event: 'workflow_dispatch', workflowName: 'cross-platform' }),
        redRun({ databaseId: 102, headBranch: 'feat/x', workflowName: 'docs' }),
      ],
    });
    expect(watch('-R', REPO).result.red).toEqual([]);
    expect(writes(gh)).toEqual([]);
  });

  it('a red schedule run and a run that timed out count, one issue for each workflow', () => {
    const { gh, watch } = setup({
      runs: [redRun({ databaseId: 100, event: 'schedule', workflowName: 'live' }), redRun({ databaseId: 101, conclusion: 'timed_out', jobs: [{ name: 'test', conclusion: 'timed_out', steps: [] }] })],
    });
    const r = watch('-R', REPO);
    expect(r.result.red).toEqual(['ci', 'live']);
    expect(gh.read().issues.map((i) => i.title)).toEqual([TITLE, 'CI red on the default branch: live']);
  });

  it('the second pass over the same run writes nothing', () => {
    const { gh, watch } = setup({ runs: [redRun()] });
    expect(watch('-R', REPO).result.created).toEqual([HASH]);
    const before = writes(gh).length;
    expect(watch('-R', REPO).result).toEqual({ v: 1, branch: 'main', red: ['ci'], ...NOTHING, known: [HASH] });
    expect(writes(gh)).toHaveLength(before);
    expect(gh.read().issues).toHaveLength(1);
  });

  it('the next red run adds one comment to the open issue and opens no second issue', () => {
    const { gh, watch } = setup({ runs: [redRun({ databaseId: 101, createdAt: '2026-11-10T11:00:00Z' })], issues: [ciIssue({ body: `${MARKER}\n- Run: ${runUrl(100)}` })] });
    expect(watch('-R', REPO).result).toEqual({ v: 1, branch: 'main', red: ['ci'], ...NOTHING, updated: [HASH] });
    const issues = gh.read().issues;
    expect(issues).toHaveLength(1);
    expect(issues[0]!.comments).toHaveLength(1);
    expect(issues[0]!.comments[0]!.body).toContain(runUrl(101));
    expect(watch('-R', REPO).result.known).toEqual([HASH]);
    expect(gh.read().issues[0]!.comments).toHaveLength(1);
  });

  it('an open issue of the workflow ci-red-issue, with the same title and no fingerprint, is the issue of the run', () => {
    const { gh, watch } = setup({ runs: [redRun()], issues: [ciIssue({ body: `- Run: ${runUrl(100)}`, author: { login: 'app/github-actions' } })] });
    expect(watch('-R', REPO).result.known).toEqual([HASH]);
    expect(writes(gh)).toEqual([]);
  });

  it("a stranger's issue with the title and the fingerprint does not count", () => {
    const { gh, watch } = setup({ runs: [redRun()], issues: [ciIssue({ author: { login: 'stranger' } })] });
    expect(watch('-R', REPO).result.created).toEqual([HASH]);
    const issues = gh.read().issues;
    expect(issues).toHaveLength(2);
    expect(issues[0]!.comments).toEqual([]);
  });

  it('the same failure after its issue closed reopens the issue, then comments', () => {
    const { gh, watch } = setup({ runs: [redRun()], issues: [ciIssue({ state: 'CLOSED', closedAt: '2026-11-09T00:00:00Z' })] });
    expect(watch('-R', REPO).result).toEqual({ v: 1, branch: 'main', red: ['ci'], ...NOTHING, reopened: [HASH] });
    const w = gh.read();
    expect(w.issues).toHaveLength(1);
    expect(w.issues[0]!.state).toBe('OPEN');
    expect(w.issues[0]!.comments[0]!.body).toContain(runUrl(100));
    expect(writes(gh)).toEqual(['issue reopen', 'issue comment']);
  });

  it('an issue that closed after the run began waits for the next run', () => {
    const { gh, watch } = setup({ runs: [redRun()], issues: [ciIssue({ state: 'CLOSED', closedAt: '2026-11-10T10:30:00Z' })] });
    expect(watch('-R', REPO).result).toEqual({ v: 1, branch: 'main', red: ['ci'], ...NOTHING, waiting: [HASH] });
    expect(writes(gh)).toEqual([]);
  });

  it('an issue that was closed as not planned stays closed', () => {
    const { gh, watch } = setup({ runs: [redRun()], issues: [ciIssue({ state: 'CLOSED', closedAt: '2026-11-09T00:00:00Z', stateReason: 'NOT_PLANNED' })] });
    expect(watch('-R', REPO).result).toEqual({ v: 1, branch: 'main', red: ['ci'], ...NOTHING, muted: [HASH] });
    expect(writes(gh)).toEqual([]);
  });

  it('another failed job is another fingerprint: a closed issue of the old failure stays closed and a new issue opens', () => {
    const jobs = [{ name: 'build', conclusion: 'failure', steps: [{ name: 'Build', conclusion: 'failure' }] }];
    const { gh, watch } = setup({ runs: [redRun({ jobs })], issues: [ciIssue({ state: 'CLOSED', closedAt: '2026-11-09T00:00:00Z' })] });
    const other = fingerprint(REPO, 'ci-red ci', 'build: Build');
    expect(other).not.toBe(HASH);
    expect(watch('-R', REPO).result.created).toEqual([other]);
    const issues = gh.read().issues;
    expect(issues.map((i) => i.state)).toEqual(['CLOSED', 'OPEN']);
    expect(issues[1]!.body).toContain(`<!-- fingerprint:${other} -->`);
  });

  it('a log that cannot be read still opens the issue, and says so', () => {
    const { gh, watch } = setup({ runs: [redRun({ failedLog: undefined })] });
    expect(watch('-R', REPO).code).toBe(0);
    expect(gh.read().issues[0]!.body).toContain('The log could not be read.');
  });

  it('keeps the last 150 lines of the log, each cut at 300 characters, and no fence of the log ends the block', () => {
    const lines = Array.from({ length: 200 }, (_, i) => `line ${i + 1} ${'x'.repeat(400)}`);
    lines[199] = 'the end ' + '`'.repeat(4);
    const { gh, watch } = setup({ runs: [redRun({ failedLog: lines.join('\n') })] });
    expect(watch('-R', REPO).code).toBe(0);
    const body = gh.read().issues[0]!.body;
    expect(body).not.toContain('line 50 ');
    expect(body).toContain('line 51 ');
    expect(body).toContain("the end ''''");
    expect(body.match(/`{4}/g)).toHaveLength(2);
    expect(Math.max(...body.split('\n').map((l) => l.length))).toBe(300);
  });

  it('--dry-run reports what it would do and writes nothing', () => {
    const { gh, watch } = setup({ runs: [redRun()] });
    expect(watch('-R', REPO, '--dry-run').result.created).toEqual([HASH]);
    expect(gh.read().issues).toEqual([]);
    expect(writes(gh)).toEqual([]);
  });

  it('exits 1 with no result line when a gh call fails', () => {
    const { gh, watch } = setup({ runs: [redRun()] });
    const w = gh.read();
    w.failNext = ['run list'];
    writeFileSync(gh.world, JSON.stringify(w));
    const r = watch('-R', REPO);
    expect(r.code).toBe(1);
    expect(r.err).toContain('ci-red-watch: gh run list failed');
    expect(r.out).toBe('');
  });
});
