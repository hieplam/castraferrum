import { describe, expect, it } from 'vitest';
import { appsOf, type TerminalAppId } from '../../shared/domain/terminal-apps';
import { en } from '../../shared/i18n/en';
import type { RunRecord } from '../ports/run-repository';
import { TERMINAL_FAILURES, TerminalError, type TerminalRequest } from '../ports/terminal-launcher';
import type { TerminalSettingsView } from './contracts';
import { DefaultTerminalService } from './terminal-service';

const SESSION = '55418851-0c1d-4b7e-9f2a-3e6d0b1c89d3';
const REPO = '/srv/repo';
type World = { run: Partial<RunRecord>; resumeCommand: unknown; app: TerminalAppId; missing: TerminalAppId[]; launcher: string; repoThere: boolean; failure: Error | null };

/** A service on a faked Linux machine: one ended run of one Claude loop. `opened` holds what reached the launcher. */
function world(over: Partial<World> = {}) {
  const w: World = { run: {}, resumeCommand: null, app: 'konsole', missing: [], launcher: '', repoThere: true, failure: null, ...over };
  const opened: TerminalRequest[] = [];
  const run = { id: 'r1', loopId: 'l1', status: 'succeeded', sessionId: SESSION, ...w.run };
  const settings = {
    host: 'DESKTOP-1',
    apps: appsOf('linux').map((a) => ({ ...a, found: !w.missing.includes(a.id) })),
    app: w.app,
    command: 'claude --resume {sessionId} --from-settings',
    launcher: w.launcher,
  } as TerminalSettingsView;
  const service = new DefaultTerminalService({
    runs: { findById: async (id: string) => (id === 'r1' ? run : null) },
    loops: { findById: async () => ({ id: 'l1', repoId: 'p1', executorConfig: w.resumeCommand === undefined ? {} : { resumeCommand: w.resumeCommand } }) },
    repos: { findById: async () => ({ id: 'p1', path: REPO }) },
    directories: { check: async (path: string) => (w.repoThere ? { kind: 'ok', path, name: 'repo' } : { kind: 'notDirectory' }) },
    settings: { terminal: async () => settings },
    launcher: {
      open: async (req: TerminalRequest) => {
        if (w.failure) throw w.failure;
        opened.push(req);
      },
    },
  } as unknown as ConstructorParameters<typeof DefaultTerminalService>[0]);
  return { service, opened };
}
const refusal = async (over: Partial<World>, id = 'r1') => {
  const { service, opened } = world(over);
  const err = await service.open(id).then(() => null, (e: { code: string; details?: unknown }) => e);
  expect(opened).toEqual([]);
  return [err?.code, err?.details];
};

describe('DefaultTerminalService', () => {
  // source: spec D4 (the command), D10 (the answer)
  it.each([
    ['null', null, `claude --resume ${SESSION} --from-settings`],
    ['absent (a loop from before the field)', undefined, `claude --resume ${SESSION} --from-settings`],
    ['its own', 'claude -r {sessionId} --verbose', `claude -r ${SESSION} --verbose`],
  ])('the resumeCommand of the loop is %s', async (_name, resumeCommand, command) => {
    const { service, opened } = world({ resumeCommand });
    expect(await service.open('r1')).toEqual({ app: 'konsole', label: 'Konsole', host: 'DESKTOP-1', command });
    expect(opened).toEqual([{ app: 'konsole', cwd: REPO, command, launcher: '' }]);
  });

  // source: spec D9 and D10; "held" goes on later with the same session, so it has not ended
  it.each(['running', 'held'] as const)('a %s run is RUN_NOT_ENDED', async (status) => {
    expect(await refusal({ run: { status } })).toEqual(['RUN_NOT_ENDED', undefined]);
  });

  it('no session, or a session id that Claude did not make, is RUN_HAS_NO_SESSION; an unknown run is RUN_NOT_FOUND', async () => {
    expect(await refusal({ run: { sessionId: null } })).toEqual(['RUN_HAS_NO_SESSION', undefined]);
    expect(await refusal({ run: { sessionId: `mock-${SESSION}` } })).toEqual(['RUN_HAS_NO_SESSION', undefined]);
    expect((await refusal({}, 'nope'))[0]).toBe('RUN_NOT_FOUND');
  });

  it('a repo folder that is gone, an app that is gone, and Custom with no launcher; the details name the app and the host', async () => {
    const details = { app: 'Konsole', host: 'DESKTOP-1' };
    expect(await refusal({ repoThere: false })).toEqual(['REPO_DIR_MISSING', details]);
    expect(await refusal({ missing: ['konsole'] })).toEqual(['TERMINAL_NOT_AVAILABLE', details]);
    expect(await refusal({ app: 'custom' })).toEqual(['TERMINAL_NOT_AVAILABLE', { ...details, app: 'Custom', reason: 'noLauncher' }]);
  });

  it('each failure of the launcher is TERMINAL_FAILED with its reason; any other error goes on', async () => {
    for (const reason of TERMINAL_FAILURES) {
      expect(await refusal({ failure: new TerminalError(reason, 'x') })).toEqual(['TERMINAL_FAILED', { reason, app: 'Konsole', host: 'DESKTOP-1' }]);
    }
    await expect(world({ failure: new Error('a bug') }).service.open('r1')).rejects.toThrow('a bug');
  });

  it('every reason has a toast text of OT3; the other texts are those of the two codes with the same details, and of noLauncher', () => {
    const texts = Object.keys(en).filter((k) => k.startsWith('toast.openTerminalFailed.')).map((k) => k.split('.')[2]);
    expect(texts.sort()).toEqual([...TERMINAL_FAILURES, 'noLauncher', 'notAvailable', 'repoMissing'].sort()); // source: shared/i18n/en.ts (OT3, issue 569)
  });
});
