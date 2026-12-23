import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import type { TerminalAppId } from '../../../shared/domain/terminal-apps';
import { appleScriptString, cmdEscape, launchArgv, shQuote, type LaunchInput } from './argv';

// A repo path with a space and a ', and a command with ; and ". Expected argv, source: spec D6 (the table), D7 for custom.
const POSIX = "/srv/it's a repo";
const WINDOWS = "C:\\it's a repo";
const COMMAND = 'claude --resume 55418851-0c1d-4b7e-9f2a-3e6d0b1c89d3; echo "done"';
/** The text that `-EncodedCommand` of PowerShell reads. source: about_PowerShell_exe, "Base64-encoded version of a command", UTF-16LE. */
const encoded = (text: string) => Buffer.from(text, 'utf16le').toString('base64');
const launch = (app: TerminalAppId, over: Partial<LaunchInput> = {}) => launchArgv(app, { cwd: POSIX, command: COMMAND, launcher: '', innerShell: 'pwsh', ...over });

describe('launchArgv, one snapshot for each app', () => {
  it('wt: a new window in the repo, PowerShell inside, and the command encoded: wt loses the quotes of an argument (issue 613)', () => {
    expect(launch('wt', { cwd: WINDOWS })).toEqual({
      file: 'wt.exe',
      args: ['-w', 'new', '-d', WINDOWS, 'pwsh.exe', '-NoExit', '-EncodedCommand', encoded(COMMAND)],
      cwd: WINDOWS,
      waitForExit: false,
    });
  });

  it('wt: Windows PowerShell inside when PowerShell 7 is not there; a ; of the repo path is escaped', () => {
    expect(launch('wt', { cwd: 'C:\\a;b', innerShell: 'powershell' }).args.slice(2, 5)).toEqual(['-d', 'C:\\a\\;b', 'powershell.exe']);
  });

  // Node starts a detached child with no console, so `start` of cmd makes the window (issue 613).
  it.each(['pwsh', 'powershell'] as const)('%s: start opens its window, and the command is encoded', (app) => {
    expect(launch(app, { cwd: WINDOWS })).toEqual({
      file: 'cmd.exe',
      args: ['/d', '/c', 'start', 'Castraferrum session', `${app}.exe`, '-NoExit', '-EncodedCommand', encoded(COMMAND)],
      cwd: WINDOWS,
      waitForExit: false,
    });
  });

  // The inner cmd does not read \" as a quote, so the command goes in one pair of quotes that it removes (cmd /?). The outer one
  // removes each ^ and passes on the character after it.
  it('cmd: start opens its window; the command as it is, in the outer quotes that cmd removes', () => {
    expect(launch('cmd', { cwd: WINDOWS })).toEqual({
      file: 'cmd.exe',
      args: ['/d', '/c', 'start', '"Castraferrum session"', 'cmd.exe', '/K', '^"claude --resume 55418851-0c1d-4b7e-9f2a-3e6d0b1c89d3; echo ^"done^"^"'],
      cwd: WINDOWS,
      waitForExit: false,
      verbatim: true,
    });
  });

  it('terminal: the repo path in single quotes for the shell, then " and \\ escaped for AppleScript', () => {
    expect(launch('terminal')).toMatchInlineSnapshot(`
      {
        "args": [
          "-e",
          "tell application "Terminal"",
          "-e",
          "activate",
          "-e",
          "do script "cd '/srv/it'\\\\''s a repo' && claude --resume 55418851-0c1d-4b7e-9f2a-3e6d0b1c89d3; echo \\"done\\""",
          "-e",
          "end tell",
        ],
        "cwd": "/srv/it's a repo",
        "file": "osascript",
        "waitForExit": true,
      }
    `);
  });

  it('iterm: the same line, written to the session of a new window', () => {
    expect(launch('iterm')).toMatchInlineSnapshot(`
      {
        "args": [
          "-e",
          "tell application "iTerm"",
          "-e",
          "activate",
          "-e",
          "create window with default profile",
          "-e",
          "tell current session of current window to write text "cd '/srv/it'\\\\''s a repo' && claude --resume 55418851-0c1d-4b7e-9f2a-3e6d0b1c89d3; echo \\"done\\""",
          "-e",
          "end tell",
        ],
        "cwd": "/srv/it's a repo",
        "file": "osascript",
        "waitForExit": true,
      }
    `);
  });

  it('gnome-terminal', () => {
    expect(launch('gnome-terminal')).toMatchInlineSnapshot(`
      {
        "args": [
          "--working-directory=/srv/it's a repo",
          "--",
          "bash",
          "-lc",
          "claude --resume 55418851-0c1d-4b7e-9f2a-3e6d0b1c89d3; echo "done"; exec bash",
        ],
        "cwd": "/srv/it's a repo",
        "file": "gnome-terminal",
        "waitForExit": false,
      }
    `);
  });

  it('konsole', () => {
    expect(launch('konsole')).toMatchInlineSnapshot(`
      {
        "args": [
          "--workdir",
          "/srv/it's a repo",
          "-e",
          "bash",
          "-lc",
          "claude --resume 55418851-0c1d-4b7e-9f2a-3e6d0b1c89d3; echo "done"; exec bash",
        ],
        "cwd": "/srv/it's a repo",
        "file": "konsole",
        "waitForExit": false,
      }
    `);
  });

  it('x-terminal-emulator', () => {
    expect(launch('x-terminal-emulator')).toMatchInlineSnapshot(`
      {
        "args": [
          "-e",
          "bash",
          "-lc",
          "claude --resume 55418851-0c1d-4b7e-9f2a-3e6d0b1c89d3; echo "done"; exec bash",
        ],
        "cwd": "/srv/it's a repo",
        "file": "x-terminal-emulator",
        "waitForExit": false,
      }
    `);
  });

  it('custom: {cwd} and {command} are filled in, each inside its own argument', () => {
    expect(launch('custom', { launcher: 'ghostty --dir={cwd} -e "sh -c {command}"' })).toMatchInlineSnapshot(`
      {
        "args": [
          "--dir=/srv/it's a repo",
          "-e",
          "sh -c claude --resume 55418851-0c1d-4b7e-9f2a-3e6d0b1c89d3; echo "done"",
        ],
        "cwd": "/srv/it's a repo",
        "file": "ghostty",
        "waitForExit": false,
      }
    `);
  });

  it('custom: a repo path that holds {command} or $& stays as it is', () => {
    expect(launch('custom', { cwd: '/r/{command}$&', launcher: 'kitty {cwd} {cwd} {command}' }).args).toEqual(['/r/{command}$&', '/r/{command}$&', COMMAND]);
  });
});

/** 200 texts from the characters that quoting can break, from a fixed seed. */
function nastyTexts(): string[] {
  const chars = ['a', ' ', "'", '"', '\\', '$', '`', ';', '&', '|', '*', '!', '~', '(', '#', '%', '\t', '\u00e9'];
  let seed = 143;
  const next = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  return Array.from({ length: 200 }, () => Array.from({ length: next(12) }, () => chars[next(chars.length)]).join(''));
}

describe('the quoting helpers', () => {
  // Windows has no sh; the helper is for the macOS apps only.
  it.skipIf(process.platform === 'win32')('property: a real sh reads shQuote(text) back as the same text', () => {
    const texts = nastyTexts();
    const r = spawnSync('sh', ['-c', `printf '%s\\0' ${texts.map(shQuote).join(' ')}`], { encoding: 'utf8' });
    expect(r.stdout.split('\0').slice(0, -1)).toEqual(texts); // source: the sh of this machine
  });

  it('property: cmd reads cmdEscape(text) back as the same text, and no character of it acts before that', () => {
    for (const text of nastyTexts()) {
      const s = cmdEscape(text);
      expect(s).toMatch(/^(?:[^()%!^"<>&|]|\^[()%!^"<>&|])*$/); // source: the special characters that `cmd /?` lists
      expect(s.replace(/\^(.)/g, '$1')).toBe(text);
    }
  });

  it('property: an AppleScript string has no open quote inside, and reads back as the same text', () => {
    for (const text of nastyTexts()) {
      const s = appleScriptString(text);
      expect(s).toMatch(/^"(?:[^"\\]|\\["\\])*"$/); // source: the string literal of AppleScript
      expect(s.slice(1, -1).replace(/\\(.)/g, '$1')).toBe(text);
    }
  });
});
