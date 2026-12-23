import type { ChildProcess, SpawnOptions } from 'node:child_process';
import type { TerminalApp } from '../../../shared/domain/terminal-apps';
import { TerminalError, type TerminalFailure, type TerminalLauncher, type TerminalRequest } from '../../ports/terminal-launcher';
import { launchArgv, type Launch } from './argv';

export type SpawnFn = (file: string, args: string[], options: SpawnOptions) => ChildProcess;

/** Spec D8: the limit of a program that is awaited, and of the `spawn` event of any other program. */
const EXIT_LIMIT_MS = 10_000;
const SPAWN_LIMIT_MS = 2_000;

/** The launch of a request on this machine. */
export function launchOf(request: TerminalRequest, apps: TerminalApp[]): Launch {
  const hasPwsh = apps.some((a) => a.id === 'pwsh' && a.found);
  return launchArgv(request.app, { ...request, innerShell: hasPwsh ? 'pwsh' : 'powershell' });
}

/**
 * Starts a program. Without `waitForExit` it resolves as soon as the program runs and lets it go; with it, it resolves at exit code 0,
 * and `reasonOf` reads stderr for the reason of any other exit.
 */
export function startProgram(spawn: SpawnFn, launch: Launch, options: SpawnOptions, reasonOf: (stderr: string) => TerminalFailure): Promise<void> {
  const { file, args, waitForExit } = launch;
  return new Promise((resolve, reject) => {
    let child: ChildProcess | undefined;
    let stderr = '';
    const limit = waitForExit ? EXIT_LIMIT_MS : SPAWN_LIMIT_MS;
    const fail = (reason: TerminalFailure, why: string) => {
      clearTimeout(timer);
      reject(new TerminalError(reason, `${file}: ${why}`));
    };
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      child?.kill();
      fail('timeout', `no answer within ${limit} ms`);
    }, limit);
    try {
      child = spawn(file, args, { ...options, stdio: waitForExit ? ['ignore', 'ignore', 'pipe'] : 'ignore' });
    } catch (err) {
      return fail('exited', (err as Error).message);
    }
    // The listener stays: an `error` after the answer must not end the console.
    child.on('error', (err: NodeJS.ErrnoException) => fail(err.code === 'ENOENT' ? 'notFound' : 'exited', err.message));
    if (waitForExit) {
      child.stderr?.on('data', (chunk) => (stderr += String(chunk)));
      child.on('close', (code) => (code === 0 ? done() : fail(reasonOf(stderr), stderr.trim() || `exit code ${code}`)));
    } else {
      child.on('spawn', done);
      child.unref();
    }
  });
}

export type LauncherDeps = { detect: () => TerminalApp[]; spawn: SpawnFn };

/** Opens the real terminal app. */
export class SpawnTerminalLauncher implements TerminalLauncher {
  readonly #d: LauncherDeps;

  constructor(deps: LauncherDeps) {
    this.#d = deps;
  }

  async detect(): Promise<TerminalApp[]> {
    return this.#d.detect();
  }

  async open(request: TerminalRequest): Promise<void> {
    const launch = launchOf(request, this.#d.detect());
    // Detached, so the window lives on without the console. On Windows such a child has no console window: argv.ts opens one (issue 613).
    const options: SpawnOptions = { cwd: launch.cwd, detached: true, windowsHide: false, windowsVerbatimArguments: launch.verbatim ?? false };
    // -1743: macOS does not let the console control the app (System Settings > Privacy & Security > Automation).
    await startProgram(this.#d.spawn, launch, options, (stderr) => (stderr.includes('-1743') ? 'automationDenied' : 'exited'));
  }
}
