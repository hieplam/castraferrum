// The scripts of .github/workflows/cross-platform.yml (issue 563): the workflow runs every step of `bun run verify`, leaves nothing out in
// silence, and its terminal check does not call a window good that is not. No test here opens a terminal.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LEFT_OUT, runnerCommand, summarize, verifySteps } from '../../scripts/cross-platform/steps.mjs';
import { commandsOf, judge, questionsIn } from '../../scripts/cross-platform/terminal-check.mjs';

type Step = { name: string; command: string };
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const scripts = (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts;
const verify = scripts.verify!;
const workflow = read('.github/workflows/cross-platform.yml');

describe('the workflow', () => {
  it('starts only by hand, reads no secret and may write nothing', () => {
    const triggers = /^on:\n((?: .*\n)+)/m.exec(workflow)![1]!;
    expect([...triggers.matchAll(/^ {2}(\w+):/gm)].map((m) => m[1])).toEqual(['workflow_dispatch']); // source: the plan of issue 563, "it costs nothing unless someone starts it"
    expect(workflow).not.toMatch(/secrets\./);
    expect(/^permissions:\n((?: .*\n)+)/m.exec(workflow)![1]!.trim()).toBe('contents: read');
  });

  it('runs on Windows only: a macOS runner is scarce and slow', () => {
    expect([...workflow.matchAll(/^\s*runs-on: (.*)$/gm)].map((m) => m[1])).toEqual(['windows-latest']);
    expect(workflow).not.toMatch(/macos/i);
  });

  it('runs every step of verify, in its order, and a failed one does not stop the next', () => {
    const steps = workflow.split(/^ {6}- /m).filter((s) => s.includes('steps.mjs run '));
    expect(steps.map((s) => /steps\.mjs run (\S+)/.exec(s)![1])).toEqual([...verifySteps(verify).map((s: Step) => s.name), 'visual-threshold']); // source: package.json, and issue 563
    for (const step of steps) expect(step).toContain('continue-on-error: true');
  });
});

describe('the steps on the runner', () => {
  it('a step runs the command of verify; only the three with a named reason differ', () => {
    const changed = verifySteps(verify).filter((s: Step) => runnerCommand(s, scripts, 44) !== s.command);
    expect(changed.map((s: Step) => s.name)).toEqual(['test:api', 'test:e2e', 'uc-coverage']); // source: LEFT_OUT, and the coverage that follows from it
    expect(new Set(LEFT_OUT.map((l) => l.step))).toEqual(new Set(['test:api', 'test:e2e']));
    for (const l of LEFT_OUT) expect(l.why.length).toBeGreaterThan(20);
  });

  it('leaves out the use cases of LEFT_OUT and asks for every other one', () => {
    const of = (name: string) => runnerCommand(verifySteps(verify).find((s: Step) => s.name === name)!, scripts, 44);
    expect(of('test:e2e')).toBe('bun scripts/install-webkit.mjs --check && bun node_modules/@playwright/test/cli.js test --project=chromium --project=webkit-phone --project=visual --grep-invert "@(UC-22|UC-26|UC-27|UC-30|UC-33)"');
    expect(of('uc-coverage')).toBe('bun run uc-coverage --min 39'); // source: 44 use cases, 5 left out
  });

  it('the name filter of test:api leaves out exactly the tests of LEFT_OUT, and each of them exists', () => {
    const command = runnerCommand(verifySteps(verify).find((s: Step) => s.name === 'test:api')!, scripts, 44);
    expect(command).toMatch(/^bun node_modules\/vitest\/vitest\.mjs run --project api -t "/);
    const filter = new RegExp(/-t "(.*)"$/.exec(command)![1]!);
    const files = readdirSync(new URL('../api/', import.meta.url)).filter((f) => f.endsWith('.test.ts'));
    const names = files.flatMap((f) => [...read(`tests/api/${f}`).matchAll(/^\s*it\(\s*(['"`])(.*?)\1, /gm)].map((m) => m[2] ?? ''));
    expect(names.length).toBeGreaterThan(300);
    const out = names.filter((n) => !filter.test(`describe ${n}`));
    const wanted = LEFT_OUT.flatMap((l) => l.test ?? []);
    expect(out).toHaveLength(wanted.length);
    for (const w of wanted) expect(out.some((n) => n.includes(w)), w).toBe(true);
  });

  it('every Playwright project runs or is in LEFT_OUT', () => {
    const projects = [...read('playwright.config.ts').matchAll(/\{ name: '([\w-]+)'/g)].map((m) => m[1]!);
    const e2e = runnerCommand(verifySteps(verify).find((s: Step) => s.name === 'test:e2e')!, scripts, 44);
    expect(projects.filter((p) => !e2e.includes(`--project=${p} `))).toEqual(LEFT_OUT.flatMap((l) => ('project' in l ? [l.project] : [])));
  });

  it('the summary fails for a step that failed and for one that has no record', () => {
    const steps = [{ name: 'a', command: 'a' }, { name: 'b', command: 'b' }];
    const with_ = (b: { code: number; ms: number } | null) => summarize(steps, (n: string) => (n === 'a' ? { code: 0, ms: 1000 } : b), 'win32');
    expect(with_({ code: 0, ms: 2000 }).ok).toBe(true);
    expect(with_({ code: 1, ms: 2000 }).ok).toBe(false);
    expect(with_(null).ok).toBe(false);
    expect(with_(null).text).toContain('did not run to its end');
  });
});

describe('the verdict of the terminal check', () => {
  const want = { folder: '/repo', sessionId: 'id', text: ['two words'] };
  const proof = { folder: '/repo', sessionId: 'id', text: ['two words'], terminal: { stdin: true, stdout: true, columns: 80 }, shellPid: 5, termProgram: null };
  const good = { app: 'cmd', status: 200, body: {}, proof, shellStays: true };
  const failed = (reason: string) => ({ ...good, status: 502, proof: null, body: { error: { code: 'TERMINAL_FAILED', message: 'm', details: { reason } } } });

  it('passes a window in the repo folder with the session of the run that stays', () => {
    expect(judge(good, want).ok).toBe(true);
  });

  // source: goal G1 and decision D8 of docs/specs/2026-10-22-open-in-terminal.md
  it.each([
    ['no proof file', { proof: null }, 'no proof file'],
    ['another folder', { proof: { ...proof, folder: '/home' } }, 'folder /home'],
    ['another session', { proof: { ...proof, sessionId: 'other' } }, 'session id other'],
    ['a quote that got lost', { proof: { ...proof, text: ['two', 'words'] } }, 'arguments'],
    ['no terminal device', { proof: { ...proof, terminal: { stdin: false, stdout: false, columns: null } } }, 'no terminal device'],
    ['a window that closes', { shellStays: false }, 'does not stay'],
  ])('fails %s', (_name, change, text) => {
    const verdict = judge({ ...good, ...change }, want);
    expect(verdict.ok).toBe(false);
    expect(verdict.text).toContain(text);
  });

  it('a refused Automation permission, or a question that nobody answers, is not proven; any other error fails', () => {
    expect(judge(failed('automationDenied'), want).ok).toBeNull();
    expect(judge({ ...failed('timeout'), asked: true }, want).ok).toBeNull();
    expect(judge(failed('timeout'), want).ok).toBe(false);
    expect(judge({ ...failed('exited'), asked: true }, want)).toEqual({ ok: false, text: '502 TERMINAL_FAILED, reason exited: m' });
  });

  it('reads the open question of macOS from its privacy log, and no question from an answer that is stored', () => {
    // source: privacy.log of https://github.com/hieplam/castraferrum/actions/runs/51357695130, where the question was on the screen
    const line = '2026-12-23 15:16:44.884 I  tccd[353:51e01] [com.apple.TCC:access] Handling access request: kTCCServiceAppleEvents:<private>:com.apple.Terminal, default_allow: 0, authValue: 1,';
    const other = '2026-12-23 15:16:44.884 I  tccd[353:51e01] [com.apple.TCC:access] allowed_by_policy for kTCCServiceAppleEvents is False because: Default not allowed.';
    expect(questionsIn(`${other}\n${line}\n`)).toEqual([line]);
    expect(questionsIn(line.replace('authValue: 1', 'authValue: 0'))).toEqual([]); // assumed: 0 is a stored refusal
    expect(questionsIn(line.replace('authValue: 1', 'authValue: 2'))).toEqual([]); // assumed: 2 is a stored permission
  });

  it('each app gets a command with a quote and one with a semicolon, and cmd gets no second command', () => {
    const names = (app: string) => commandsOf(app, 'node', 'proof.mjs', (n: string) => n).map((c) => c.name);
    expect(names('wt')).toEqual(['plain', 'quote', 'semicolon', 'two-commands']);
    expect(names('cmd')).toEqual(['plain', 'quote', 'semicolon']);
  });
});
