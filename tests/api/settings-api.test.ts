// GET and PUT /api/settings/terminal (open-in-terminal spec D2, D3, D7, D10) and the per-loop resumeCommand (D4), on the real server
// (composeServer) and the test Postgres. Every stored value is cross-checked with a SELECT.
import { hostname } from 'node:os';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appsOf, terminalPlatform } from '../../shared/domain/terminal-apps';
import { loopBody, resetApi, startApi, testPool, type ApiServer } from '../support/api-kit';

let server: ApiServer;
let pool: pg.Pool;
/** A machine that has every app of its platform. */
const start = () => startApi({ terminalExists: () => true }, { ticker: false });
beforeAll(async () => {
  server = await start();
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
const SETTINGS = '/api/settings/terminal';
const DEFAULT = 'claude --resume {sessionId}'; // source: spec D3
const stored = async () => (await pool.query("SELECT value FROM console_settings WHERE key = 'terminal'")).rows as Json[];
const issues = (body: Json) => (body.error.details.issues as Json[]).map((i) => [i.field, i.code]);

const platform = terminalPlatform(process.platform);
const [firstApp, secondApp] = appsOf(platform).map((a) => a.id);
/** An app of another operating system: the platform of this machine does not list it. */
const foreignApp = platform === 'win32' ? 'konsole' : 'wt';
const good = { app: 'custom', command: 'claude --resume {sessionId} --verbose', launcher: 'ghostty -e "{command}" --cwd={cwd}' };

describe('GET /api/settings/terminal', () => {
  it('an empty store answers the defaults, the apps of the platform and the host name', async () => {
    expect(await call('GET', SETTINGS)).toEqual({
      status: 200,
      body: {
        platform,
        host: hostname(),
        apps: appsOf(platform).map((a) => ({ ...a, found: true })),
        app: firstApp,
        command: DEFAULT,
        launcher: '',
        defaults: { app: firstApp, command: DEFAULT },
      },
    });
    expect(await stored()).toEqual([]); // reading writes nothing
  });
});

describe('PUT /api/settings/terminal', () => {
  it('PUT answers the GET shape, GET returns the saved values, and the row is in the database; a second PUT replaces it', async () => {
    const put = await call('PUT', SETTINGS, good);
    expect(put).toMatchObject({ status: 200, body: { ...good, platform, defaults: { app: firstApp, command: DEFAULT } } });
    expect(await call('GET', SETTINGS)).toEqual(put);
    expect(await stored()).toEqual([{ value: good }]);

    const second = { app: secondApp, command: DEFAULT, launcher: '' };
    expect((await call('PUT', SETTINGS, second)).status).toBe(200);
    expect((await call('GET', SETTINGS)).body).toMatchObject(second);
    expect(await stored()).toEqual([{ value: second }]);
  });

  it('the values survive a restart of the composed server on the same database', async () => {
    expect((await call('PUT', SETTINGS, good)).status).toBe(200);
    await server.shutdown();
    server = await start();
    expect((await call('GET', SETTINGS)).body).toMatchObject(good);
  });

  // source: spec D3, D5 and D7, except the codes required, unclosedQuote and invalid of a NUL: assumed
  it.each([
    ['command', 'missingSessionId', 'no {sessionId}', 'claude --resume'],
    ['command', 'multiLine', 'a line break', 'claude --resume {sessionId}\nls'],
    ['command', 'unknownPlaceholder', 'the placeholder {repo}', 'cd {repo} && claude --resume {sessionId}'],
    ['command', 'tooLong', '501 characters', '{sessionId}'.padEnd(501, 'x')],
    ['command', 'required', 'an empty text', ''],
    ['command', 'invalid', 'a NUL character', 'claude --resume {sessionId}\0'],
    ['launcher', 'missingCommand', 'no {command}', 'ghostty --cwd={cwd}'],
    ['launcher', 'unclosedQuote', 'an open quote', 'ghostty -e "{command}'],
    ['launcher', 'multiLine', 'a line break', 'ghostty -e\n{command}'],
    ['launcher', 'tooLong', '501 characters', 'app {command} '.padEnd(501, 'x')],
    ['launcher', 'required', 'an empty text', ''],
    ['app', 'invalid', 'an app of another platform', foreignApp],
    ['app', 'invalid', 'an unknown app', 'no-such-terminal'],
  ])('400 VALIDATION_FAILED at %s with %s for %s, and the stored value stays', async (field, code, _name, value) => {
    expect((await call('PUT', SETTINGS, good)).status).toBe(200);
    const res = await call('PUT', SETTINGS, { ...good, [field]: value });
    expect([res.status, res.body.error.code, issues(res.body)]).toEqual([400, 'VALIDATION_FAILED', [[field, code]]]);
    expect(await stored()).toEqual([{ value: good }]);
  });

  it('every bad field is named in one answer; a missing field is required', async () => {
    const all = await call('PUT', SETTINGS, { app: foreignApp, command: 'claude', launcher: 'x' });
    expect([all.status, issues(all.body)]).toEqual([400, [['app', 'invalid'], ['command', 'missingSessionId'], ['launcher', 'missingCommand']]]);
    const none = await call('PUT', SETTINGS, { app: firstApp, launcher: '' });
    expect([none.status, issues(none.body)]).toEqual([400, [['command', 'required']]]);
    expect(await stored()).toEqual([]);
  });
});

describe('resumeCommand of a Claude loop (spec D4)', () => {
  const claude = (config: Json = {}, over: Json = {}) => loopBody({ name: 'Resume', executor: { kind: 'claude', config: { model: 'opus', effort: 'medium', ...config } }, ...over });
  const configInDb = async (id: string) => (await pool.query('SELECT executor_config FROM loops WHERE id = $1', [id])).rows[0].executor_config as Json;

  it('a loop without one stores null; PUT stores its own command, refuses a bad one at its field, and null clears it', async () => {
    const loop = (await call('POST', '/api/loops', claude())).body;
    expect(loop.executor.config).toEqual({ model: 'opus', effort: 'medium', resumeCommand: null }); // source: spec D4

    const bad = await call('PUT', `/api/loops/${loop.id}`, claude({ resumeCommand: 'claude --resume' }, { version: 1 }));
    expect([bad.status, bad.body.error.code, issues(bad.body)]).toEqual([400, 'VALIDATION_FAILED', [['executor.config.resumeCommand', 'missingSessionId']]]);
    expect((await configInDb(loop.id)).resumeCommand).toBeNull();

    const own = 'claude --resume {sessionId} --verbose';
    const ok = await call('PUT', `/api/loops/${loop.id}`, claude({ resumeCommand: own }, { version: 1 }));
    expect([ok.status, ok.body.executor.config.resumeCommand]).toEqual([200, own]);
    expect((await configInDb(loop.id)).resumeCommand).toBe(own);
    expect((await call('GET', `/api/loops/${loop.id}`)).body.executor.config.resumeCommand).toBe(own);
    // A copy of the loop keeps the command.
    expect((await call('POST', `/api/loops/${loop.id}/duplicate`)).body.executor.config.resumeCommand).toBe(own);

    const cleared = await call('PUT', `/api/loops/${loop.id}`, claude({ resumeCommand: null }, { version: 2 }));
    expect([cleared.status, cleared.body.executor.config.resumeCommand]).toEqual([200, null]);
  });
});
