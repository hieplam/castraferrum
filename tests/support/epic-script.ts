// Where the tests find `epic.mjs` of the epic-loop skill. The goal check of the console is that script (`E goals`), and it
// lives in the repository agent-plugins. Most tests run the test double. The tests of the contract run the real one.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultEpicScript } from '../../server/config';

/** The test double: `goals <manifest> --json --cadence <name>` on rows with one `run` check. */
export const FAKE_EPIC_SCRIPT = fileURLToPath(new URL('./fake-epic.mjs', import.meta.url));

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const IN_AGENT_PLUGINS = ['plugins', 'epic-loop', 'skills', 'epic-loop', 'scripts', 'epic.mjs'];

/** The main checkout of this repository, also when the test runs in a worktree. */
function mainCheckout(): string {
  try {
    return dirname(execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim());
  } catch {
    return ROOT;
  }
}

/** Each place where the real script can be, in the order of the search. */
export function realEpicScriptPlaces(env: NodeJS.ProcessEnv = process.env): string[] {
  return [
    ...(env.LOOPS_EPIC_SCRIPT ? [env.LOOPS_EPIC_SCRIPT] : []),
    join(dirname(mainCheckout()), 'agent-plugins', ...IN_AGENT_PLUGINS),
    join(ROOT, 'agent-plugins-checkout', ...IN_AGENT_PLUGINS),
    defaultEpicScript(),
  ];
}

/**
 * The real `epic.mjs`. A test of the contract never skips: with no script it fails, and the message names each place.
 */
export function realEpicScript(): string {
  const places = realEpicScriptPlaces();
  const found = places.find((place) => existsSync(place));
  if (!found) throw new Error(`the epic.mjs of the epic-loop skill is in none of these places:\n${places.join('\n')}\nSet LOOPS_EPIC_SCRIPT, or clone agent-plugins next to this repository.`);
  return found;
}

/** The folder of the goal fixtures that the real script commits next to its tests. */
export const realGoalFixtures = (): string => join(dirname(realEpicScript()), 'tests', 'fixtures', 'goals');
