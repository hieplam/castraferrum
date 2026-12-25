// The steps of `bun run verify` on a GitHub-hosted runner with Windows or macOS (.github/workflows/cross-platform.yml, issue 563).
// The list comes from package.json, so it cannot differ from `verify`.
//
//   bun scripts/cross-platform/steps.mjs run <step>   runs one step; its output goes to reports/cross-platform/<step>.log too
//   bun scripts/cross-platform/steps.mjs summary      one table of all steps; exit 1 when one failed or did not run
import { spawn } from 'node:child_process';
import { appendFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_SPECS, readUcIds } from '../uc-coverage.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const OUT = join(ROOT, 'reports', 'cross-platform');

const REAL_CLAUDE = 'it runs the real Claude Code, which needs a login; a runner has none';
const BEYOND_LOOPBACK = 'it listens on 0.0.0.0; nothing on the runner may listen beyond 127.0.0.1';
const PRIVATE_SCRIPT = 'it runs the real epic.mjs of agent-plugins, a private repository; a runner has no credential for it';

/** What a hosted runner cannot run, whatever the system. The summary names each one, so nothing is left out in silence. */
export const LEFT_OUT = [
  { step: 'test:e2e', uc: 'UC-22', why: REAL_CLAUDE },
  { step: 'test:e2e', uc: 'UC-26', why: REAL_CLAUDE },
  { step: 'test:e2e', uc: 'UC-27', why: REAL_CLAUDE },
  { step: 'test:e2e', uc: 'UC-30', why: REAL_CLAUDE },
  { step: 'test:e2e', uc: 'UC-33', why: BEYOND_LOOPBACK },
  { step: 'test:e2e', project: 'iphone-lan', why: BEYOND_LOOPBACK },
  { step: 'test:api', test: 'a server started with --remote and no credentials', why: BEYOND_LOOPBACK },
  { step: 'test:api', test: 'the real goal check', why: PRIVATE_SCRIPT },
  { step: 'test:api', test: 'the goal service reads the committed result of', why: PRIVATE_SCRIPT },
  { step: 'test:api', test: 'the test double prints the line of the real epic.mjs', why: PRIVATE_SCRIPT },
];
/** The Playwright projects that run: all but the ones of LEFT_OUT. */
export const PROJECTS = ['chromium', 'webkit-phone', 'visual'];

/** Not a step of `verify`: what other thresholds of the visual tests would find on this system (issue 580). It reads the pictures of test:e2e. */
export const VISUAL_THRESHOLD = { name: 'visual-threshold', command: 'bun scripts/visual-threshold.mts' };

const ucs = LEFT_OUT.filter((l) => l.uc).map((l) => l.uc);

/** The steps of the script `verify`, in its order: the name of the package.json script, or of the file that Bun runs. */
export function verifySteps(verify) {
  return verify.split(' && ').map((command) => {
    const name = /^bun run (\S+)/.exec(command)?.[1] ?? /^bun scripts\/([\w-]+)\.mjs/.exec(command)?.[1];
    if (!name) throw new Error(`verify has a step with no name: ${command}`);
    return { name, command };
  });
}

/**
 * The command of a step on the runner: as in `verify`, without the tests of LEFT_OUT. The two filters hold a |, which does not survive
 * the way through the launcher of a package on Windows, so these two steps run the text of their script, with the file of the tool
 * in place of its launcher.
 */
export function runnerCommand({ name, command }, scripts, ucCount) {
  if (name === 'test:e2e') {
    const direct = scripts[name].replace(/\bbun --bun playwright test$/, 'bun node_modules/@playwright/test/cli.js test');
    return `${direct} ${PROJECTS.map((p) => `--project=${p}`).join(' ')} --grep-invert "@(${ucs.join('|')})"`;
  }
  if (name === 'test:api') {
    const direct = scripts[name].replace(/^bun --bun vitest /, 'bun node_modules/vitest/vitest.mjs ');
    const tests = LEFT_OUT.filter((l) => l.step === name).map((l) => l.test);
    return `${direct} -t "^(?!.*(${tests.join('|')}))"`;
  }
  // Every use case that is not left out must be green. The floor of `verify` allows one that is not.
  if (name === 'uc-coverage') return command.replace(/--min \d+/, `--min ${ucCount - ucs.length}`);
  return command;
}

const fileName = (step) => step.replaceAll(':', '-');
const scripts = () => JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts;
const plan = () => [...verifySteps(scripts().verify), VISUAL_THRESHOLD];

function run(name) {
  const step = plan().find((s) => s.name === name);
  if (!step) throw new Error(`there is no step ${name}`);
  const command = runnerCommand(step, scripts(), readUcIds(readFileSync(DEFAULT_SPECS[0], 'utf8')).length);
  mkdirSync(OUT, { recursive: true });
  const log = createWriteStream(join(OUT, `${fileName(name)}.log`));
  console.log(`> ${command}`);
  const started = Date.now();
  // The shell of the system: cmd on Windows, sh elsewhere.
  const child = spawn(command, { cwd: ROOT, shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const [from, to] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
    from.on('data', (chunk) => {
      to.write(chunk);
      log.write(chunk);
    });
  }
  child.on('close', (code) => {
    writeFileSync(join(OUT, `${fileName(name)}.json`), JSON.stringify({ command, code, ms: Date.now() - started }));
    process.exitCode = code ?? 1;
  });
}

/** The table of the summary. `resultOf` gives the record of a step, or null when it did not run to its end. */
export function summarize(steps, resultOf, system) {
  const rows = steps.map(({ name }) => {
    const r = resultOf(name);
    return { name, ok: r?.code === 0, text: r === null ? 'did not run to its end' : r.code === 0 ? 'exit 0' : `**exit ${r.code}**`, time: r === null ? '' : `${Math.round(r.ms / 1000)} s` };
  });
  const lines = [
    `## bun run verify, step by step: ${system}`,
    '',
    '| Step | Result | Time |',
    '|---|---|---|',
    ...rows.map((r) => `| \`${r.name}\` | ${r.text} | ${r.time} |`),
    '',
    'Not provable on a hosted runner, so left out here:',
    '',
    ...LEFT_OUT.map((l) => `- \`${l.step}\`, ${l.uc ?? (l.project ? `project ${l.project}` : `"${l.test}"`)}: ${l.why}`),
    '',
  ];
  return { ok: rows.every((r) => r.ok), text: lines.join('\n') };
}

function summary() {
  const { ok, text } = summarize(
    plan(),
    (name) => {
      const file = join(OUT, `${fileName(name)}.json`);
      return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
    },
    `${process.platform} ${process.arch}, Bun ${process.versions.bun}`,
  );
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'verify.md'), text);
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  process.exitCode = ok ? 0 : 1;
}

if (import.meta.main) {
  const [verb, name] = process.argv.slice(2);
  if (verb === 'run' && name) run(name);
  else if (verb === 'summary') summary();
  else {
    console.error('Usage: bun scripts/cross-platform/steps.mjs run <step> | summary');
    process.exitCode = 2;
  }
}
