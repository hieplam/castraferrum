// POST /api/runs/:id/terminal (open-in-terminal spec D9, D10, D11; goals G1, G3 and G5 on the server), on the real server and the test Postgres.
// No terminal opens and no Claude runs: the launcher is tests/support/fake-terminal.mjs, and the runs come from the fake Claude
// (a repo folder named lc-fake-claude-*), which gives a real session id.
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { appsOf, terminalPlatform } from '../../shared/domain/terminal-apps';
import { loopBody, resetApi, startApi, type ApiServer } from '../support/api-kit';
import { ServerProcess } from '../support/server-process';

const FAKE_TERMINAL = 'tests/support/fake-terminal.mjs';
const MISSING = '00000000-0000-4000-8000-000000000000';
const SETTINGS = { app: 'custom', command: 'claude --resume {sessionId}', launcher: 'kitty --directory {cwd} {command}' };

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Call = (method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown) => Promise<{ status: number; body: Json }>;

let server: ApiServer;
let dir: string;
let repo: string;
/** The machine has every app of its platform, except the ones in here. */
let gone: (path: string) => boolean = () => false;
beforeAll(async () => {
  server = await startApi({ terminalLauncher: FAKE_TERMINAL, terminalExists: (path) => !gone(path) }, { ticker: false });
});
afterAll(async () => {
  await server?.shutdown();
});
beforeEach(async () => {
  gone = () => false;
  dir = mkdtempSync(join(tmpdir(), 'lc-terminal-'));
  repo = realpathSync.native(mkdtempSync(join(tmpdir(), 'lc-fake-claude-'))); // the console stores the real path
  vi.stubEnv('FAKE_TERMINAL_LOG', join(dir, 'log.jsonl'));
  await resetApi(server);
});
afterEach(() => {
  vi.unstubAllEnvs();
  for (const d of [dir, repo]) rmSync(d, { recursive: true, force: true });
});

const call: Call = async (method, url, payload) => {
  const res = await server.app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as Json }) });
  return { status: res.statusCode, body: (res.body ? res.json() : null) as Json };
};
/** What the fake terminal got, one entry for each window that would have opened. */
const windows = (): Json[] => {
  try {
    return readFileSync(join(dir, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Json);
  } catch {
    return [];
  }
};
const press = async (runId: string) => {
  const res = await call('POST', `/api/runs/${runId}/terminal`);
  return { ...res, code: res.body.error?.code as string | undefined, details: res.body.error?.details as unknown };
};

/** Starts a loop in `repo` and gives its first run; with `ended`, the run has finished. */
async function startRun(on: Call, opts: { executor?: Json; prompt?: string; ended?: boolean } = {}): Promise<Json> {
  const repoId = (await on('POST', '/api/repos', { path: repo, name: basename(repo) })).body.id as string;
  const executor = opts.executor ?? { kind: 'claude', config: { model: 'haiku', effort: 'low' } };
  const loop = await on('POST', '/api/loops', loopBody({ repoId, prompt: opts.prompt ?? 'go', executor }));
  expect(loop.status).toBe(201);
  expect((await on('POST', `/api/loops/${loop.body.id}/start`)).status).toBe(200);
  return vi.waitFor(async () => {
    // Not `activeRun` of the start: a fast run has ended before that answer is made.
    const run = (await on('GET', `/api/loops/${loop.body.id}/runs`)).body.items[0] as Json;
    if (opts.ended === false) expect(run.sessionId).toEqual(expect.any(String));
    else expect(run.status).toBe('succeeded');
    return run;
  }, { timeout: 10_000 });
}

describe('POST /api/runs/:id/terminal', () => {
  it('an ended run opens the default app in the repo folder with claude --resume <session id>', async () => {
    const run = await startRun(call);
    const first = appsOf(terminalPlatform(process.platform))[0]!;
    const command = `claude --resume ${run.sessionId}`; // source: spec D3
    expect(await press(run.id)).toMatchObject({ status: 200, body: { app: first.id, label: first.label, host: hostname(), command } });
    expect(windows()).toEqual([{ app: first.id, argv: expect.any(Array), cwd: repo }]);
    // The first app of Windows is Windows Terminal, whose PowerShell gets the command in Base64 of UTF-16LE (spec D6).
    const argv = windows()[0]!.argv as string[];
    const ran = argv.includes('-EncodedCommand') ? Buffer.from(argv.at(-1)!, 'base64').toString('utf16le') : argv.join(' ');
    expect(ran).toContain(command);
  });

  it('the saved app and launcher are used', async () => {
    const run = await startRun(call);
    expect((await call('PUT', '/api/settings/terminal', SETTINGS)).status).toBe(200);
    expect((await press(run.id)).body).toMatchObject({ app: 'custom', label: 'Custom' });
    expect(windows()).toEqual([{ app: 'custom', argv: ['kitty', '--directory', repo, `claude --resume ${run.sessionId}`], cwd: repo }]);
  });

  it('a loop with its own resumeCommand opens with that command (spec D4)', async () => {
    await call('PUT', '/api/settings/terminal', SETTINGS);
    const run = await startRun(call, { executor: { kind: 'claude', config: { model: 'haiku', effort: 'low', resumeCommand: 'claude --resume {sessionId} --verbose' } } });
    expect((await press(run.id)).body.command).toBe(`claude --resume ${run.sessionId} --verbose`);
    expect(windows()[0]!.argv.at(-1)).toBe(`claude --resume ${run.sessionId} --verbose`);
  });

  // source of each status and code: spec D10
  it('409 RUN_NOT_ENDED while the run still runs', async () => {
    const run = await startRun(call, { prompt: '[soak:600]', ended: false });
    expect(await press(run.id)).toMatchObject({ status: 409, code: 'RUN_NOT_ENDED' });
    expect(windows()).toEqual([]);
  });

  it('409 RUN_HAS_NO_SESSION for a run with no session', async () => {
    const run = await startRun(call, { executor: { kind: 'command', config: { argv: [process.execPath, '-e', '0'] } }, prompt: '' });
    expect(run.sessionId).toBeNull();
    expect(await press(run.id)).toMatchObject({ status: 409, code: 'RUN_HAS_NO_SESSION' });
    expect(windows()).toEqual([]);
  });

  it('409 REPO_DIR_MISSING when the repo folder is deleted', async () => {
    const run = await startRun(call);
    rmSync(repo, { recursive: true });
    expect(await press(run.id)).toMatchObject({ status: 409, code: 'REPO_DIR_MISSING', details: { host: hostname() } });
    expect(windows()).toEqual([]);
  });

  it('409 TERMINAL_NOT_AVAILABLE when the chosen app is gone from the machine; the settings say found: false', async () => {
    const run = await startRun(call);
    const app = appsOf(terminalPlatform(process.platform))[1]!; // PowerShell 7, iTerm2 or Konsole
    expect((await call('PUT', '/api/settings/terminal', { ...SETTINGS, app: app.id })).status).toBe(200);
    gone = (path) => /pwsh|iTerm|konsole/.test(basename(path.replaceAll('\\', '/')));
    const refused = await press(run.id);
    expect(refused).toMatchObject({ status: 409, code: 'TERMINAL_NOT_AVAILABLE' });
    expect(refused.details).toEqual({ app: app.label, host: hostname() });
    expect((await call('GET', '/api/settings/terminal')).body.apps).toContainEqual({ ...app, found: false });
    expect(windows()).toEqual([]);
  });

  it('502 TERMINAL_FAILED with the reason when the terminal does not start', async () => {
    const run = await startRun(call);
    await call('PUT', '/api/settings/terminal', SETTINGS);
    vi.stubEnv('FAKE_TERMINAL_FAIL', 'automationDenied');
    expect(await press(run.id)).toMatchObject({ status: 502, code: 'TERMINAL_FAILED', details: { reason: 'automationDenied', app: 'Custom', host: hostname() } });
  });

  it('404 RUN_NOT_FOUND for an unknown run', async () => {
    for (const id of [MISSING, 'xyz']) expect(await press(id)).toMatchObject({ status: 404, code: 'RUN_NOT_FOUND' });
  });
});

describe('a machine with no known app', () => {
  it('409 TERMINAL_NOT_AVAILABLE with reason noLauncher for Custom with no launcher (issue 569)', async () => {
    // Windows always has Command Prompt (spec D6), so this machine is a Linux on every system that runs the test.
    await server.shutdown();
    server = await startApi({ terminalLauncher: FAKE_TERMINAL, terminalPlatform: 'linux', terminalExists: () => false }, { ticker: false });
    await resetApi(server);
    const run = await startRun(call);
    expect((await call('GET', '/api/settings/terminal')).body).toMatchObject({ platform: 'linux', app: 'custom', launcher: '' }); // no app found: Custom, with an empty launcher
    expect(await press(run.id)).toMatchObject({ status: 409, code: 'TERMINAL_NOT_AVAILABLE', details: { reason: 'noLauncher', app: 'Custom', host: hostname() } });
    expect(windows()).toEqual([]);
  });
});

describe('a server without a fake launcher', () => {
  it('opens nothing in test mode: a test that forgets LOOPS_TERMINAL_LAUNCHER cannot open a window', async () => {
    await server.shutdown();
    server = await startApi({ terminalExists: () => true }, { ticker: false });
    const run = await startRun(call);
    const message = expect.stringContaining('test mode opens no terminal: set LOOPS_TERMINAL_LAUNCHER');
    expect(await press(run.id)).toMatchObject({ status: 502, code: 'TERMINAL_FAILED', body: { error: { message } } });
  });
});

describe('the real server process with LOOPS_TERMINAL_LAUNCHER', () => {
  it('main.ts hands the variable on: an ended run reaches the fake terminal', async () => {
    const sp = await ServerProcess.launch({ env: { LOOPS_TERMINAL_LAUNCHER: FAKE_TERMINAL, FAKE_TERMINAL_LOG: join(dir, 'log.jsonl') } });
    try {
      const on: Call = (method, url, body) => sp.api<Json>(method, url, body);
      const run = await startRun(on);
      expect((await on('PUT', '/api/settings/terminal', SETTINGS)).status).toBe(200);
      expect((await on('POST', `/api/runs/${run.id}/terminal`)).status).toBe(200);
      expect(windows()).toEqual([{ app: 'custom', argv: ['kitty', '--directory', repo, `claude --resume ${run.sessionId}`], cwd: repo }]);
    } finally {
      await sp.stop();
    }
  });
});
