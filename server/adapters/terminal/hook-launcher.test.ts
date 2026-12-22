import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appsOf } from '../../../shared/domain/terminal-apps';
import { TerminalError } from '../../ports/terminal-launcher';
import { HookTerminalLauncher } from './hook-launcher';

let dir: string;
let log: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'lc-terminal-'));
  log = join(dir, 'terminal.jsonl');
  vi.stubEnv('FAKE_TERMINAL_LOG', log);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

const launcher = (script = 'tests/support/fake-terminal.mjs') =>
  new HookTerminalLauncher({ detect: () => appsOf('linux').map((a) => ({ ...a, found: true })), script, spawn });
const request = { app: 'konsole', cwd: '/r/a b', command: 'claude --resume x', launcher: '' } as const;
const reasonOf = (p: Promise<void>) => p.then(() => 'opened', (e: unknown) => (e instanceof TerminalError ? e.reason : e));

// source: spec D11
describe('HookTerminalLauncher (LOOPS_TERMINAL_LAUNCHER)', () => {
  it('runs the script with { app, argv, cwd } in place of the terminal, one log line for each call', async () => {
    await launcher().open(request);
    await launcher().open({ ...request, app: 'custom', launcher: 'kitty {command}' });
    const lines = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as unknown);
    expect(lines).toEqual([
      { app: 'konsole', argv: ['konsole', '--workdir', '/r/a b', '-e', 'bash', '-lc', 'claude --resume x; exec bash'], cwd: '/r/a b' },
      { app: 'custom', argv: ['kitty', 'claude --resume x'], cwd: '/r/a b' },
    ]);
  });

  it.each(['notFound', 'automationDenied', 'exited', 'timeout'])('FAKE_TERMINAL_FAIL=%s gives that reason and opens nothing', async (reason) => {
    vi.stubEnv('FAKE_TERMINAL_FAIL', reason);
    expect(await reasonOf(launcher().open(request))).toBe(reason);
    expect(() => readFileSync(log)).toThrow(/ENOENT/);
  });

  it('a script that fails with any other text is exited', async () => {
    expect(await reasonOf(launcher(join(dir, 'no-such-script.mjs')).open(request))).toBe('exited');
  });
});
