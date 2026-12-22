import { checkLauncher, checkResumeCommand, DEFAULT_RESUME_COMMAND } from '../../shared/domain/resume-command';
import { DomainError } from '../../shared/domain/errors';
import type { TerminalApp, TerminalAppId, TerminalPlatform } from '../../shared/domain/terminal-apps';
import type { Clock } from '../ports/clock';
import type { Repositories } from '../ports/repositories';
import type { SettingsService, TerminalSettingsInput, TerminalSettingsView, ValidationIssue } from './contracts';

const TERMINAL_KEY = 'terminal';

export type SettingsServiceDeps = Pick<Repositories, 'settings'> & {
  clock: Clock;
  platform: TerminalPlatform;
  /** The host name of the machine that runs the console. */
  host: string;
  /** The apps of `platform` in the order of spec D5, each with `found`. */
  detect: () => Promise<TerminalApp[]>;
};

type TerminalSetting = { app: TerminalAppId; command: string; launcher: string };

/** The console-wide settings (open-in-terminal spec D2, D10). */
export class DefaultSettingsService implements SettingsService {
  readonly #d: SettingsServiceDeps;

  constructor(deps: SettingsServiceDeps) {
    this.#d = deps;
  }

  async terminal(): Promise<TerminalSettingsView> {
    const [apps, record] = await Promise.all([this.#d.detect(), this.#d.settings.get(TERMINAL_KEY)]);
    return this.#view(apps, record ? (record.value as TerminalSetting) : null);
  }

  async saveTerminal(input: TerminalSettingsInput): Promise<TerminalSettingsView> {
    const apps = await this.#d.detect();
    const app = apps.find((a) => a.id === input.app)?.id;
    const issues: ValidationIssue[] = [];
    if (!app) issues.push({ field: 'app', code: 'invalid', message: `No terminal app "${input.app}" on this platform` });
    const command = checkResumeCommand(input.command);
    if (command) issues.push({ field: 'command', code: command, message: `Bad resume command: ${command}` });
    // The other apps need no launcher, but a bad one is never stored.
    const launcher = app === 'custom' || input.launcher !== '' ? checkLauncher(input.launcher) : null;
    if (launcher) issues.push({ field: 'launcher', code: launcher, message: `Bad launcher: ${launcher}` });
    if (!app || issues.length > 0) throw new DomainError('VALIDATION_FAILED', 'Invalid terminal settings', { issues });

    const value: TerminalSetting = { app, command: input.command, launcher: input.launcher };
    await this.#d.settings.set({ key: TERMINAL_KEY, value, updatedAt: this.#d.clock.now() });
    return this.#view(apps, value);
  }

  #view(apps: TerminalApp[], stored: TerminalSetting | null): TerminalSettingsView {
    const defaults = { app: apps.find((a) => a.found)?.id ?? 'custom', command: DEFAULT_RESUME_COMMAND };
    return {
      platform: this.#d.platform,
      host: this.#d.host,
      apps,
      // A database that moved to another operating system can hold an app that this platform does not list.
      app: apps.find((a) => a.id === stored?.app)?.id ?? defaults.app,
      command: stored?.command ?? defaults.command,
      launcher: stored?.launcher ?? '',
      defaults,
    };
  }
}
