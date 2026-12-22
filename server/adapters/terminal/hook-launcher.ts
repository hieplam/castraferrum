import type { TerminalApp } from '../../../shared/domain/terminal-apps';
import { TERMINAL_FAILURES, type TerminalLauncher, type TerminalRequest } from '../../ports/terminal-launcher';
import { launchOf, startProgram, type LauncherDeps } from './spawn-launcher';

/**
 * The test seam of spec D11 (`LOOPS_TERMINAL_LAUNCHER`): runs `<this Node> <script> <json>` in place of the terminal, where the JSON is
 * `{ app, argv, cwd }` of the launch. A script that fails writes the reason to stderr. The detection stays the real one.
 */
export class HookTerminalLauncher implements TerminalLauncher {
  readonly #d: LauncherDeps & { script: string };

  constructor(deps: LauncherDeps & { script: string }) {
    this.#d = deps;
  }

  async detect(): Promise<TerminalApp[]> {
    return this.#d.detect();
  }

  async open(request: TerminalRequest): Promise<void> {
    const { file, args, cwd } = launchOf(request, this.#d.detect());
    const json = JSON.stringify({ app: request.app, argv: [file, ...args], cwd });
    const hook = { file: process.execPath, args: [this.#d.script, json], cwd: process.cwd(), waitForExit: true };
    await startProgram(this.#d.spawn, hook, { cwd: hook.cwd, windowsHide: true }, (stderr) => TERMINAL_FAILURES.find((r) => r === stderr.trim()) ?? 'exited');
  }
}
