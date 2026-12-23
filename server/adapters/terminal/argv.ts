// How each terminal app starts (open-in-terminal spec D6 and D7). The repo path is always an argument of its own, except in the two
// macOS apps, where a shell reads it: there it is quoted for the shell and then for AppleScript.
import { splitLauncher } from '../../../shared/domain/resume-command';
import type { TerminalAppId } from '../../../shared/domain/terminal-apps';

export type LaunchInput = {
  /** The repo folder. */
  cwd: string;
  /** The resolved resume command. */
  command: string;
  /** The launcher of the settings; only `custom` reads it. */
  launcher: string;
  /** The shell inside Windows Terminal: PowerShell 7 when it is there. */
  innerShell: 'pwsh' | 'powershell';
};

export type Launch = {
  file: string;
  args: string[];
  cwd: string;
  /** `osascript` ends at once and says whether it worked; every other app is the window itself. */
  waitForExit: boolean;
  /** Windows: Node adds no quotes to `args`. */
  verbatim?: true;
};

/** One word for a POSIX shell. */
export function shQuote(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

/** A string literal of AppleScript. */
export function appleScriptString(text: string): string {
  return `"${text.replace(/[\\"]/g, '\\$&')}"`;
}

/** Text that cmd passes on as it is: a ^ before each character that would act. */
export function cmdEscape(text: string): string {
  return text.replace(/[()%!^"<>&|]/g, '^$&');
}

/**
 * The arguments of a PowerShell that runs the command and stays. The command is encoded (Base64 of UTF-16LE), because its quotes do not
 * survive Windows Terminal, which builds a new command line from its arguments, and its ; is a separator there.
 */
const powershellArgs = (command: string): string[] => ['-NoExit', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')];

/**
 * The title of a window that `start` opens. `start` reads its first argument as a title only when it has quotes, and Node adds them only
 * for a space. An empty title makes cmd print "Not enough memory resources are available to process this command." after the command.
 */
const TITLE = 'Castraferrum session';

/**
 * A console program in a window of its own. Node starts a detached child with no console at all, and a shell with no console ends at
 * once, so `start` of cmd makes the window.
 */
const NEW_WINDOW = ['/d', '/c', 'start'];

export function launchArgv(app: TerminalAppId, { cwd, command, launcher, innerShell }: LaunchInput): Launch {
  const start = (file: string, ...args: string[]): Launch => ({ file, args, cwd, waitForExit: false });
  const osascript = (...lines: string[]): Launch => ({ ...start('osascript', ...lines.flatMap((line) => ['-e', line])), waitForExit: true });
  const inRepo = () => appleScriptString(`cd ${shQuote(cwd)} && ${command}`);
  // The shell stays open when the session ends.
  const bash = ['bash', '-lc', `${command}; exec bash`];
  // `wt` reads a bare ; in any argument as the start of its next command.
  const wt = (arg: string) => arg.replaceAll(';', '\\;');

  switch (app) {
    case 'wt':
      return start('wt.exe', '-w', 'new', '-d', wt(cwd), `${innerShell}.exe`, ...powershellArgs(command));
    case 'pwsh':
    case 'powershell':
      return start('cmd.exe', ...NEW_WINDOW, TITLE, `${app}.exe`, ...powershellArgs(command));
    case 'cmd':
      // Node writes a " as \", which cmd does not know. The inner cmd removes the first and the last quote and runs the rest as it is.
      return { ...start('cmd.exe', ...NEW_WINDOW, `"${TITLE}"`, 'cmd.exe', '/K', cmdEscape(`"${command}"`)), verbatim: true };
    case 'terminal':
      return osascript('tell application "Terminal"', 'activate', `do script ${inRepo()}`, 'end tell');
    case 'iterm':
      return osascript(
        'tell application "iTerm"',
        'activate',
        'create window with default profile',
        `tell current session of current window to write text ${inRepo()}`,
        'end tell',
      );
    case 'gnome-terminal':
      return start('gnome-terminal', `--working-directory=${cwd}`, '--', ...bash);
    case 'konsole':
      return start('konsole', '--workdir', cwd, '-e', ...bash);
    case 'x-terminal-emulator':
      return start('x-terminal-emulator', '-e', ...bash);
    case 'custom': {
      // One pass, so a value that holds a placeholder is not filled in again.
      const fill = (word: string) => word.replace(/\{(cwd|command)\}/g, (_all, name: string) => (name === 'cwd' ? cwd : command));
      const { file, args } = splitLauncher(launcher);
      return start(fill(file), ...args.map(fill));
    }
  }
}
