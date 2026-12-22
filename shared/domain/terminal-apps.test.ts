import { describe, expect, it } from 'vitest';
import { appsOf, TERMINAL_APP_IDS, terminalPlatform } from './terminal-apps';

describe('terminal apps (open-in-terminal spec D5)', () => {
  it('each platform lists its apps in the order of the spec, Custom last; every app id is on a platform', () => {
    const lists = (['win32', 'darwin', 'linux'] as const).map((p) => appsOf(p).map((a) => a.id));
    // source: spec D5
    expect(lists).toEqual([
      ['wt', 'pwsh', 'powershell', 'cmd', 'custom'],
      ['terminal', 'iterm', 'custom'],
      ['gnome-terminal', 'konsole', 'x-terminal-emulator', 'custom'],
    ]);
    expect(new Set(lists.flat())).toEqual(new Set(TERMINAL_APP_IDS));
    // source: spec D5
    expect(appsOf('win32').map((a) => a.label)).toEqual(['Windows Terminal', 'PowerShell 7', 'Windows PowerShell', 'Command Prompt', 'Custom']);
  });

  it('a system other than Windows and macOS counts as Linux', () => {
    expect(['win32', 'darwin', 'linux', 'freebsd'].map(terminalPlatform)).toEqual(['win32', 'darwin', 'linux', 'linux']); // assumed: as the folder browser
  });
});
