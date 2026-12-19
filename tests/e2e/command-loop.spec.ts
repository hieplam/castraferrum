// E2E for a command loop (UC-43, spec 5.6 of the self-verify work): a loop whose executor kind is \`command\` runs one command in
// its registered repository on its schedule, with no model session. Real from end to end: browser -> build -> Fastify -> Postgres
// (test DB, test mode) -> the real command executor, which starts real child processes (\`node\`). Cron ticks arrive by advancing
// the server clock (\`/api/__test/clock\`). Every assertion on a run is checked against a \`SELECT\` on the DB, then on the run page.
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { databaseUrl, loadDotEnv } from '../../server/config';
import { api, fill, pickRepo } from '../support/form-kit';
import { gotoApp } from '../support/ui';

loadDotEnv();
test.use({ timezoneId: 'Asia/Ho_Chi_Minh' });

/** The last line of the passing command: the form of a check line of spec 5.2. */
const PASS_LINE = 'CHECK PASS fast 1s';
/** The last line of the failing command. */
const FAIL_LINE = 'CHECK FAIL fast unit: 1 test failed';
/** Expected values. Status words: \`RUN_STATUSES\` of shared/domain/run.ts. Exit codes: the commands below. */
const FAIL_ARGV = ['node', '-e', `console.log('unit tests'); console.log('${FAIL_LINE}'); process.exit(3)`];
/** A command that stays alive far longer than its 1 second limit. */
const SLOW_ARGV = ['node', '-e', 'setTimeout(() => {}, 60000)'];

let db: pg.Pool;
test.beforeAll(() => {
  db = new pg.Pool({ connectionString: databaseUrl(process.env, 'test'), max: 3 });
});
test.afterAll(async () => {
  await db?.end();
});

type RunRow = { id: string; iteration: number | null; trigger: string; status: string; exit_code: number | null; summary: string | null; error: string | null; session_id: string | null; executor_kind: string };
const runsOf = async (loopId: string) =>
  (await db.query<RunRow>('SELECT id, iteration, trigger, status, exit_code, summary, error, session_id, executor_kind FROM runs WHERE loop_id = $1 ORDER BY started_at, id', [loopId])).rows;
async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await read();
    if (ok(v)) return v;
    if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting: ${JSON.stringify(v)}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}
/** The run of \`loopId\` with this trigger, once it has left \`running\`. */
const ended = async (loopId: string, trigger: string) =>
  (await until(() => runsOf(loopId), (rows) => rows.some((r) => r.trigger === trigger && r.status !== 'running'))).find((r) => r.trigger === trigger)!;

/** Opens the run page and returns once it shows the run. */
async function openRun(page: Page, runId: string): Promise<void> {
  await gotoApp(page, `/runs/${runId}`);
  await expect(page.getByTestId('run-page')).toBeVisible();
}

test('UC-43: a command loop - made in the form, it runs its command in the repo on Start and on its schedule with no session: exit code 0 and the last line give a succeeded run; exit code 3 gives a failed run; a command over its limit ends timed_out; 0 sessions', { tag: '@UC-43' }, async ({ page, request }) => {
  test.setTimeout(120_000);
  expect((await request.post('/api/__test/reset')).status()).toBe(204);
  const clock = async (at: string) => expect((await request.post('/api/__test/clock', { data: { at } })).status()).toBe(200);
  await clock('2026-11-02T03:00:05Z');
  // The repo holds the script of the command: \`node check.mjs\` finds it only when the command runs in the registered repo.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'lc-command-loop-')));
  writeFileSync(join(dir, 'check.mjs'), `console.log('unit tests: 12 passed');\nconsole.log('${PASS_LINE}');\n`);
  const repo = await api<{ id: string }>(request, 'POST', '/api/repos', { path: dir, name: 'command-repo' });
  expect(repo.status).toBe(201);
  const repoId = repo.body.id;
  const base = { repoId, prompt: '', cron: '0 0 1 1 *', timezone: 'Asia/Ho_Chi_Minh' };

  // 1. The API takes the executor kind \`command\`: an argv array, no prompt.
  const failing = await api<{ id: string }>(request, 'POST', '/api/loops', { ...base, name: 'UC-43 exit 3', executor: { kind: 'command', config: { argv: FAIL_ARGV } } });
  expect(failing.status, JSON.stringify(failing.body)).toBe(201);
  const slow = await api<{ id: string }>(request, 'POST', '/api/loops', { ...base, name: 'UC-43 too slow', executor: { kind: 'command', config: { argv: SLOW_ARGV, timeoutSec: 1 } } });
  expect(slow.status, JSON.stringify(slow.body)).toBe(201);
  // A shell string is refused: the config is an argv array.
  const shell = await api<{ error: { code: string; details: { issues: { field: string }[] } } }>(request, 'POST', '/api/loops', { ...base, name: 'UC-43 shell string', executor: { kind: 'command', config: { argv: 'node check.mjs' } } });
  expect(shell.status).toBe(400);
  expect(shell.body.error.details.issues.map((i) => i.field)).toEqual(['executor.config.argv']);

  // 2. The passing loop is made THROUGH THE FORM: every 1 minute, executor Command, one argument per line.
  await gotoApp(page, '/loops/new');
  await expect(page.getByTestId('sched-out')).toHaveAttribute('data-state', 'ok');
  await fill(page, 'f-name', 'UC-43 nightly check');
  await pickRepo(page, 'command-repo');
  await fill(page, 'sched-minutes', '1');
  await page.getByTestId('f-executor-command').click();
  await expect(page.getByTestId('f-prompt')).toHaveCount(0); // a command loop has no prompt
  await fill(page, 'f-command', 'node\ncheck.mjs');
  await page.getByTestId('form-submit').click();
  await expect(page).toHaveURL(/\/loops\/[0-9a-f-]{36}$/);
  const loopId = page.url().split('/').pop()!;
  expect((await db.query('SELECT executor_kind, executor_config, prompt FROM loops WHERE id = $1', [loopId])).rows[0]).toEqual({
    executor_kind: 'command',
    executor_config: { argv: ['node', 'check.mjs'] },
    prompt: '',
  });

  // 3. Start gives run #1; then the schedule fires (the clock moves to the next minute) and gives run #2.
  await page.getByTestId('loop-start').click();
  const first = await ended(loopId, 'start');
  expect(first).toMatchObject({ iteration: 1, status: 'succeeded', exit_code: 0, summary: PASS_LINE, error: null, session_id: null });
  await clock('2026-11-02T03:01:05Z');
  const scheduled = await ended(loopId, 'schedule');
  expect(scheduled).toMatchObject({ iteration: 2, status: 'succeeded', exit_code: 0, summary: PASS_LINE, error: null, session_id: null });
  expect((await api(request, 'POST', `/api/loops/${loopId}/stop`)).status).toBe(200);
  // The log holds the output of the command, line by line.
  const logs = (await db.query<{ message: string }>('SELECT message FROM run_logs WHERE run_id = $1 ORDER BY seq', [scheduled.id])).rows.map((r) => r.message);
  expect(logs).toEqual(expect.arrayContaining(['unit tests: 12 passed', PASS_LINE]));

  // The run page: Succeeded, exit code 0, the last line as the summary, no session.
  await openRun(page, scheduled.id);
  await expect(page.getByTestId('run-header')).toHaveAttribute('data-status', 'succeeded');
  await expect(page.getByTestId('run-exit-code')).toHaveText('0');
  await expect(page.getByTestId('run-summary')).toHaveText(PASS_LINE);
  await expect(page.getByTestId('run-session')).toHaveCount(0);
  await expect(page.getByTestId('run-log')).toContainText(PASS_LINE);
  await page.screenshot({ path: 'reports/uc43/run-succeeded.png', fullPage: true });

  // 4. A command that exits with 3: a failed run with exit code 3 and its last line.
  expect((await api(request, 'POST', `/api/loops/${failing.body.id}/start`)).status).toBe(200);
  const failed = await ended(failing.body.id, 'start');
  expect(failed).toMatchObject({ status: 'failed', exit_code: 3, summary: FAIL_LINE, error: 'Exit code 3', session_id: null });
  expect((await api(request, 'POST', `/api/loops/${failing.body.id}/stop`)).status).toBe(200);
  await openRun(page, failed.id);
  await expect(page.getByTestId('run-header')).toHaveAttribute('data-status', 'failed');
  await expect(page.getByTestId('run-exit-code')).toHaveText('3');
  await expect(page.getByTestId('run-banner')).toContainText('Exit code 3');
  await expect(page.getByTestId('run-summary')).toHaveText(FAIL_LINE);
  await page.screenshot({ path: 'reports/uc43/run-failed.png', fullPage: true });

  // 5. A command over its limit of 1 second ends timed_out; it has no exit code.
  expect((await api(request, 'POST', `/api/loops/${slow.body.id}/start`)).status).toBe(200);
  const late = await ended(slow.body.id, 'start');
  expect(late).toMatchObject({ status: 'timed_out', exit_code: null, session_id: null });
  expect((await api(request, 'POST', `/api/loops/${slow.body.id}/stop`)).status).toBe(200);
  await openRun(page, late.id);
  await expect(page.getByTestId('run-header')).toHaveAttribute('data-status', 'timed_out');
  await expect(page.getByTestId('run-exit-code')).toHaveCount(0);

  // 6. No agent session was started: every run ran the command executor, and neither the Mock nor the Claude executor
  // (each reports a session as its first event) was called.
  const all = (await db.query<{ runs: number; sessions: number; other: number }>(
    `SELECT count(*)::int AS runs, count(session_id)::int AS sessions, count(*) FILTER (WHERE executor_kind <> 'command')::int AS other FROM runs`,
  )).rows[0];
  expect(all).toEqual({ runs: 4, sessions: 0, other: 0 });
  const period = await api<{ currentExecution: { id: string } }>(request, 'GET', `/api/loops/${loopId}`);
  const detail = await api<{ sessionIds: string[]; stats: { sessions: number; succeeded: number } }>(request, 'GET', `/api/executions/${period.body.currentExecution.id}`);
  expect(detail.body.sessionIds).toEqual([]);
  expect(detail.body.stats).toMatchObject({ sessions: 0, succeeded: 2 });
});
