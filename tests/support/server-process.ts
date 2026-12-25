// A REAL server process for e2e that must stop / start the server between tests (UC-17) or cut Postgres (DB down, D-UI4) - something
// the shared Playwright server cannot do (its `webServer` lives for the whole run, holding the test DB lock).
//
// - Its own DB `<test DB>_live_test` (one DB - one server, D19): created if missing, migrations applied when the server starts.
// - The server connects to Postgres THROUGH `TcpProxy` -> the test cuts / reconnects the DB without touching the shared container.
// - `cutDb()` / `restoreDb()`: the proxy keeps its port and resets each connection while the database is cut.
// - Clients reach the server THROUGH a second `TcpProxy` too: `port` and `baseUrl` are the proxy, which keeps its port between
//   `kill()` / `shutdown()` and `start()` (issue 556). A client gets a reset connection meanwhile, and no other process can listen
//   there. `serverPort` is the port of the server process itself: the one in its log, and the one that answers on the network.
// - `kill()` = kill the process (Windows: TerminateProcess - like a real server death); `shutdown()` = graceful stop over the IPC channel
//   `{ type: 'shutdown' }` (D18 - Windows cannot send SIGINT to a child process); `start()` again, behind the same port.
// - The port of the server: each start gives it port 0, and it reports the port that it got over IPC. Never pick a free port first
//   and start the server on it later: between the two, another process can take the number (issue 555).
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { databaseUrl, loadDotEnv } from '../../server/config';
import { TcpProxy } from './tcp-proxy';

loadDotEnv();
const ROOT = fileURLToPath(new URL('../..', import.meta.url));

export function liveDbUrl(): string {
  const url = new URL(databaseUrl(process.env, 'test'));
  url.pathname = `/${url.pathname.slice(1).replace(/_test$/, '')}_live_test`;
  return url.toString();
}

async function ensureDatabase(url: string): Promise<void> {
  const target = new URL(url);
  const name = target.pathname.slice(1);
  target.pathname = '/postgres';
  const client = new pg.Client({ connectionString: target.toString(), connectionTimeoutMillis: 3000 });
  await client.connect();
  try {
    const found = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (found.rowCount === 0) await client.query(`CREATE DATABASE "${name}"`);
  } finally {
    await client.end();
  }
}

export class ServerProcess {
  /** The port of `#front`: the same one over every restart (an open page points at it). */
  #port = 0;
  /** 0 while no server listens. */
  #serverPort = 0;
  /** Stands in front of the server and keeps the port taken while no server process runs. */
  readonly #front = new TcpProxy({ host: '127.0.0.1', port: 0 });
  readonly dbProxy: TcpProxy;
  readonly logs: string[] = [];
  #dbProxyPort = 0;
  #child: ChildProcess | null = null;
  #exited: Promise<void> = Promise.resolve();
  #exitCode: number | null = null;
  readonly #env: NodeJS.ProcessEnv;
  readonly #args: string[];

  private constructor(dbProxy: TcpProxy, env: NodeJS.ProcessEnv, args: string[]) {
    this.dbProxy = dbProxy;
    this.#env = env;
    this.#args = args;
  }

  /**
   * Create its own DB (if missing), set up the Postgres proxy, start the server (test mode - has `/api/__test/reset`). `env` adds variables to
   * the server process (e.g. `CLAUDE_CONFIG_DIR` - the sample transcript folder of the transcript screen screenshots).
   * `args` are extra command-line arguments of `server/main.ts` (e.g. `--remote`); `baseUrl` stays on 127.0.0.1, which every listen host answers.
   */
  static async launch(opts: { env?: NodeJS.ProcessEnv; args?: string[] } = {}): Promise<ServerProcess> {
    const url = liveDbUrl();
    await ensureDatabase(url);
    const target = new URL(url);
    const proxy = new TcpProxy({ host: target.hostname, port: Number(target.port || 5432) });
    const sp = new ServerProcess(proxy, opts.env ?? {}, opts.args ?? []);
    sp.#dbProxyPort = await proxy.start();
    try {
      sp.#front.cut();
      sp.#port = await sp.#front.start();
      await sp.start();
      await sp.api('POST', '/api/__test/reset'); // a clean DB for each test; start() after kill() does NOT wipe (UC-17 needs the old data)
    } catch (e) {
      // A failed launch must not leave the proxy (a live handle) or the child behind: the caller would never exit (issue 443).
      await sp.stop().catch(() => undefined);
      throw e;
    }
    return sp;
  }

  get port(): number {
    return this.#port;
  }

  /** The port that the server process itself listens on. It differs after each start. */
  get serverPort(): number {
    return this.#serverPort;
  }

  get baseUrl(): string {
    return `http://127.0.0.1:${this.#port}`;
  }

  get running(): boolean {
    return this.#child !== null;
  }

  /** PID of the running server process (`null` once it is off). */
  get pid(): number | null {
    return this.#child?.pid ?? null;
  }

  /** Exit code of the latest stop (`null` = killed, did not exit by itself). */
  get exitCode(): number | null {
    return this.#exitCode;
  }

  async start(): Promise<void> {
    if (this.#child) return;
    // A test-only delay, to make a slow start (a loaded machine) happen on demand: a setup that must stay inside its limit is proven with it.
    const delay = Number(process.env.LOOPS_TEST_START_DELAY_MS ?? 0);
    if (delay > 0) await new Promise((r) => setTimeout(r, delay));
    const db = new URL(liveDbUrl());
    db.hostname = '127.0.0.1';
    db.port = String(this.#dbProxyPort);
    // LOOPS_PUBLIC_URL is empty unless the test sets it: the server loads the developer's .env, which can hold one (task N3).
    // LOOPS_CLOUDFLARE and LOOPS_CLOUDFLARED too (task R6a): a token in that .env would start the real tunnel from a test.
    const env: NodeJS.ProcessEnv = { ...process.env, LOOPS_PUBLIC_URL: '', LOOPS_CLOUDFLARE: '', LOOPS_CLOUDFLARED: '', ...this.#env, LOOPS_PORT: '0', LOOPS_TEST_MODE: '1', DATABASE_URL: db.toString() };
    const child = spawn(process.execPath, ['server/main.ts', ...this.#args], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    let exited = false;
    child.stdout?.on('data', (b) => this.logs.push(String(b)));
    child.stderr?.on('data', (b) => this.logs.push(String(b)));
    child.on('message', (msg: { type?: unknown; port?: unknown }) => {
      if (msg.type !== 'listening' || typeof msg.port !== 'number' || exited) return;
      this.#serverPort = msg.port;
      this.#front.pointTo(msg.port);
      this.#front.restore();
    });
    this.#exited = new Promise((resolve) =>
      child.once('exit', (code) => {
        exited = true;
        this.#serverPort = 0;
        this.#front.cut();
        this.#exitCode = code;
        resolve();
      }),
    );
    this.#child = child;
    const deadline = Date.now() + 30_000;
    for (;;) {
      if (exited) throw new Error(`the server exited during startup:\n${this.logs.join('')}`);
      try {
        if (this.#serverPort !== 0 && (await fetch(`${this.baseUrl}/api/health`)).status === 200) break;
      } catch {
        // not listening yet
      }
      if (Date.now() > deadline) throw new Error(`the server did not come up within 30 seconds:\n${this.logs.join('')}`);
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  /** Sets (or, with `undefined`, removes) a variable of the server process; it acts at the next start. */
  setEnv(name: string, value: string | undefined): void {
    if (value === undefined) delete this.#env[name];
    else this.#env[name] = value;
  }

  /** Kill the process (like a server death), wait until it is fully gone. */
  async kill(): Promise<void> {
    const child = this.#child;
    if (!child) return;
    this.#child = null;
    child.kill();
    await this.#exited;
  }

  /** Graceful stop: send `{ type: 'shutdown' }` over IPC (like Ctrl+C), wait for the process to exit by itself (<= 15 seconds, killed after that). */
  async shutdown(): Promise<void> {
    const child = this.#child;
    if (!child) return;
    this.#child = null;
    child.send({ type: 'shutdown' });
    const timer = setTimeout(() => child.kill(), 15_000);
    await this.#exited;
    clearTimeout(timer);
  }

  async stop(): Promise<void> {
    await this.kill();
    await this.dbProxy.stop();
    await this.#front.stop();
  }

  /** Cut Postgres (every open and every new connection is RST) / let connections through again. The proxy keeps its port. */
  async cutDb(): Promise<void> {
    this.dbProxy.cut();
  }
  async restoreDb(): Promise<void> {
    this.dbProxy.restore();
  }

  async api<T = unknown>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<{ status: number; body: T }> {
    const res = await fetch(this.baseUrl + path, {
      method,
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
  }
}
