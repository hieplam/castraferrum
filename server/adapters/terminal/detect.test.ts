import { describe, expect, it } from 'vitest';
import type { TerminalPlatform } from '../../../shared/domain/terminal-apps';
import { detectApps } from './detect';

/** The ids that are found on a faked machine that has only the files of `files`. */
const found = (platform: TerminalPlatform, env: Record<string, string | undefined>, files: string[]) =>
  detectApps({ platform, env, exists: (path) => files.includes(path) })
    .filter((a) => a.found)
    .map((a) => a.id);

const ALIASES = 'C:\\Users\\alice\\AppData\\Local\\Microsoft\\WindowsApps';
const PS7 = 'C:\\Program Files\\PowerShell\\7';

// source: spec D6, Detection (each expected list), and spec D5 (Custom everywhere)
describe('detectApps', () => {
  it('Windows: wt (an app execution alias on PATH) and pwsh are found on PATH, and cmd is always found', () => {
    const env = { Path: `${ALIASES};${PS7}` };
    expect(found('win32', env, [`${ALIASES}\\wt.exe`, `${PS7}\\pwsh.exe`])).toEqual(['wt', 'pwsh', 'cmd', 'custom']);
    expect(found('win32', env, [])).toEqual(['cmd', 'custom']);
  });

  it('Windows: the name of the variable has any letter case, and an entry can have quotes or a separator at its end', () => {
    // source: assumed (Windows accepts these three forms)
    expect(found('win32', { PATH: `"${PS7}"` }, [`${PS7}\\pwsh.exe`])).toEqual(['pwsh', 'cmd', 'custom']);
    expect(found('win32', { path: `${PS7}\\` }, [`${PS7}\\pwsh.exe`])).toEqual(['pwsh', 'cmd', 'custom']);
  });

  it('macOS: Terminal at each of its two places, and iTerm2; PATH does not count', () => {
    expect(found('darwin', {}, ['/System/Applications/Utilities/Terminal.app', '/Applications/iTerm.app'])).toEqual(['terminal', 'iterm', 'custom']);
    expect(found('darwin', {}, ['/Applications/Utilities/Terminal.app'])).toEqual(['terminal', 'custom']);
    expect(found('darwin', { PATH: '/usr/bin' }, ['/usr/bin/konsole', '/usr/bin/iterm'])).toEqual(['custom']);
  });

  it('Linux: the programs on PATH, and an empty entry of PATH is not a folder', () => {
    const env = { PATH: '/usr/local/bin::/usr/bin' };
    expect(found('linux', env, ['/usr/bin/konsole', 'konsole', 'gnome-terminal'])).toEqual(['konsole', 'custom']);
    expect(found('linux', env, ['/usr/local/bin/gnome-terminal', '/usr/bin/x-terminal-emulator'])).toEqual(['gnome-terminal', 'x-terminal-emulator', 'custom']);
    expect(found('linux', {}, ['/usr/bin/konsole'])).toEqual(['custom']);
  });

  it('lists every app of the platform in the order of spec D5, found or not', () => {
    expect(detectApps({ platform: 'win32', env: {}, exists: () => false })).toEqual([
      { id: 'wt', label: 'Windows Terminal', found: false },
      { id: 'pwsh', label: 'PowerShell 7', found: false },
      { id: 'powershell', label: 'Windows PowerShell', found: false },
      { id: 'cmd', label: 'Command Prompt', found: true },
      { id: 'custom', label: 'Custom', found: true },
    ]);
  });
});
