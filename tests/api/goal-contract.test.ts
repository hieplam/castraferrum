// The contract of the goal check with the epic-loop skill (goal G11 of the self-verify work, castraferrum issue 536).
// One fixture manifest gives the same result for each row in both places: `E goals` of epic-loop commits the manifest
// `both-expect-kinds.json` and the line that `--json` prints for it, and the goal service of the console must read
// exactly that result when it runs the real script on the same manifest.
// The real `epic.mjs` is needed: with no script the test fails, it never skips (tests/support/epic-script.ts).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { RandomIdGenerator } from '../../server/adapters/ids/random-id-generator';
import { createMemoryRepositories } from '../../server/adapters/memory';
import { DefaultGoalService } from '../../server/services/goal-service';
import { FAKE_EPIC_SCRIPT, realEpicScript, realGoalFixtures } from '../support/epic-script';
import { GITHUB_REPO, createGateWorld, disposeGateSeed } from '../support/gate-world';

const REPO_ID = '11111111-1111-4111-8111-111111111111';
const EPIC = 1;
const MANIFEST = 'goals/both-expect-kinds.json';
const TEST_TIMEOUT_MS = 240_000;

type Row = { id: string; pass: boolean; value: number | null; of: number | null; line: string };
type Expected = { goals: Row[]; passed: number; total: number; sha: string };
type Fixture = { setup: string[]; goals: { id: string; checks: { file?: string }[] }[] };

afterAll(disposeGateSeed);

describe('goal_contract', () => {
  it('the goal service reads the committed result of both-expect-kinds.json from the real epic.mjs', async () => {
    const script = realEpicScript();
    const fixture = JSON.parse(readFileSync(join(realGoalFixtures(), 'both-expect-kinds.json'), 'utf8')) as Fixture;
    const expected = JSON.parse(readFileSync(join(realGoalFixtures(), 'both-expect-kinds.expected.json'), 'utf8')) as Expected;
    // The fixture names its sample file by the path in agent-plugins, so main of the test repository holds it at that path.
    const sample = fixture.goals.flatMap((goal) => goal.checks.map((check) => check.file)).find((file) => file !== undefined)!;

    const world = createGateWorld();
    try {
      const repos = createMemoryRepositories();
      const now = new Date(Date.UTC(2026, 11, 19));
      const clock = { now: () => now };
      await repos.repos.insert({ id: REPO_ID, name: 'gate repo', path: world.repoPath, createdAt: now });
      await repos.gate.setRepoGate(REPO_ID, { enabled: true, githubRepo: GITHUB_REPO, checkCommand: [] }, now);
      await world.host.openIssue(GITHUB_REPO, { title: 'the epic', body: '', labels: [] });
      world.commitMain({ [MANIFEST]: `${JSON.stringify({ ...fixture, epic: EPIC }, null, 2)}\n`, [sample]: readFileSync(join(realGoalFixtures(), 'both-expect-kinds.sample.txt'), 'utf8') });
      const goals = new DefaultGoalService({ goals: repos.goals, repos: repos.repos, gate: repos.gate, host: world.host, workspace: world.workspace, clock, ids: new RandomIdGenerator(), epicScript: script });

      // The rows of both cadences: a pass after a merge, then the nightly pass.
      expect(await goals.afterMerge({ repo: GITHUB_REPO, repoPath: world.repoPath, jobId: 'job-1' })).toEqual({ errors: [] });
      expect(await goals.nightly(now)).toEqual({ errors: [] });
      expect(world.lines().filter((line) => line.includes(' goals '))).toEqual([`node "${script}" goals ${MANIFEST} --json --cadence merge`, `node "${script}" goals ${MANIFEST} --json --cadence nightly`]);

      const stored = new Map((await repos.goals.listRows(GITHUB_REPO, MANIFEST)).map((row) => [row.rowId, row]));
      const read = fixture.goals.map(({ id }): Row | null => {
        const row = stored.get(id);
        return row ? { id: row.rowId, pass: row.pass, value: row.value, of: row.of, line: row.line } : null;
      });
      expect(read).toEqual(expected.goals);
      expect(expected.goals.filter((row) => !row.pass).map((row) => row.id)).toEqual(['PART-LINE', 'NOT-A-REGEX']);

      const sha = world.bare.sha('main').slice(0, 7);
      expect(expected.sha).toBe('<short sha>');
      expect([...stored.values()].map((row) => row.sha)).toEqual(expected.goals.map(() => sha));
      const failing = expected.goals.filter((row) => !row.pass).map((row) => row.id);
      const comments = world.gh.read().issues.find((issue) => issue.number === EPIC)!.comments.map((comment) => comment.body);
      expect(comments.at(-1)).toBe(`loop-goals: ${JSON.stringify({ passed: expected.passed, total: expected.total, failing, sha })}`);
    } finally {
      world.dispose();
    }
  }, TEST_TIMEOUT_MS);

  it('the test double prints the line of the real epic.mjs on the kind of rows that the tests of the console use', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lc-goal-contract-'));
    try {
      const row = (id: string, code: string, more: Record<string, unknown> = {}) => ({ id, outcome: `row ${id}`, checks: [{ run: `node -e "${code}"` }], ...more });
      const scored = (id: string, code: string) => ({ id, outcome: `row ${id}`, checks: [{ run: `node -e "${code}"`, score: '(\\d+)/(\\d+) rows' }] });
      const goals = [
        row('A', 'process.exit(0)'),
        row('B', 'process.exit(1)'),
        scored('C', "console.log('5/8 rows')"),
        scored('D', "console.log('4/8 rows'); process.exit(1)"),
        scored('E', "console.log('no number')"),
        row('N', 'process.exit(0)', { cadence: 'nightly' }),
        row('O', 'process.exit(1)', { cadence: 'nightly' }),
      ];
      writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ setup: [], goals }));
      for (const cadence of ['merge', 'nightly']) {
        const run = (script: string) => {
          const r = spawnSync(process.execPath, [script, 'goals', 'manifest.json', '--json', '--cadence', cadence], { cwd: dir, encoding: 'utf8' });
          return { status: r.status, stdout: r.stdout };
        };
        const real = run(realEpicScript());
        expect(real.status, cadence).toBe(1);
        expect(run(FAKE_EPIC_SCRIPT), cadence).toEqual(real);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, TEST_TIMEOUT_MS);
});
