// The fake terminal of the tests (open-in-terminal spec D11). The console runs `node fake-terminal.mjs <json>` in place of a terminal app when
// `LOOPS_TERMINAL_LAUNCHER` names this file. The JSON is `{ app, argv, cwd }`: what the console would have started, and where.
// - `FAKE_TERMINAL_LOG=<file>`: each call appends its JSON to that file as one line. No variable, no log.
// - `FAKE_TERMINAL_FAIL=<reason>`: it logs nothing, writes the reason (`notFound`, `automationDenied`, `exited`, `timeout`) to stderr and exits 1.
import { appendFileSync } from 'node:fs';

const { FAKE_TERMINAL_LOG: log, FAKE_TERMINAL_FAIL: reason } = process.env;
if (reason) {
  process.stderr.write(`${reason}\n`);
  process.exitCode = 1;
} else if (log) {
  appendFileSync(log, `${JSON.stringify(JSON.parse(process.argv[2]))}\n`);
}
