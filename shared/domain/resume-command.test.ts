import { describe, expect, it } from 'vitest';
import { checkLauncher, checkResumeCommand, COMMAND_MAX, DEFAULT_RESUME_COMMAND, resolveResumeCommand, splitLauncher } from './resume-command';

const ID = '3f2b8c1e-5d4a-4f6b-9c7d-0a1b2c3d4e5f';

describe('checkResumeCommand (spec D3)', () => {
  it.each([
    ['the default', DEFAULT_RESUME_COMMAND, null],
    ['extra flags', 'claude --resume {sessionId} --verbose', null],
    ['{sessionId} twice', 'echo {sessionId}; claude --resume {sessionId}', null],
    ['a shell block in braces, which is no {word}', 'if ($true) { claude --resume {sessionId} }', null],
    ['no {sessionId}', 'claude --resume', 'missingSessionId'],
    ['a line feed', 'claude --resume {sessionId}\nls', 'multiLine'],
    ['a carriage return', 'claude --resume {sessionId}\rls', 'multiLine'],
    ['another placeholder', 'cd {repo}', 'unknownPlaceholder'],
    ['another placeholder next to {sessionId}', 'cd {repo} && claude --resume {sessionId}', 'unknownPlaceholder'],
    ['an empty text', '', 'required'],
    ['only spaces', '   ', 'required'],
    ['a NUL character, which jsonb cannot store', 'claude --resume {sessionId}\0', 'invalid'],
    ['half of a surrogate pair, which jsonb cannot store', 'claude --resume {sessionId}\ud800', 'invalid'],
  ])('%s', (_name, template, expected) => {
    expect(checkResumeCommand(template)).toBe(expected);
  });

  it('500 characters pass and 501 give tooLong; a character outside the BMP counts as one', () => {
    const fill = (n: number, c = 'x') => '{sessionId}' + c.repeat(n - '{sessionId}'.length);
    expect(COMMAND_MAX).toBe(500); // source: spec D3
    expect(checkResumeCommand(fill(500))).toBeNull(); // source: spec D3
    expect(checkResumeCommand(fill(501))).toBe('tooLong'); // source: spec D3
    expect(checkResumeCommand(fill(500, '\u{1F600}'))).toBeNull(); // assumed: counted as the loop fields count (loop-input.ts)
  });
});

describe('resolveResumeCommand (spec D3)', () => {
  it('the default resolves with a UUID', () => {
    expect(resolveResumeCommand(DEFAULT_RESUME_COMMAND, ID)).toBe(`claude --resume ${ID}`); // source: spec D3
  });

  it('{sessionId} twice is replaced twice', () => {
    expect(resolveResumeCommand('echo {sessionId}; claude --resume {sessionId}', ID)).toBe(`echo ${ID}; claude --resume ${ID}`); // source: plan OT1
  });

  it.each(['mock-1', '', `${ID}; rm -rf x`, `${ID}\n`, ` ${ID}`, ID.slice(1)])('a session id that is no UUID throws: %j', (id) => {
    expect(() => resolveResumeCommand(DEFAULT_RESUME_COMMAND, id)).toThrow('not a UUID');
  });

  it('a bad template throws with its code', () => {
    expect(() => resolveResumeCommand('claude --resume', ID)).toThrow('missingSessionId');
  });
});

describe('splitLauncher and checkLauncher (spec D7)', () => {
  it('a program and three arguments; the quotes go, the placeholders stay', () => {
    expect(splitLauncher('ghostty -e "{command}" --cwd={cwd}')).toEqual({ file: 'ghostty', args: ['-e', '{command}', '--cwd={cwd}'] }); // source: plan OT1
  });

  it.each([
    ['a quoted program with a space, and backslashes stay', '"C:\\Program Files\\WezTerm\\wezterm.exe" start --cwd {cwd} {command}', { file: 'C:\\Program Files\\WezTerm\\wezterm.exe', args: ['start', '--cwd', '{cwd}', '{command}'] }],
    ['single quotes keep double quotes', `kitty sh -c 'echo "hi"; {command}'`, { file: 'kitty', args: ['sh', '-c', 'echo "hi"; {command}'] }],
    ['a quote inside a word joins its parts', 'app --run="{command} now"', { file: 'app', args: ['--run={command} now'] }],
    ['an empty quoted argument stays', 'app "" {command}', { file: 'app', args: ['', '{command}'] }],
    ['many spaces and tabs separate once', '  app \t  {command}  ', { file: 'app', args: ['{command}'] }],
  ])('%s', (_name, template, expected) => {
    expect(checkLauncher(template)).toBeNull();
    expect(splitLauncher(template)).toEqual(expected); // assumed: the quote rules of splitLauncher
  });

  it.each([
    ['no {command}', 'ghostty --cwd={cwd}', 'missingCommand'],
    ['{command} as the program', '"{command}" --cwd={cwd}', 'missingCommand'],
    ['an open double quote', 'ghostty -e "{command}', 'unclosedQuote'],
    ['an open single quote', "/opt/o'neil/term {command}", 'unclosedQuote'],
    ['an empty text', '', 'required'],
    ['an empty program', '"" {command}', 'required'],
    ['a line break', 'ghostty -e\n{command}', 'multiLine'],
    ['501 characters', 'app {command} '.padEnd(501, 'x'), 'tooLong'],
    ['a NUL character', 'app\0 {command}', 'invalid'],
  ])('%s is refused, and the split throws', (_name, template, code) => {
    expect(checkLauncher(template)).toBe(code);
    expect(() => splitLauncher(template)).toThrow(code);
  });

  it('property: quoting any argv and splitting it gives the same argv back', () => {
    const chars = ['a', 'Z', '0', ' ', '\t', "'", '\\', '/', '=', '{', '}', ';', '&', '$', '\u00e9'];
    let seed = 142;
    const next = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const word = (min: number) => Array.from({ length: min + next(8) }, () => chars[next(chars.length)]).join('');
    for (let i = 0; i < 300; i++) {
      const argv = [word(1), ...Array.from({ length: next(5) }, () => word(0)), '{command}'];
      const template = argv.map((a) => `"${a}"`).join(' ');
      expect(splitLauncher(template), template).toEqual({ file: argv[0], args: argv.slice(1) });
    }
  });
});
