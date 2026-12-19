#!/usr/bin/env node
// A test double of `epic.mjs goals <manifest> --json --cadence <name>` of the epic-loop skill. The console runs that
// command for the goal number, and the script lives in another repository, so a test that must not need it runs this file.
// It knows one kind of check: `{ "run", "score"? }`. A row passes when its command exits with 0 and its score matches.
// It prints the one line of `--json`. tests/api/goal-contract.test.ts compares that line with the line of the real script.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const [command, manifestPath, ...flags] = process.argv.slice(2);
const cadence = flags.includes('--cadence') ? flags[flags.indexOf('--cadence') + 1] : undefined;
if (command !== 'goals' || !manifestPath || !flags.includes('--json') || !cadence) {
  console.error('fake epic: only `goals <manifest> --json --cadence <name>`');
  process.exit(2);
}
const goals = JSON.parse(readFileSync(manifestPath, 'utf8')).goals.filter((goal) => (goal.cadence ?? 'merge') === cadence);
if (goals.length === 0) {
  console.error(`no goal with cadence ${cadence} in ${manifestPath}`);
  process.exit(2);
}

const rows = goals.map(({ id, checks }) => {
  const check = checks[0];
  const run = spawnSync(check.run, { shell: true, encoding: 'utf8' });
  const score = check.score ? new RegExp(check.score).exec(`${run.stdout}\n${run.stderr}`) : null;
  const pass = run.status === 0 && (!check.score || score !== null);
  const line = score ? `${id} ${score[0]}` : `${id} ${pass ? 'pass' : 'FAIL'}`;
  return { id, pass, value: score ? Number(score[1]) : null, of: score ? Number(score[2]) : null, line };
});
const passed = rows.filter((row) => row.pass).length;
const head = spawnSync('git', ['rev-parse', '--short=7', 'HEAD'], { encoding: 'utf8' });
const sha = head.status === 0 && head.stdout.trim() ? head.stdout.trim() : 'unknown';
console.log(JSON.stringify({ goals: rows, passed, total: rows.length, sha }));
process.exit(passed === rows.length ? 0 : 1);
