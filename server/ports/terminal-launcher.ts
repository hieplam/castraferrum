// Opens a terminal app on the machine that runs the console (open-in-terminal spec D6 to D8). The service must not start a process
// itself (layer rule), so it goes through this port; the adapters live in server/adapters/terminal/.
import type { TerminalApp, TerminalAppId } from '../../shared/domain/terminal-apps';

/** Why a terminal did not open (spec D10). Each one has a text `toast.openTerminalFailed.<reason>` in shared/i18n. */
export const TERMINAL_FAILURES = ['notFound', 'automationDenied', 'exited', 'timeout'] as const;
export type TerminalFailure = (typeof TERMINAL_FAILURES)[number];

export class TerminalError extends Error {
  readonly reason: TerminalFailure;

  constructor(reason: TerminalFailure, message: string) {
    super(message);
    this.name = 'TerminalError';
    this.reason = reason;
  }
}

/** `command` is the resolved command of one session; `launcher` counts only for the app `custom`. */
export type TerminalRequest = { app: TerminalAppId; cwd: string; command: string; launcher: string };

export interface TerminalLauncher {
  /** The apps of this platform in the order of spec D5, each with `found`. */
  detect(): Promise<TerminalApp[]>;
  /** Resolves when the app has started. Throws `TerminalError`. */
  open(request: TerminalRequest): Promise<void>;
}
