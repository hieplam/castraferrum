import { accessSync, constants, lstatSync } from 'node:fs';
import { posix, win32 } from 'node:path';
import { appsOf, type TerminalApp, type TerminalAppId, type TerminalPlatform } from '../../../shared/domain/terminal-apps';

export type Machine = {
  platform: TerminalPlatform;
  env: Record<string, string | undefined>;
  exists: (path: string) => boolean;
};

/** macOS apps are not on PATH: each one has fixed places. */
const MAC_APPS: Partial<Record<TerminalAppId, string[]>> = {
  terminal: ['/System/Applications/Utilities/Terminal.app', '/Applications/Utilities/Terminal.app'],
  iterm: ['/Applications/iTerm.app'],
};

function pathFolders({ platform, env }: Machine): string[] {
  if (platform !== 'win32') return (env.PATH ?? '').split(':').filter(Boolean);
  // Windows writes the name as `Path`, and a copy of process.env does not ignore the letter case.
  const name = Object.keys(env).find((k) => k.toUpperCase() === 'PATH');
  return ((name && env[name]) || '').split(';').map((p) => p.replaceAll('"', '')).filter(Boolean);
}

/** The apps of the platform, each with `found` (open-in-terminal spec D6, Detection). Custom, and cmd on Windows, are always there. */
export function detectApps(machine: Machine): TerminalApp[] {
  const { platform, exists } = machine;
  const folders = pathFolders(machine);
  const onPath = (id: TerminalAppId) =>
    folders.some((folder) => exists(platform === 'win32' ? win32.join(folder, `${id}.exe`) : posix.join(folder, id)));
  const found = (id: TerminalAppId): boolean => {
    if (id === 'custom' || id === 'cmd') return true;
    return platform === 'darwin' ? (MAC_APPS[id] ?? []).some(exists) : onPath(id);
  };
  return appsOf(platform).map((app) => ({ ...app, found: found(app.id) }));
}

/**
 * The `exists` of the real machine. On Windows it looks at the entry itself and does not follow it: `wt.exe` is an app execution alias,
 * a link that no file call can open.
 */
export function isOnDisk(path: string): boolean {
  try {
    if (process.platform === 'win32') lstatSync(path);
    else accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
