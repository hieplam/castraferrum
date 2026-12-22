import { describe, expect, it } from 'vitest';
import { OffsetClock } from '../adapters/clock/offset-clock';
import { createMemoryRepositories } from '../adapters/memory';
import { appsOf, type TerminalAppId, type TerminalPlatform } from '../../shared/domain/terminal-apps';
import { DefaultSettingsService } from './settings-service';

const DEFAULT = 'claude --resume {sessionId}'; // source: spec D3

/** A service on a machine that has only the apps of `found` (and Custom). */
const service = (platform: TerminalPlatform, found: TerminalAppId[], repo = createMemoryRepositories().settings) =>
  new DefaultSettingsService({
    settings: repo,
    clock: new OffsetClock(),
    platform,
    host: 'DESKTOP-1',
    detect: async () => appsOf(platform).map((a) => ({ ...a, found: a.id === 'custom' || found.includes(a.id) })),
  });
const issuesOf = (p: Promise<unknown>) =>
  p.then(
    () => [],
    (e: { details: { issues: { field: string; code: string }[] } }) => e.details.issues.map((i) => `${i.field}:${i.code}`),
  );

describe('DefaultSettingsService, the terminal setting', () => {
  // source: spec D5 (the default app is the first one found, in the order of the list)
  it.each([
    ['win32', ['wt', 'cmd'], 'wt'],
    ['win32', ['powershell', 'cmd'], 'powershell'],
    ['darwin', ['terminal', 'iterm'], 'terminal'],
    ['linux', ['konsole'], 'konsole'],
    ['linux', [], 'custom'],
  ] as const)('%s with %j: the default app is %s', async (platform, found, app) => {
    expect(await service(platform, [...found]).terminal()).toMatchObject({ platform, host: 'DESKTOP-1', app, command: DEFAULT, launcher: '', defaults: { app, command: DEFAULT } });
  });

  it('a saved setting stays when the defaults change, and the view still names the defaults', async () => {
    const repo = createMemoryRepositories().settings;
    await service('win32', ['wt', 'pwsh', 'cmd'], repo).saveTerminal({ app: 'pwsh', command: 'claude --resume {sessionId} --verbose', launcher: '' });
    const view = await service('win32', ['cmd'], repo).terminal();
    expect(view).toMatchObject({ app: 'pwsh', command: 'claude --resume {sessionId} --verbose', defaults: { app: 'cmd', command: DEFAULT } });
    expect(view.apps.find((a) => a.id === 'pwsh')).toEqual({ id: 'pwsh', label: 'PowerShell 7', found: false });
  });

  it('a stored app of another platform gives the default app; the command and the launcher stay', async () => {
    const repo = createMemoryRepositories().settings;
    await service('win32', ['wt'], repo).saveTerminal({ app: 'wt', command: 'x {sessionId}', launcher: 'app {command}' });
    expect(await service('linux', ['konsole'], repo).terminal()).toMatchObject({ app: 'konsole', command: 'x {sessionId}', launcher: 'app {command}' });
  });

  it('an app that is listed but not found can be saved; an app that is not listed cannot', async () => {
    const good = { command: DEFAULT, launcher: '' };
    expect(await service('linux', []).saveTerminal({ ...good, app: 'konsole' })).toMatchObject({ app: 'konsole' });
    expect(await issuesOf(service('linux', []).saveTerminal({ ...good, app: 'wt' }))).toEqual(['app:invalid']);
  });

  it('Custom needs a launcher; another app takes an empty one and refuses a bad one', async () => {
    const s = service('linux', ['konsole']);
    const save = (app: string, launcher: string) => issuesOf(s.saveTerminal({ app, command: DEFAULT, launcher }));
    expect(await save('custom', '')).toEqual(['launcher:required']);
    expect(await save('custom', 'kitty')).toEqual(['launcher:missingCommand']);
    expect(await save('custom', 'kitty {command}')).toEqual([]);
    expect(await save('konsole', '')).toEqual([]);
    expect(await save('konsole', 'kitty')).toEqual(['launcher:missingCommand']);
  });
});
