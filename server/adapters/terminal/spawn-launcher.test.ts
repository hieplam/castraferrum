// No test here opens a terminal: the `spawn` is always injected. "A real child" is this Node binary with a one-line script.
import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TerminalAppId } from '../../../shared/domain/terminal-apps';
import { appsOf, type TerminalPlatform } from '../../../shared/domain/terminal-apps';
import { TerminalError } from '../../ports/terminal-launcher';
import { SpawnTerminalLauncher, type SpawnFn } from './spawn-launcher';

afterEach(() => {
  vi.useRealTimers();
});

const request = (app: TerminalAppId) => ({ app, cwd: process.cwd(), command: 'claude --resume x', launcher: '' });
const detect = (platform: TerminalPlatform, missing: TerminalAppId[] = []) => () => appsOf(platform).map((a) => ({ ...a, found: !missing.includes(a.id) }));
const outcome = (p: Promise<void>) => p.then(() => 'opened', (e: unknown) => (e instanceof TerminalError ? e.reason : e));

/** A child that the test drives by hand. */
function fakeChild() {
  const child = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), kill: vi.fn(), unref: vi.fn() });
  const calls: Parameters<SpawnFn>[] = [];
  const spawnFn: SpawnFn = (...args) => {
    calls.push(args);
    return child as unknown as ChildProcess;
  };
  return { child, calls, spawnFn };
}
/** Starts a real child in place of the program: Node runs `script`. The options stay those of the launcher. */
const nodeInstead = (script: string): SpawnFn => (_file, _args, options) => spawn(process.execPath, ['-e', script], options);

describe('SpawnTerminalLauncher', () => {
  it('starts the argv of the app in the repo folder: detached, no stdio, a visible window, then unref (spec D8)', async () => {
    const f = fakeChild();
    const opened = new SpawnTerminalLauncher({ detect: detect('linux'), spawn: f.spawnFn }).open(request('konsole'));
    f.child.emit('spawn');
    expect(await outcome(opened)).toBe('opened');
    expect(f.calls).toEqual([
      [
        'konsole',
        ['--workdir', process.cwd(), '-e', 'bash', '-lc', 'claude --resume x; exec bash'], // source: spec D6
        { cwd: process.cwd(), detached: true, windowsHide: false, windowsVerbatimArguments: false, stdio: 'ignore' }, // source: spec D8
      ],
    ]);
    expect(f.child.unref).toHaveBeenCalledOnce();
    // The window can close, or fail, long after the answer: nothing is left that could throw.
    f.child.emit('error', new Error('late'));
    f.child.emit('close', 1);
  });

  it.each([
    [[], 'pwsh.exe'],
    [['pwsh'], 'powershell.exe'],
  ] as const)('wt with %j missing: the shell inside is %s (spec D6)', async (missing, shell) => {
    const f = fakeChild();
    const opened = new SpawnTerminalLauncher({ detect: detect('win32', [...missing]), spawn: f.spawnFn }).open(request('wt'));
    f.child.emit('spawn');
    await opened;
    expect(f.calls[0]![1][4]).toBe(shell);
  });

  it('cmd gets its command line with no quoting by Node', async () => {
    const f = fakeChild();
    const opened = new SpawnTerminalLauncher({ detect: detect('win32'), spawn: f.spawnFn }).open(request('cmd'));
    f.child.emit('spawn');
    await opened;
    expect(f.calls[0]![2]).toMatchObject({ windowsVerbatimArguments: true });
  });

  // source of the reasons: the plan (OT2) and spec D10
  it('a program that is not there (a real ENOENT) is notFound', async () => {
    const missing: SpawnFn = (_file, args, options) => spawn('lc-no-such-terminal', args, options);
    for (const app of ['konsole', 'terminal'] as const) {
      expect(await outcome(new SpawnTerminalLauncher({ detect: detect('linux'), spawn: missing }).open(request(app)))).toBe('notFound');
    }
  });

  it.each([
    ['exit 0', 'process.exit(0)', 'opened'],
    ['-1743 on stderr', "console.error('execution error: Not authorized to send Apple events to Terminal. (-1743)'); process.exit(1)", 'automationDenied'],
    ['another error', "console.error('execution error: Terminal got an error. (-10000)'); process.exit(1)", 'exited'],
    ['exit 1 with no text', 'process.exit(1)', 'exited'],
  ])('osascript is awaited: %s gives %s', async (_name, script, expected) => {
    expect(await outcome(new SpawnTerminalLauncher({ detect: detect('darwin'), spawn: nodeInstead(script) }).open(request('terminal')))).toBe(expected);
  });

  it('a spawn that throws, or an error other than ENOENT, is exited', async () => {
    const throws: SpawnFn = () => {
      throw new Error('spawn EINVAL');
    };
    expect(await outcome(new SpawnTerminalLauncher({ detect: detect('linux'), spawn: throws }).open(request('konsole')))).toBe('exited');
    const f = fakeChild();
    const opened = outcome(new SpawnTerminalLauncher({ detect: detect('linux'), spawn: f.spawnFn }).open(request('konsole')));
    f.child.emit('error', Object.assign(new Error('spawn EACCES'), { code: 'EACCES' }));
    expect(await opened).toBe('exited');
  });

  // source: spec D8 (osascript at most 10 seconds; any other app within 2 seconds)
  it.each([
    ['iterm', 10_000],
    ['konsole', 2_000],
  ] as const)('a hang of %s is a timeout after %i ms, and the child is killed', async (app, limit) => {
    vi.useFakeTimers();
    const f = fakeChild();
    let result: unknown = 'waiting';
    void outcome(new SpawnTerminalLauncher({ detect: detect('darwin'), spawn: f.spawnFn }).open(request(app))).then((r) => (result = r));
    await vi.advanceTimersByTimeAsync(limit - 1);
    expect([result, f.child.kill.mock.calls.length]).toEqual(['waiting', 0]);
    await vi.advanceTimersByTimeAsync(1);
    expect([result, f.child.kill.mock.calls.length]).toEqual(['timeout', 1]);
  });
});
