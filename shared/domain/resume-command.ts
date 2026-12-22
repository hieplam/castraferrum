// The two texts of the terminal setting (open-in-terminal spec D3 and D7): the command that resumes a session, and the launcher of the
// app Custom. The server, the live preview of the editor and the tests use the same functions, so a text is good or bad everywhere.

export const DEFAULT_RESUME_COMMAND = 'claude --resume {sessionId}';
/** The longest command or launcher, in characters. */
export const COMMAND_MAX = 500;

/** What is wrong with a one-line text. `invalid`: a character that jsonb cannot store and no command line can hold. */
type LineIssue = 'required' | 'tooLong' | 'multiLine' | 'invalid';
export type ResumeCommandIssue = LineIssue | 'unknownPlaceholder' | 'missingSessionId';
export type LauncherIssue = LineIssue | 'unclosedQuote' | 'missingCommand';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function checkLine(text: string): LineIssue | null {
  if (text.trim() === '') return 'required';
  if ([...text].length > COMMAND_MAX) return 'tooLong';
  if (/[\r\n\u2028\u2029]/.test(text)) return 'multiLine';
  if (/[\0\p{Surrogate}]/u.test(text)) return 'invalid'; // with the flag u, only half of a pair matches
  return null;
}

/** Spec D3: 1 to 500 characters, one line, `{sessionId}` at least once and no other `{word}`. `null` = the template is good. */
export function checkResumeCommand(template: string): ResumeCommandIssue | null {
  const line = checkLine(template);
  if (line) return line;
  const words = [...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
  if (words.some((w) => w !== 'sessionId')) return 'unknownPlaceholder';
  return words.length === 0 ? 'missingSessionId' : null;
}

/** Claude Code names a session with a UUID. */
export function isSessionId(id: string): boolean {
  return UUID.test(id);
}

/** The command of one session. Throws for a bad template, and for an id that is not a UUID: a UUID cannot carry shell syntax. */
export function resolveResumeCommand(template: string, sessionId: string): string {
  const issue = checkResumeCommand(template);
  if (issue) throw new Error(`Bad resume command: ${issue}`);
  if (!isSessionId(sessionId)) throw new Error('The session id is not a UUID');
  return template.replaceAll('{sessionId}', sessionId);
}

/** The program of a launcher and its arguments, with `{cwd}` and `{command}` still in them. */
export type Launcher = { file: string; args: string[] };

/**
 * Splits at white space. Double and single quotes keep white space inside an argument and are dropped. There is no escape character,
 * so the backslashes of a Windows path stay. `null` = a quote has no end.
 */
function splitWords(text: string): string[] | null {
  const words: string[] = [];
  let word: string | null = null;
  let quote: string | null = null;
  for (const c of text) {
    if (quote !== null) {
      if (c === quote) quote = null;
      else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      word ??= '';
    } else if (/\s/.test(c)) {
      if (word !== null) words.push(word);
      word = null;
    } else {
      word = (word ?? '') + c;
    }
  }
  if (quote !== null) return null;
  if (word !== null) words.push(word);
  return words;
}

function parseLauncher(template: string): Launcher | LauncherIssue {
  const line = checkLine(template);
  if (line) return line;
  const words = splitWords(template);
  if (words === null) return 'unclosedQuote';
  const [file = '', ...args] = words;
  if (file === '') return 'required';
  return args.some((a) => a.includes('{command}')) ? { file, args } : 'missingCommand';
}

/** Spec D7: a program, then arguments of which at least one holds `{command}`. `null` = the launcher is good. */
export function checkLauncher(template: string): LauncherIssue | null {
  const parsed = parseLauncher(template);
  return typeof parsed === 'string' ? parsed : null;
}

/** The argv of a launcher. Throws for a launcher that `checkLauncher` refuses. */
export function splitLauncher(template: string): Launcher {
  const parsed = parseLauncher(template);
  if (typeof parsed === 'string') throw new Error(`Bad launcher: ${parsed}`);
  return parsed;
}
