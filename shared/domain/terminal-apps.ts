// The terminal apps that the console can open (open-in-terminal spec D5): the ids, the labels and the order of each platform.

export type TerminalPlatform = 'win32' | 'darwin' | 'linux';

export const TERMINAL_APP_IDS = [
  'wt',
  'pwsh',
  'powershell',
  'cmd',
  'terminal',
  'iterm',
  'gnome-terminal',
  'konsole',
  'x-terminal-emulator',
  'custom',
] as const;
export type TerminalAppId = (typeof TERMINAL_APP_IDS)[number];

const LABELS: Record<TerminalAppId, string> = {
  wt: 'Windows Terminal',
  pwsh: 'PowerShell 7',
  powershell: 'Windows PowerShell',
  cmd: 'Command Prompt',
  terminal: 'Terminal',
  iterm: 'iTerm2',
  'gnome-terminal': 'GNOME Terminal',
  konsole: 'Konsole',
  'x-terminal-emulator': 'x-terminal-emulator',
  custom: 'Custom',
};

/** The default app is the first one found, in this order. Custom is on every platform and always comes last. */
const BY_PLATFORM: Record<TerminalPlatform, readonly TerminalAppId[]> = {
  win32: ['wt', 'pwsh', 'powershell', 'cmd', 'custom'],
  darwin: ['terminal', 'iterm', 'custom'],
  linux: ['gnome-terminal', 'konsole', 'x-terminal-emulator', 'custom'],
};

/** An app with the answer of the detection: `found` says whether this machine has it. Custom is always found. */
export type TerminalApp = { id: TerminalAppId; label: string; found: boolean };

/** The apps of one platform, in the order of spec D5. */
export function appsOf(platform: TerminalPlatform): { id: TerminalAppId; label: string }[] {
  return BY_PLATFORM[platform].map((id) => ({ id, label: LABELS[id] }));
}

/** `process.platform` as one of the three platforms. Every system other than Windows and macOS counts as Linux, as in the folder browser. */
export function terminalPlatform(platform: string): TerminalPlatform {
  return platform === 'win32' || platform === 'darwin' ? platform : 'linux';
}
