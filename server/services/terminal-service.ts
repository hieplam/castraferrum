import { DomainError } from '../../shared/domain/errors';
import { checkLauncher, isSessionId, resolveResumeCommand } from '../../shared/domain/resume-command';
import type { DirectoryProbe } from '../ports/directory';
import type { Repositories } from '../ports/repositories';
import { TerminalError, type TerminalLauncher } from '../ports/terminal-launcher';
import type { OpenedTerminal, SettingsService, TerminalService } from './contracts';

export type TerminalServiceDeps = Pick<Repositories, 'runs' | 'loops' | 'repos'> & {
  directories: DirectoryProbe;
  settings: Pick<SettingsService, 'terminal'>;
  launcher: Pick<TerminalLauncher, 'open'>;
};

/** Opens the session of an ended run in the terminal app of the settings (open-in-terminal spec D1, D4, D9, D10). */
export class DefaultTerminalService implements TerminalService {
  readonly #d: TerminalServiceDeps;

  constructor(deps: TerminalServiceDeps) {
    this.#d = deps;
  }

  async open(runId: string): Promise<OpenedTerminal> {
    const d = this.#d;
    const run = await d.runs.findById(runId);
    if (!run) throw new DomainError('RUN_NOT_FOUND', `No run ${runId}`);
    // A held run goes on with the same session later, so it has not ended.
    if (run.status === 'running' || run.status === 'held') throw new DomainError('RUN_NOT_ENDED', 'The run has not ended');
    // An id that is not a UUID does not come from Claude Code (the Mock executor), so there is nothing to resume.
    if (!run.sessionId || !isSessionId(run.sessionId)) throw new DomainError('RUN_HAS_NO_SESSION', 'The run has no Claude session');

    const loop = await d.loops.findById(run.loopId);
    if (!loop) throw new DomainError('LOOP_NOT_FOUND', `No loop ${run.loopId}`);
    const [repo, settings] = await Promise.all([d.repos.findById(loop.repoId), d.settings.terminal()]);
    if (!repo) throw new Error(`Loop ${loop.id} points at repo ${loop.repoId} which does not exist (the foreign key should prevent this)`);

    const { host, launcher } = settings;
    const app = settings.apps.find((a) => a.id === settings.app);
    const label = app?.label ?? settings.app;
    const names = { app: label, host };
    if ((await d.directories.check(repo.path)).kind !== 'ok') {
      throw new DomainError('REPO_DIR_MISSING', `The folder ${repo.path} does not exist`, names);
    }
    if (!app?.found) throw new DomainError('TERMINAL_NOT_AVAILABLE', `${label} is not on ${host}`, names);
    // With no known app on the machine the default is Custom, and that one opens nothing before it has a launcher. It is not gone,
    // and there is no other app to choose, so this refusal has its own reason.
    if (app.id === 'custom' && checkLauncher(launcher) !== null) {
      throw new DomainError('TERMINAL_NOT_AVAILABLE', `No launcher is set on ${host}`, { reason: 'noLauncher', ...names });
    }

    const own = (loop.executorConfig as { resumeCommand?: string | null } | null)?.resumeCommand;
    const command = resolveResumeCommand(own ?? settings.command, run.sessionId);
    try {
      await d.launcher.open({ app: app.id, cwd: repo.path, command, launcher });
    } catch (err) {
      if (!(err instanceof TerminalError)) throw err;
      throw new DomainError('TERMINAL_FAILED', err.message, { reason: err.reason, ...names });
    }
    return { app: app.id, label, host, command };
  }
}
