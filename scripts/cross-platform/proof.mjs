// The harmless command that terminal-check.mjs puts in place of `claude --resume`: it writes down where it runs.
//   node proof.mjs <file> <session id> [text]
import { renameSync, writeFileSync } from 'node:fs';

const [file, sessionId, ...rest] = process.argv.slice(2);
const proof = {
  folder: process.cwd(),
  sessionId,
  text: rest,
  // Claude Code needs a terminal device on both sides.
  terminal: { stdin: process.stdin.isTTY === true, stdout: process.stdout.isTTY === true, columns: process.stdout.columns ?? null },
  shellPid: process.ppid,
  termProgram: process.env.TERM_PROGRAM ?? null,
};
console.log(`session ${sessionId} in ${proof.folder}`);
// A reader never sees half a file.
writeFileSync(`${file}.part`, JSON.stringify(proof, null, 2));
renameSync(`${file}.part`, file);
