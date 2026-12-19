// The command executor on real child processes (`node`): no fake, because what it promises is what a real process does: an exit
// code, output lines, a working directory, and no process left behind after a stop.
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ExecutionEvent, ExecutionInput } from '../../../ports/executor';
import { CommandExecutor, commandConfigSchema } from './command-executor';

const repo = () => realpathSync(mkdtempSync(join(tmpdir(), 'lc-command-exec-')));
const input = (config: unknown, over: Partial<ExecutionInput> = {}): ExecutionInput => ({
  runId: randomUUID(),
  loopId: randomUUID(),
  executionId: randomUUID(),
  iteration: 7,
  prompt: '',
  config,
  cwd: repo(),
  ...over,
});
async function collect(events: AsyncIterable<ExecutionEvent>): Promise<ExecutionEvent[]> {
  const out: ExecutionEvent[] = [];
  for await (const ev of events) out.push(ev);
  return out;
}
const node = (script: string) => ({ argv: ['node', '-e', script] });
const messages = (events: ExecutionEvent[]) => events.flatMap((e) => (e.type === 'log' ? [e.message] : []));
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
async function until(ok: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out after ${ms} ms`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe('CommandExecutor', () => {
  const executor = new CommandExecutor({ killGraceMs: 200 });

  it('describes the kind command with an argv array and an optional timeout, and no prompt', () => {
    const d = executor.describe();
    expect(d).toMatchObject({ kind: 'command', label: 'Command', needsPrompt: false });
    expect(commandConfigSchema.parse({ argv: ['npm', 'test'] })).toEqual({ argv: ['npm', 'test'] });
    expect(commandConfigSchema.parse({ argv: ['npm', 'test'], timeoutSec: 90 })).toEqual({ argv: ['npm', 'test'], timeoutSec: 90 });
    // No shell string, no empty argv, no empty argument, no limit below one second.
    for (const bad of [{}, { argv: 'npm test' }, { argv: [] }, { argv: [''] }, { argv: ['npm'], timeoutSec: 0 }, { argv: ['npm'], timeoutSec: 1.5 }, { argv: ['npm'], timeoutSec: 86_401 }]) {
      expect(commandConfigSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('exit code 0: a succeeded result with the exit code and the last output line, each line in the log, and no session event', async () => {
    const events = await collect(executor.execute(input(node("console.log('first'); console.log('CHECK PASS fast 2s'); console.log('')")), new AbortController().signal));
    expect(events.at(-1)).toEqual({ type: 'result', outcome: 'succeeded', exitCode: 0, summary: 'CHECK PASS fast 2s' });
    expect(events.some((e) => e.type === 'session')).toBe(false);
    expect(messages(events)).toEqual([expect.stringMatching(/^Start round #7 · command node -e /), 'first', 'CHECK PASS fast 2s', '', 'End · exit code 0']);
  });

  it('exit code 3: a failed result with exit code 3, the error "Exit code 3" and the last line; stderr lines are warnings', async () => {
    const events = await collect(executor.execute(input(node("console.error('CHECK FAIL fast unit: boom'); process.exit(3)")), new AbortController().signal));
    expect(events.at(-1)).toEqual({ type: 'result', outcome: 'failed', exitCode: 3, error: 'Exit code 3', summary: 'CHECK FAIL fast unit: boom' });
    expect(events).toContainEqual({ type: 'log', level: 'warn', message: 'CHECK FAIL fast unit: boom' });
    expect(events.some((e) => e.type === 'session')).toBe(false);
  });

  it('a command with no output has no summary', async () => {
    const events = await collect(executor.execute(input(node('process.exit(0)')), new AbortController().signal));
    expect(events.at(-1)).toEqual({ type: 'result', outcome: 'succeeded', exitCode: 0 });
  });

  it('runs in the repo of the loop, with the env of the run, and with no shell', async () => {
    const cwd = repo();
    writeFileSync(join(cwd, 'where.mjs'), "console.log(process.cwd() + ' ' + process.env.CASTRAFERRUM_SLOT + ' ' + process.argv[2]);\n");
    // With a shell, the third argument would start a second command. With no shell it is one argument.
    const events = await collect(executor.execute(input({ argv: ['node', 'where.mjs', 'a b && echo shell'] }, { cwd, env: { CASTRAFERRUM_SLOT: '4' } }), new AbortController().signal));
    expect(events.at(-1)).toEqual({ type: 'result', outcome: 'succeeded', exitCode: 0, summary: `${cwd} 4 a b && echo shell` });
  });

  it('a program that does not exist: a failed result with no exit code', async () => {
    const events = await collect(executor.execute(input({ argv: ['lc-no-such-program-here'] }), new AbortController().signal));
    const last = events.at(-1);
    expect(last).toMatchObject({ type: 'result', outcome: 'failed', error: expect.stringMatching(/^Cannot start the command: .*ENOENT/) });
    expect(last).not.toHaveProperty('exitCode');
  });

  it('a repo folder that is gone: a failed result "Repo does not exist", and the command does not start', async () => {
    const cwd = join(tmpdir(), `lc-command-gone-${randomUUID()}`);
    const events = await collect(executor.execute(input(node("console.log('ran')"), { cwd }), new AbortController().signal));
    expect(events).toEqual([
      { type: 'log', level: 'error', message: `Repo does not exist: ${cwd}` },
      { type: 'result', outcome: 'failed', error: `Repo does not exist: ${cwd}` },
    ]);
  });

  it('an invalid config throws while iterating, never synchronously', async () => {
    const iterable = executor.execute(input({ argv: 'npm test' }), new AbortController().signal);
    await expect(collect(iterable)).rejects.toThrow();
  });

  it('a command over the timeout of its config: stopped, a timed_out result with no exit code, in about that time', async () => {
    const cwd = repo();
    const pidFile = join(cwd, 'pid');
    const t0 = performance.now();
    const events = await collect(
      executor.execute(input({ argv: ['node', '-e', `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); console.log('working'); setTimeout(() => {}, 60000)`], timeoutSec: 1 }, { cwd }), new AbortController().signal),
    );
    const elapsed = performance.now() - t0;
    expect(events.at(-1)).toEqual({ type: 'result', outcome: 'timed_out', error: 'Timed out (1 seconds) - the command was stopped', summary: 'working' });
    expect(elapsed).toBeGreaterThanOrEqual(1000);
    expect(elapsed).toBeLessThan(4000);
    expect(alive(Number(readFileSync(pidFile, 'utf8')))).toBe(false);
  });

  it('an abort stops the command and its child, and the iterable ends within cancelWithinMs with no result', async () => {
    const cwd = repo();
    const pidFile = join(cwd, 'pids');
    // The command starts a child of its own that ignores SIGTERM: the stop must reach the whole process group.
    const child = "process.on('SIGTERM', () => {}); setTimeout(() => {}, 60000)";
    const script = `const c = require('child_process').spawn('node', ['-e', ${JSON.stringify(child)}], { stdio: 'inherit' }); require('fs').writeFileSync(${JSON.stringify(pidFile)}, process.pid + ' ' + c.pid); console.log('started'); setTimeout(() => {}, 60000)`;
    const controller = new AbortController();
    const events: ExecutionEvent[] = [];
    const done = (async () => {
      for await (const ev of executor.execute(input(node(script), { cwd }), controller.signal)) events.push(ev);
    })();
    await until(() => events.some((e) => e.type === 'log' && e.message === 'started'));
    const t0 = performance.now();
    controller.abort();
    await done;
    expect(performance.now() - t0).toBeLessThan(executor.describe().cancelWithinMs);
    expect(events.some((e) => e.type === 'result')).toBe(false);
    const [parent, grandchild] = readFileSync(pidFile, 'utf8').split(' ').map(Number);
    await until(() => !alive(parent!) && !alive(grandchild!));
  });

  it('a reader that stops reading leaves no process behind', async () => {
    const cwd = repo();
    const pidFile = join(cwd, 'pid');
    const script = `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); console.log('started'); setTimeout(() => {}, 60000)`;
    for await (const ev of executor.execute(input(node(script), { cwd }), new AbortController().signal)) {
      if (ev.type === 'log' && ev.message === 'started') break;
    }
    const pid = Number(readFileSync(pidFile, 'utf8'));
    await until(() => !alive(pid));
  });

  it('keeps the log bounded: lines past the cap are counted, and the last line is still the summary', async () => {
    const small = new CommandExecutor({ maxLogLines: 3 });
    const events = await collect(small.execute(input(node("for (let i = 1; i <= 10; i++) console.log('line ' + i)")), new AbortController().signal));
    expect(messages(events)).toEqual([expect.stringMatching(/^Start round/), 'line 1', 'line 2', 'line 3', '7 more output lines are not in this log', 'End · exit code 0']);
    expect(events.at(-1)).toEqual({ type: 'result', outcome: 'succeeded', exitCode: 0, summary: 'line 10' });
  });
});
