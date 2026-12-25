// The MCP server (ADR 0008) as a real process against the real server (composeServer) and the test Postgres. The test is the MCP
// client: it starts `node scripts/mcp.mjs` in the folder of another repository and speaks the protocol on its pipes. Results are
// cross-checked with SELECT.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loopBody, resetApi, startApi, testPool, type ApiServer } from '../support/api-kit';
import { McpProcess } from '../support/mcp-process';

const TOOLS = [
  'repo_status',
  'loop_list',
  'loop_get',
  'loop_create',
  'loop_update',
  'loop_start',
  'loop_stop',
  'loop_archive',
  'loop_restore',
  'run_list',
  'run_get',
  'run_logs',
  'probe_set',
  'probe_remove',
  'schedule_preview',
  'executor_list',
];
const MOCK = { kind: 'mock', config: { durationSec: 600, failRate: 0 } };
const YEARLY = '0 0 1 1 *';

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'lc-mcp-api-')));
/** The "other repository": a real git repository with a lane in `.worktrees`. */
const REPO = join(base, 'eden');
const LANE = join(REPO, '.worktrees', 'lane');
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Fake Dev', '-c', 'user.email=fake@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'pipe' });

let pool: pg.Pool;
const open: McpProcess[] = [];
function mcp(url: string, opts: { cwd?: string; env?: Record<string, string> } = {}): McpProcess {
  const proc = new McpProcess({ cwd: opts.cwd ?? REPO, url, ...(opts.env ? { env: opts.env } : {}) });
  open.push(proc);
  return proc;
}

beforeAll(() => {
  mkdirSync(REPO);
  git(REPO, 'init', '-q', '-b', 'main');
  git(REPO, 'commit', '-q', '--allow-empty', '-m', 'first commit');
  git(REPO, 'worktree', 'add', '-q', join('.worktrees', 'lane'), '-b', 'lane');
  pool = testPool();
});
afterAll(async () => {
  await pool?.end();
  rmSync(base, { recursive: true, force: true });
});
afterEach(async () => {
  await Promise.all(open.splice(0).map((p) => p.close()));
});

describe('a console with no sign-in', () => {
  let server: ApiServer;
  let url: string;
  /** The repo of `resetApi`: another repository of the same console. */
  let otherRepoId: string;

  beforeAll(async () => {
    server = await startApi();
    url = await server.listen();
  });
  afterAll(async () => {
    await server?.shutdown();
  });
  beforeEach(async () => {
    otherRepoId = await resetApi(server);
  });

  const api = async (method: 'GET' | 'POST', path: string, payload?: object) => {
    const res = await server.app.inject({ method, url: `/api${path}`, ...(payload ? { payload } : {}) });
    return { status: res.statusCode, body: res.body ? res.json() : null };
  };
  const rows = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows;

  it('the handshake names the server and the repository, and the tool list is exactly the loop tools', async () => {
    const client = mcp(url);
    const init = await client.initialize();
    expect(init.result.protocolVersion).toBe('2025-06-18');
    expect(init.result.serverInfo.name).toBe('castraferrum');
    expect(init.result.instructions).toContain(REPO);
    const { tools } = (await client.request('tools/list')).result as { tools: { name: string; inputSchema: { type: string } }[] };
    expect(tools.map((t) => t.name)).toEqual(TOOLS);
    for (const tool of tools) expect(tool.inputSchema.type).toBe('object');
    // The steps of a person have no tool (ADR 0008).
    expect(tools.filter((t) => /ratify|gate|goal|card|terminal|setting|auth|repo_(delete|remove)/.test(t.name))).toEqual([]);
    expect(client.stderr).toContain(`repository ${REPO}`);
  });

  it('loop_create registers the repository, makes the loop and starts it; loop_stop cancels the run; the run tools read it back', async () => {
    const client = mcp(url);
    expect((await client.call('repo_status')).value).toEqual({ console: url, repo: { path: REPO, registered: false, id: null, name: null }, loops: { total: 0, active: 0 } });
    expect((await client.call('loop_list')).value).toEqual({ loops: [] });
    expect(await rows('SELECT 1 FROM repos WHERE path = $1', [REPO])).toHaveLength(0);

    const made = await client.call('loop_create', { name: 'nightly tidy', prompt: 'Tidy the notes', cron: YEARLY, executor: MOCK, timeoutSec: 600, start: true });
    expect(made.text, made.text).not.toMatch(/^[A-Z_]+:/);
    expect(made.value).toMatchObject({ name: 'nightly tidy', status: 'active', prompt: 'Tidy the notes', cron: YEARLY, executor: MOCK, maxConcurrent: 1, timeoutSec: 600 });
    expect(made.value.runningRuns).toHaveLength(1);
    const id = made.value.id as string;
    expect(await rows('SELECT l.name, l.status, r.path FROM loops l JOIN repos r ON r.id = l.repo_id WHERE l.id = $1', [id])).toEqual([{ name: 'nightly tidy', status: 'active', path: REPO }]);
    expect(await rows("SELECT trigger FROM runs WHERE loop_id = $1 AND status = 'running'", [id])).toEqual([{ trigger: 'start' }]);

    const status = (await client.call('repo_status')).value;
    expect(status.repo).toMatchObject({ path: REPO, registered: true, name: 'eden' });
    expect(status.loops).toEqual({ total: 1, active: 1 });
    expect((await client.call('loop_list', { status: 'active' })).value.loops.map((l: { id: string }) => l.id)).toEqual([id]);
    expect((await client.call('loop_list', { status: 'stopped' })).value.loops).toEqual([]);

    const stopped = await client.call('loop_stop', { loopId: id });
    expect(stopped.value).toMatchObject({ id, status: 'stopped', runningRuns: [] });
    expect(await rows('SELECT status FROM loops WHERE id = $1', [id])).toEqual([{ status: 'stopped' }]);

    const { runs, nextCursor } = (await client.call('run_list', { loopId: id })).value;
    expect(nextCursor).toBeNull();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ iteration: 1, trigger: 'start', status: 'cancelled' });
    const run = (await client.call('run_get', { runId: runs[0].id })).value;
    expect(run).toMatchObject({ id: runs[0].id, loopId: id, promptSnapshot: 'Tidy the notes' });
    const stored = await rows('SELECT seq, message FROM run_logs WHERE run_id = $1 ORDER BY seq', [run.id]);
    expect(stored.length).toBeGreaterThan(0);
    const logs = (await client.call('run_logs', { runId: run.id })).value;
    expect(logs.lines.map((l: { seq: number; message: string }) => ({ seq: l.seq, message: l.message }))).toEqual(stored);
    expect(logs.omittedBefore).toBe(0);
    expect((await client.call('run_logs', { runId: run.id, limit: 1 })).value).toMatchObject({ lines: [{ seq: stored.at(-1).seq }], omittedBefore: stored.length - 1 });
  });

  it('a session in a lane of the repository reaches the loops of the repository, and makes no second repo', async () => {
    const main = mcp(url);
    const made = (await main.call('loop_create', { name: 'from main', prompt: 'p', cron: YEARLY, executor: MOCK })).value;
    expect(made.status).toBe('stopped');
    const lane = mcp(url, { cwd: LANE });
    expect((await lane.initialize()).result.instructions).toContain(`${REPO}.`);
    expect((await lane.call('loop_list')).value.loops.map((l: { id: string }) => l.id)).toEqual([made.id]);
    await lane.call('loop_create', { name: 'from lane', prompt: 'p', cron: YEARLY, executor: MOCK });
    expect(await rows('SELECT path FROM repos WHERE path LIKE $1', [`${REPO}%`])).toEqual([{ path: REPO }]);
  });

  it('a loop of another repository is out of reach: not listed, and every loop and run tool refuses it and changes nothing', async () => {
    const foreign = (await api('POST', '/loops', loopBody({ name: 'not yours' }))).body;
    expect(foreign.repo.id).toBe(otherRepoId);
    await api('POST', `/loops/${foreign.id}/start`);
    await api('POST', `/loops/${foreign.id}/stop`);
    const run = (await api('GET', `/loops/${foreign.id}/runs`)).body.items[0];
    const before = await rows('SELECT status, version, name, archived_at FROM loops WHERE id = $1', [foreign.id]);

    const client = mcp(url);
    await client.call('loop_create', { name: 'mine', prompt: 'p', cron: YEARLY, executor: MOCK });
    expect((await client.call('loop_list')).value.loops.map((l: { name: string }) => l.name)).toEqual(['mine']);
    const loopCalls: [string, Record<string, unknown>][] = [
      ['loop_get', {}],
      ['loop_start', {}],
      ['loop_stop', {}],
      ['loop_archive', {}],
      ['loop_restore', {}],
      ['loop_update', { name: 'taken over' }],
      ['run_list', {}],
      ['probe_set', { command: ['node', 'probe.mjs'] }],
      ['probe_remove', {}],
    ];
    for (const [name, args] of loopCalls) {
      const res = await client.call(name, { loopId: foreign.id, ...args });
      expect(res.isError, name).toBe(true);
      expect(res.text, name).toMatch(/^LOOP_NOT_IN_THIS_REPO: /);
    }
    for (const name of ['run_get', 'run_logs']) {
      const res = await client.call(name, { runId: run.id });
      expect(res.text, name).toMatch(/^LOOP_NOT_IN_THIS_REPO: /);
    }
    expect(await rows('SELECT status, version, name, archived_at FROM loops WHERE id = $1', [foreign.id])).toEqual(before);
    expect(await rows('SELECT count(*)::int AS n FROM runs WHERE loop_id = $1', [foreign.id])).toEqual([{ n: 1 }]);
    expect(await rows('SELECT 1 FROM loop_probes WHERE loop_id = $1', [foreign.id])).toHaveLength(0);
  });

  it('a session whose repository the console does not know cannot reach a loop either', async () => {
    const foreign = (await api('POST', '/loops', loopBody())).body;
    const res = await mcp(url).call('loop_start', { loopId: foreign.id });
    expect(res.text).toMatch(/^LOOP_NOT_IN_THIS_REPO: /);
    expect(await rows('SELECT status FROM loops WHERE id = $1', [foreign.id])).toEqual([{ status: 'stopped' }]);
    expect(await rows('SELECT 1 FROM repos WHERE path = $1', [REPO])).toHaveLength(0);
  });

  it('loop_update changes only the given fields; archive and restore; the errors of the console come back with their code', async () => {
    const client = mcp(url);
    const made = (await client.call('loop_create', { name: 'weekly', description: 'keep me', prompt: 'old prompt', cron: YEARLY, executor: MOCK, timeoutSec: 600, maxConcurrent: 3 })).value;
    const updated = (await client.call('loop_update', { loopId: made.id, cron: '30 8 * * 1', prompt: 'new prompt', timeoutSec: null })).value;
    expect(updated).toMatchObject({ name: 'weekly', description: 'keep me', prompt: 'new prompt', cron: '30 8 * * 1', timeoutSec: null, maxConcurrent: 3, executor: MOCK, version: made.version + 1 });
    expect(await rows('SELECT cron, prompt, timeout_sec, max_concurrent, description FROM loops WHERE id = $1', [made.id])).toEqual([
      { cron: '30 8 * * 1', prompt: 'new prompt', timeout_sec: null, max_concurrent: 3, description: 'keep me' },
    ]);

    const bad = await client.call('loop_update', { loopId: made.id, cron: 'every day' });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/^VALIDATION_FAILED: /);
    expect(bad.text).toContain('"field":"cron"');
    expect((await client.call('loop_create', { name: 'weekly', prompt: 'p', cron: YEARLY, executor: MOCK })).text).toMatch(/^LOOP_NAME_TAKEN: /);
    expect((await client.call('loop_stop', { loopId: made.id })).text).toMatch(/^LOOP_NOT_ACTIVE: /);
    expect((await client.call('loop_get', { loopId: '00000000-0000-4000-8000-000000000000' })).text).toMatch(/^LOOP_NOT_FOUND: /);
    const typo = await client.call('loop_create', { name: 'x', prompt: 'p', cron: YEARLY, shedule: 'typo' });
    expect(typo.isError).toBe(true);
    expect(typo.text).toMatch(/^INVALID_ARGUMENTS: /);
    expect(typo.text).toContain('shedule');

    expect((await client.call('loop_archive', { loopId: made.id })).value).toMatchObject({ archived: true });
    expect((await client.call('loop_list')).value.loops).toEqual([]);
    expect((await client.call('loop_list', { archived: true })).value.loops.map((l: { id: string }) => l.id)).toEqual([made.id]);
    expect((await client.call('loop_restore', { loopId: made.id })).value).toMatchObject({ archived: false, status: 'stopped' });
    expect(await rows('SELECT archived_at FROM loops WHERE id = $1', [made.id])).toEqual([{ archived_at: null }]);
  });

  it('probe_set saves the probe, loop_get shows it, probe_remove deletes it', async () => {
    const client = mcp(url);
    const made = (await client.call('loop_create', { name: 'goal loop', prompt: 'p', cron: YEARLY, executor: MOCK })).value;
    expect((await client.call('loop_get', { loopId: made.id })).value.probe).toBeNull();
    const saved = (await client.call('probe_set', { loopId: made.id, command: ['node', 'probe.mjs'], tokenBudget: 5000 })).value;
    expect(saved.probe).toMatchObject({ loopId: made.id, command: ['node', 'probe.mjs'], tokenBudget: 5000 });
    expect((await client.call('loop_get', { loopId: made.id })).value.probe.command).toEqual(['node', 'probe.mjs']);
    expect(await rows('SELECT 1 FROM loop_probes WHERE loop_id = $1', [made.id])).toHaveLength(1);
    expect((await client.call('probe_remove', { loopId: made.id })).value).toEqual({ probe: null });
    expect(await rows('SELECT 1 FROM loop_probes WHERE loop_id = $1', [made.id])).toHaveLength(0);
  });

  it('schedule_preview and executor_list read the console', async () => {
    const client = mcp(url);
    const preview = (await client.call('schedule_preview', { cron: '30 8 * * 1,3,5', timezone: 'Europe/Amsterdam' })).value;
    expect(preview.cron).toBe('30 8 * * 1,3,5');
    expect(preview.nextRuns).toHaveLength(5);
    expect((await client.call('schedule_preview', { cron: 'nonsense' })).text).toMatch(/^INVALID_CRON: /);
    const kinds = (await client.call('executor_list')).value.executors.map((e: { kind: string }) => e.kind);
    expect(kinds).toEqual((await api('GET', '/executors')).body.items.map((e: { kind: string }) => e.kind));
    expect(kinds).toContain('claude');
  });

  it('CASTRAFERRUM_REPO names the repository when the working folder is another one', async () => {
    const client = mcp(url, { cwd: base, env: { CASTRAFERRUM_REPO: LANE } });
    expect((await client.call('repo_status')).value.repo.path).toBe(REPO);
  });

  it('the process ends with code 0 when the client closes its input', async () => {
    const client = new McpProcess({ cwd: REPO, url });
    await client.initialize();
    expect(await client.close()).toBe(0);
  });

  it('a console that does not run gives an error that says how to start it', async () => {
    const res = await mcp('http://127.0.0.1:1').call('loop_list');
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/^CONSOLE_UNREACHABLE: Cannot reach the Castraferrum console at http:\/\/127\.0\.0\.1:1 /);
    expect(res.text).toContain('npm start');
  });
});

describe('a console with a sign-in', () => {
  const CREDENTIALS = { username: 'owner', password: 'password1' };
  let server: ApiServer;
  let url: string;

  beforeAll(async () => {
    server = await startApi({ auth: CREDENTIALS });
    url = await server.listen();
  });
  afterAll(async () => {
    await server?.shutdown();
  });
  beforeEach(async () => {
    expect((await server.app.inject({ method: 'POST', url: '/api/__test/reset' })).statusCode).toBe(204);
  });

  it('with the credentials in its environment the server signs in once and works', async () => {
    const client = mcp(url, { env: { LOOPS_USERNAME: CREDENTIALS.username, LOOPS_PASSWORD: CREDENTIALS.password } });
    const made = await client.call('loop_create', { name: 'signed in', prompt: 'p', cron: YEARLY, executor: MOCK });
    expect(made.value).toMatchObject({ name: 'signed in', status: 'stopped' });
    expect((await client.call('loop_list')).value.loops).toHaveLength(1);
    expect(client.stderr).not.toContain(CREDENTIALS.password);
  });

  it('with no credentials each tool says which variables to set, and nothing is written', async () => {
    const res = await mcp(url).call('loop_create', { name: 'no session', prompt: 'p', cron: YEARLY, executor: MOCK });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/^UNAUTHENTICATED: /);
    expect(res.text).toContain('LOOPS_USERNAME and LOOPS_PASSWORD');
    expect((await pool.query('SELECT 1 FROM loops')).rows).toHaveLength(0);
  });

  it('a wrong password comes back as INVALID_CREDENTIALS', async () => {
    const res = await mcp(url, { env: { LOOPS_USERNAME: CREDENTIALS.username, LOOPS_PASSWORD: 'wrong-password' } }).call('loop_list');
    expect(res.text).toMatch(/^INVALID_CREDENTIALS: /);
  });
});
