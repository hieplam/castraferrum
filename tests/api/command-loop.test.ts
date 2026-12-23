// A command loop on the real server (composeServer) and the test Postgres (UC-43, spec 5.6 of the self-verify work): the scheduler, the
// database trigger of `max_concurrent` and the command executor together. The commands are real child processes (`node`), cron ticks
// arrive by moving the test clock, and results are cross-checked with a SELECT on the DB.
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { clockPastAMinute, loopBody, resetApi, startApi, startThenSkippedRun, testPool, type ApiServer } from '../support/api-kit';
import { skipSingle } from '../support/server-text';

let server: ApiServer;
let pool: pg.Pool;
beforeAll(async () => {
  server = await startApi();
  pool = testPool();
});
afterAll(async () => {
  await server?.shutdown();
  await pool?.end();
});
beforeEach(async () => {
  await resetApi(server);
});

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) {
  const res = await server.app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as Json }) });
  return { status: res.statusCode, body: (res.body ? res.json() : null) as Json };
}
const command = (argv: unknown, over: Record<string, unknown> = {}, config: Record<string, unknown> = {}) =>
  loopBody({ prompt: '', timeoutSec: null, executor: { kind: 'command', config: { argv, ...config } }, ...over });
const node = (script: string) => ['node', '-e', script];
const clock = async (advanceMs: number) => expect((await call('POST', '/api/__test/clock', { advanceMs })).status).toBe(200);
const runsOf = async (loopId: string) =>
  (await pool.query('SELECT id, iteration, trigger, status, skip_reason, exit_code, summary, error, session_id FROM runs WHERE loop_id = $1 ORDER BY started_at, id', [loopId])).rows as Json[];
const ended = async (loopId: string, n = 1) => {
  await vi.waitFor(async () => expect((await runsOf(loopId)).filter((r) => r.status !== 'running' && r.status !== 'skipped')).toHaveLength(n), { timeout: 15_000, interval: 50 });
  return (await runsOf(loopId)).filter((r) => r.status !== 'skipped');
};
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
/** A command that writes its pid to a file and then stays alive; the file tells the test that the process started. */
function longCommand(): { argv: string[]; pid: () => Promise<number> } {
  const file = join(realpathSync(mkdtempSync(join(tmpdir(), 'lc-command-pid-'))), 'pid');
  return {
    argv: node(`require('fs').writeFileSync(${JSON.stringify(file)}, String(process.pid)); setTimeout(() => {}, 600000)`),
    pid: async () => Number(await vi.waitFor(() => readFileSync(file, 'utf8'), { timeout: 10_000, interval: 50 })),
  };
}

describe('GET /api/executors', () => {
  it('lists the kind command with its config schema: argv is a required array of strings, timeoutSec an optional whole number of seconds', async () => {
    const item = (await call('GET', '/api/executors')).body.items.find((e: Json) => e.kind === 'command');
    expect(item).toMatchObject({
      kind: 'command',
      label: 'Command',
      configSchema: {
        type: 'object',
        required: ['argv'],
        properties: {
          argv: { type: 'array', minItems: 1, maxItems: 64, items: { type: 'string', minLength: 1 } },
          timeoutSec: { type: 'integer', minimum: 1, maximum: 86400 },
        },
      },
    });
  });
});

describe('POST /api/loops with the executor kind command', () => {
  it('201 with no prompt; the config is kept as an argv array', async () => {
    const res = await call('POST', '/api/loops', command(['npm', 'run', 'check:fast'], {}, { timeoutSec: 150 }));
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ prompt: '', executor: { kind: 'command', config: { argv: ['npm', 'run', 'check:fast'], timeoutSec: 150 } } });
    const row = (await pool.query('SELECT prompt, executor_kind, executor_config FROM loops WHERE id = $1', [res.body.id])).rows[0];
    expect(row).toEqual({ prompt: '', executor_kind: 'command', executor_config: { argv: ['npm', 'run', 'check:fast'], timeoutSec: 150 } });
  });

  it('400 for a shell string, an empty argv, a missing argv and a timeout below 1; nothing is written', async () => {
    for (const [config, field] of [
      [{ argv: 'npm run check' }, 'executor.config.argv'],
      [{ argv: [] }, 'executor.config.argv'],
      [{}, 'executor.config.argv'],
      [{ argv: ['npm'], timeoutSec: 0 }, 'executor.config.timeoutSec'],
    ] as const) {
      const res = await call('POST', '/api/loops', loopBody({ prompt: '', executor: { kind: 'command', config } }));
      expect([res.status, res.body.error.code, res.body.error.details.issues.map((i: Json) => i.field)], JSON.stringify(config)).toEqual([400, 'VALIDATION_FAILED', [field]]);
    }
    expect((await pool.query('SELECT count(*)::int AS n FROM loops')).rows[0].n).toBe(0);
  });

  it('the prompt stays required for the other kinds', async () => {
    const res = await call('POST', '/api/loops', loopBody({ prompt: '' }));
    expect([res.status, res.body.error.details.issues.map((i: Json) => `${i.field}:${i.code}`)]).toEqual([400, ['prompt:required']]);
  });
});

describe('a command loop runs', () => {
  it('Start, then the schedule: each fire runs the command; exit code 0 gives a succeeded run with the last line, and no run has a session', async () => {
    const loop = (await call('POST', '/api/loops', command(node("console.log('unit tests: 12 passed'); console.log('CHECK PASS fast 1s')"), { cron: '* * * * *' }))).body;
    await clockPastAMinute(server);
    expect((await call('POST', `/api/loops/${loop.id}/start`)).status).toBe(200);
    await ended(loop.id, 1);
    await clock(61_000);
    const rows = await ended(loop.id, 2);
    expect(rows.map((r) => [r.iteration, r.trigger, r.status, r.exit_code, r.summary, r.error, r.session_id])).toEqual([
      [1, 'start', 'succeeded', 0, 'CHECK PASS fast 1s', null, null],
      [2, 'schedule', 'succeeded', 0, 'CHECK PASS fast 1s', null, null],
    ]);
    const run = (await call('GET', `/api/runs/${rows[1]!.id}`)).body;
    expect(run).toMatchObject({ status: 'succeeded', exitCode: 0, summary: 'CHECK PASS fast 1s', sessionId: null, costUsd: null, executorKind: 'command' });
    const logs = (await call('GET', `/api/runs/${run.id}/logs`)).body.items.map((l: Json) => l.message);
    expect(logs).toEqual([expect.stringMatching(/^Start round #2 · command node -e /), 'unit tests: 12 passed', 'CHECK PASS fast 1s', 'End · exit code 0']);
    const detail = (await call('GET', `/api/loops/${loop.id}`)).body;
    expect(detail.currentExecution.stats).toMatchObject({ runs: 2, succeeded: 2, failed: 0, sessions: 0 });
    expect(detail.lastRun).toMatchObject({ exitCode: 0, summary: 'CHECK PASS fast 1s' });
  });

  it('a command that exits with 3: a failed run with exit code 3; the loop stays active and the next fire runs again', async () => {
    const loop = (await call('POST', '/api/loops', command(node("console.log('CHECK FAIL fast unit: 1 test failed'); process.exit(3)"), { cron: '* * * * *' }))).body;
    await clockPastAMinute(server);
    await call('POST', `/api/loops/${loop.id}/start`);
    await ended(loop.id, 1);
    await clock(61_000);
    const rows = await ended(loop.id, 2);
    expect(rows.map((r) => [r.iteration, r.status, r.exit_code, r.summary, r.error, r.session_id])).toEqual([
      [1, 'failed', 3, 'CHECK FAIL fast unit: 1 test failed', 'Exit code 3', null],
      [2, 'failed', 3, 'CHECK FAIL fast unit: 1 test failed', 'Exit code 3', null],
    ]);
    const detail = (await call('GET', `/api/loops/${loop.id}`)).body;
    expect(detail).toMatchObject({ status: 'active', currentExecution: { stats: { failed: 2, succeeded: 0, sessions: 0 } } });
  });

  it('max_concurrent 1: a fire while the command still runs gives a skipped run and no second process; Stop cancels the run and stops the process', async () => {
    const long = longCommand();
    const loop = (await call('POST', '/api/loops', command(long.argv, { cron: '* * * * *' }))).body;
    const base = await server.listen();
    let pid = 0;
    await startThenSkippedRun(server, base, loop.id, async () => {
      pid = await long.pid();
      expect(alive(pid)).toBe(true);
    });
    expect((await runsOf(loop.id)).map((r) => [r.iteration, r.status, r.skip_reason])).toEqual([
      [1, 'running', null],
      [null, 'skipped', skipSingle('#1')],
    ]);
    // The database refuses a second running run of this loop by itself (trigger runs_max_concurrent_per_loop).
    await expect(
      pool.query(
        `INSERT INTO runs (id, loop_id, execution_id, iteration, trigger, status, started_at, prompt_snapshot, executor_kind, executor_config)
         SELECT gen_random_uuid(), loop_id, execution_id, 99, 'schedule', 'running', now(), '', 'command', '{}' FROM runs WHERE loop_id = $1 AND status = 'running'`,
        [loop.id],
      ),
    ).rejects.toThrow();

    expect((await call('POST', `/api/loops/${loop.id}/stop`)).status).toBe(200);
    expect((await runsOf(loop.id))[0]).toMatchObject({ status: 'cancelled', exit_code: null, session_id: null });
    await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: 10_000, interval: 50 });
  });

  it('the time limit of the loop: a command that runs past it ends timed_out, and the process is stopped', async () => {
    const long = longCommand();
    const loop = (await call('POST', '/api/loops', command(long.argv, { timeoutSec: 60 }))).body;
    await call('POST', `/api/loops/${loop.id}/start`);
    const pid = await long.pid();
    await clock(61_000);
    const [run] = await ended(loop.id, 1);
    expect(run).toMatchObject({ status: 'timed_out', exit_code: null, error: 'Timed out (60 seconds) - cancelled' });
    await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: 10_000, interval: 50 });
  });

  it('the timeout of the config: a command over it ends timed_out by itself, in real time, with no clock move', async () => {
    const long = longCommand();
    const loop = (await call('POST', '/api/loops', command(long.argv, {}, { timeoutSec: 1 }))).body;
    await call('POST', `/api/loops/${loop.id}/start`);
    const pid = await long.pid();
    const [run] = await ended(loop.id, 1);
    expect(run).toMatchObject({ status: 'timed_out', exit_code: null, error: 'Timed out (1 seconds) - the command was stopped', session_id: null });
    await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: 10_000, interval: 50 });
  });
});
