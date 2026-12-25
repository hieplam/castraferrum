import { existsSync } from 'node:fs';
import { homedir, type networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

type Env = Record<string, string | undefined>;

export type Config = {
  port: number;
  /** Interface to listen on (`--host`, `--remote`, `LOOPS_HOST`). Default `127.0.0.1`. */
  host: string;
  /**
   * Sign-in credentials (`--username` and `--password`, `LOOPS_USERNAME` and `LOOPS_PASSWORD`). Unset = no sign-in, the console
   * behaves as before. Kept in memory only; never printed.
   */
  auth?: { username: string; password: string };
  /** `--help` was given: the server prints `USAGE` and exits 0 before it opens the database. */
  help: boolean;
  databaseUrl: string;
  /** LOOPS_TEST_MODE=1: only runs with a DB named *_test (the test routes wipe data). */
  testMode: boolean;
  /**
   * Registers the Mock executor (project owner 19/10/2026: "remove mock entirely" — the real console has only Claude). On in test mode,
   * or with `LOOPS_MOCK_EXECUTOR=1` (api-smoke runs the normal build) — both only with a DB named *_test.
   */
  mockExecutor: boolean;
  /** The `gh` program of the Git host. `LOOPS_GH_BIN` replaces it (tests point it at the fake gh), only with a DB named *_test. */
  ghBin: string;
  /** `LOOPS_TERMINAL_LAUNCHER`: a script that runs in place of the terminal app (open-in-terminal spec D11), only with a DB named *_test. */
  terminalLauncher?: string;
  /** The `epic.mjs` of the epic-loop skill: the loop of a started goal card runs it, and its command `goals` is the goal check. `LOOPS_EPIC_SCRIPT` replaces it. */
  epicScript: string;
  /** The UI build (vite build) that Fastify serves. */
  webRoot: string;
  /**
   * Test mode: `LOOPS_TRANSCRIPT_PAGE=<n>` forces transcript pages down to n entries (e2e scroll-up auto-load on a small fixture).
   * A normal run ignores this variable (default page 50 entries / 4 MB).
   */
  transcriptPage?: { minEntries: number; maxBytes: number };
  /** `LOOPS_NOTIFY_WEBHOOK`: a URL that gets one JSON post for each new notice. Unset (the default) = nothing is pushed. */
  notifyWebhook?: string;
  /** `--public-url`, `LOOPS_PUBLIC_URL`: the https address that people open (a reverse proxy in front). Startup prints it. */
  publicUrl?: string;
  /**
   * `--cloudflare=<token>` (`npm_config_cloudflare`, `LOOPS_CLOUDFLARE`): the console starts the tunnel connector with this token
   * (remote-access spec D7). `command` comes from `--cloudflared` (default `cloudflared` on PATH; a `.mjs` path runs with this
   * Node binary). Needs `auth` (D8). Kept in memory only; never printed.
   */
  tunnel?: { token: string; command: string[] };
  /**
   * `--mcp-port`, `LOOPS_MCP_PORT`: the console also serves its MCP tools over HTTP on `127.0.0.1:<port>` (ADR 0008). Unset (the
   * default) = no such listener. 0 = the system picks the port, only with a DB named *_test.
   */
  mcpPort?: number;
};

/** Where the epic-loop skill keeps its script. */
export const defaultEpicScript = (): string => join(homedir(), '.claude', 'skills', 'epic-loop', 'scripts', 'epic.mjs');

/** Loads .env if present; environment variables that are already set are left untouched. */
export function loadDotEnv(): void {
  const file = join(ROOT, '.env');
  if (existsSync(file)) process.loadEnvFile(file);
}

export function readPort(env: Env, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${name}=${raw} is not a valid port (1–65535)`);
  }
  return port;
}

/** Postgres URL of compose.yml: `main` = the loops DB, `test` = the loops_test DB. */
export function databaseUrl(env: Env, which: 'main' | 'test'): string {
  const fromEnv = which === 'main' ? env.DATABASE_URL : env.LOOPS_TEST_DATABASE_URL;
  if (fromEnv) return fromEnv;
  const pgPort = readPort(env, 'LOOPS_PG_PORT', 55432);
  return `postgres://loops:loops@127.0.0.1:${pgPort}/${which === 'main' ? 'loops' : 'loops_test'}`;
}

/** Hides the password when printing a URL to the log. */
export function redactUrl(url: string): string {
  return url.replace(/\/\/([^:/@]+):[^@]*@/, '//$1:***@');
}

export const USAGE = `Usage: npm start -- [flags]

Flags (a value is written --name=value or --name value):
  --host=<address>   LOOPS_HOST=<address>   interface to listen on (default 127.0.0.1; 0.0.0.0 = every IPv4 interface)
  --remote           LOOPS_REMOTE=1         same as --host=0.0.0.0 (phones on the same Wi-Fi)
  --port=<1-65535>   LOOPS_PORT=<port>      API and UI port (default 7070)
  --username=<name>  LOOPS_USERNAME=<name>  turns sign-in on (needs --password)
  --password=<text>  LOOPS_PASSWORD=<text>  at least 8 characters (needs --username)
  --public-url=<url> LOOPS_PUBLIC_URL=<url> the https address people open behind a reverse proxy; startup prints it
  --mcp-port=<port>  LOOPS_MCP_PORT=<port>  also serves the MCP tools over HTTP on 127.0.0.1:<port>, for this machine only (off by default)
  --cloudflare=<token>  LOOPS_CLOUDFLARE=<token>  starts a named Cloudflare tunnel with this token (needs --username and --password)
  --cloudflared=<path>  LOOPS_CLOUDFLARED=<path>  the cloudflared program (default cloudflared on PATH)
  --help             -                      print this text and exit 0

Order of precedence: argument, then npm_config_<name> (npm start --host=...), then LOOPS_<NAME> (environment or .env), then the default.
--remote beats npm_config_host and LOOPS_HOST. --remote and --host as arguments together are an error.
A command line is visible to other processes and to shell history: put LOOPS_PASSWORD and LOOPS_CLOUDFLARE in .env instead of using
--password and --cloudflare.`;

/** A bad command line. main.ts prints the message and the usage, then exits 2. */
export class UsageError extends Error {
  readonly usage = USAGE;
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

export type ParsedArgs = {
  host?: string;
  port?: string;
  username?: string;
  password?: string;
  publicUrl?: string;
  mcpPort?: string;
  cloudflare?: string;
  cloudflared?: string;
  remote: boolean;
  help: boolean;
};

type ValueFlag = 'host' | 'port' | 'username' | 'password' | 'public-url' | 'mcp-port' | 'cloudflare' | 'cloudflared';
const VALUE_FLAGS = new Set<string>(['host', 'port', 'username', 'password', 'public-url', 'mcp-port', 'cloudflare', 'cloudflared']);
const SWITCH_FLAGS = new Set(['remote', 'help']);

/** Parses --name=value, --name value and the switches --remote and --help. Throws UsageError for anything else. */
export function parseArgs(argv: readonly string[]): ParsedArgs {
  const out: ParsedArgs = { remote: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!arg.startsWith('--')) {
      // Never echo the word: it can be a secret, for example the token of `npm start --cloudflare <token>` (goal G9).
      throw new UsageError(
        `unexpected argument (${arg.length} characters): write a value as --name=value; for the tunnel token use --cloudflare=<token> or LOOPS_CLOUDFLARE in .env`,
      );
    }
    const eq = arg.indexOf('=');
    const name = arg.slice(2, eq === -1 ? undefined : eq);
    const inline = eq === -1 ? undefined : arg.slice(eq + 1);
    if (SWITCH_FLAGS.has(name)) {
      if (inline !== undefined) throw new UsageError(`--${name} takes no value`);
      out[name as 'remote' | 'help'] = true;
    } else if (VALUE_FLAGS.has(name)) {
      let value = inline;
      if (value === undefined) {
        const next = argv[i + 1];
        if (next === undefined || next.startsWith('--')) throw new UsageError(`--${name} needs a value`);
        value = next;
        i++;
      }
      if (value === '') throw new UsageError(`--${name} needs a value`);
      if (name === 'public-url') out.publicUrl = value;
      else if (name === 'mcp-port') out.mcpPort = value;
      else out[name as Exclude<ValueFlag, 'public-url' | 'mcp-port'>] = value;
    } else {
      throw new UsageError(`unknown flag --${name}`);
    }
  }
  if (out.remote && out.host !== undefined) throw new UsageError('--remote and --host cannot be used together');
  return out;
}

/**
 * Value of a flag from npm: `npm start --host=x` arrives as npm_config_host=x. A bare --host arrives as "true"
 * (measured with npm 11.17.0), which is not a value.
 */
function npmValue(env: Env, name: string): string | undefined {
  const raw = env[`npm_config_${name}`];
  if (raw === undefined || raw === '') return undefined;
  if (raw === 'true') throw new UsageError(`--${name} needs a value: write --${name}=<value>`);
  return raw;
}

export function loadConfig(env: Env = process.env, argv: readonly string[] = []): Config {
  const args = parseArgs(argv);
  // npm hands `npm start --remote` over as npm_config_remote=true; --no-remote and --remote=false arrive as an empty string.
  const remote = args.remote || env.npm_config_remote === 'true' || env.LOOPS_REMOTE === '1';
  const host = args.host ?? (remote ? '0.0.0.0' : (npmValue(env, 'host') ?? (env.LOOPS_HOST || '127.0.0.1')));
  const npmPort = args.port === undefined ? npmValue(env, 'port') : undefined;
  // LOOPS_PORT=0: the system picks the port as the server binds it, and the server reports it (tests only, checked below).
  const systemPort = args.port === undefined && npmPort === undefined && env.LOOPS_PORT === '0';
  const port = systemPort
    ? 0
    : args.port !== undefined
      ? readPort({ '--port': args.port }, '--port', 7070)
      : npmPort !== undefined
        ? readPort({ npm_config_port: npmPort }, 'npm_config_port', 7070)
        : readPort(env, 'LOOPS_PORT', 7070);
  const auth = credentials(env, args);
  const publicUrl = readPublicUrl(env, args);
  const tunnel = readTunnel(env, args);
  if (tunnel && !auth) throw new UsageError('a tunnel needs --username and --password');
  const testMode = env.LOOPS_TEST_MODE === '1';
  const url = env.DATABASE_URL ?? databaseUrl(env, testMode ? 'test' : 'main');
  const dbName = new URL(url).pathname.slice(1);
  if (testMode && !dbName.endsWith('_test')) {
    throw new Error(`LOOPS_TEST_MODE=1 may only run against a DB named *_test, but it points at "${dbName}"`);
  }
  const mockFlag = env.LOOPS_MOCK_EXECUTOR === '1';
  if (mockFlag && !dbName.endsWith('_test')) {
    throw new Error(`LOOPS_MOCK_EXECUTOR=1 may only run against a DB named *_test, but it points at "${dbName}"`);
  }
  if (systemPort && !dbName.endsWith('_test')) {
    throw new Error(`LOOPS_PORT=0 may only run against a DB named *_test, but it points at "${dbName}"`);
  }
  const ghBin = env.LOOPS_GH_BIN;
  if (ghBin && !dbName.endsWith('_test')) {
    throw new Error(`LOOPS_GH_BIN may only run against a DB named *_test, but it points at "${dbName}"`);
  }
  const mcpPort = readMcpPort(env, args);
  if (mcpPort === 0 && !dbName.endsWith('_test')) {
    throw new Error(`An MCP port of 0 may only run against a DB named *_test, but it points at "${dbName}"`);
  }
  const terminalLauncher = env.LOOPS_TERMINAL_LAUNCHER;
  if (terminalLauncher && !dbName.endsWith('_test')) {
    throw new Error(`LOOPS_TERMINAL_LAUNCHER may only run against a DB named *_test, but it points at "${dbName}"`);
  }
  return {
    port,
    host,
    ...(auth ? { auth } : {}),
    ...(publicUrl ? { publicUrl } : {}),
    ...(tunnel ? { tunnel } : {}),
    ...(mcpPort !== undefined ? { mcpPort } : {}),
    help: args.help,
    databaseUrl: url,
    testMode,
    mockExecutor: testMode || mockFlag,
    ghBin: ghBin || 'gh',
    ...(terminalLauncher ? { terminalLauncher } : {}),
    epicScript: env.LOOPS_EPIC_SCRIPT || defaultEpicScript(),
    webRoot: join(ROOT, 'dist', 'web'),
    ...(env.LOOPS_NOTIFY_WEBHOOK ? { notifyWebhook: webhookUrl(env.LOOPS_NOTIFY_WEBHOOK) } : {}),
    ...(testMode && env.LOOPS_TRANSCRIPT_PAGE ? { transcriptPage: transcriptPage(env.LOOPS_TRANSCRIPT_PAGE) } : {}),
  };
}

/** Spec D1: both or neither; one alone, or a password under 8 characters, is a usage error (exit 2). The message never echoes a value. */
function credentials(env: Env, args: ParsedArgs): { username: string; password: string } | undefined {
  const username = args.username ?? npmValue(env, 'username') ?? (env.LOOPS_USERNAME || undefined);
  const password = args.password ?? npmValue(env, 'password') ?? (env.LOOPS_PASSWORD || undefined);
  if (username === undefined && password === undefined) return undefined;
  if (password === undefined) throw new UsageError('--password is missing');
  if (username === undefined) throw new UsageError('--username is missing');
  if (password.length < 8) throw new UsageError('the password needs at least 8 characters');
  return { username, password };
}

/** Spec D9: an absolute `https://` URL, or a usage error (exit 2). */
function readPublicUrl(env: Env, args: ParsedArgs): string | undefined {
  const raw = args.publicUrl ?? npmValue(env, 'public_url') ?? (env.LOOPS_PUBLIC_URL || undefined);
  if (raw === undefined) return undefined;
  let ok = false;
  try {
    ok = raw.startsWith('https://') && new URL(raw).hostname !== '';
  } catch {
    ok = false;
  }
  if (!ok) throw new UsageError('--public-url must start with https://');
  return raw;
}

/** ADR 0008: the port of the MCP listener, or undefined when it is off. 0 is a port here (the system picks one). */
function readMcpPort(env: Env, args: ParsedArgs): number | undefined {
  const raw = args.mcpPort ?? npmValue(env, 'mcp_port') ?? (env.LOOPS_MCP_PORT || undefined);
  if (raw === undefined) return undefined;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new UsageError('--mcp-port must be a port (1-65535)');
  return port;
}

/** Spec D7: the token and the command of the tunnel connector, or undefined without `--cloudflare`. */
function readTunnel(env: Env, args: ParsedArgs): { token: string; command: string[] } | undefined {
  const token = args.cloudflare ?? npmValue(env, 'cloudflare') ?? (env.LOOPS_CLOUDFLARE || undefined);
  if (token === undefined) return undefined;
  const bin = args.cloudflared ?? npmValue(env, 'cloudflared') ?? (env.LOOPS_CLOUDFLARED || 'cloudflared');
  return { token, command: /\.mjs$/i.test(bin) ? [process.execPath, bin] : [bin] };
}

function webhookUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('LOOPS_NOTIFY_WEBHOOK is not a valid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('LOOPS_NOTIFY_WEBHOOK must start with http:// or https://');
  return raw;
}

function transcriptPage(raw: string): { minEntries: number; maxBytes: number } {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) throw new Error(`LOOPS_TRANSCRIPT_PAGE=${raw} must be an integer ≥ 1`);
  return { minEntries: n, maxBytes: 4 * 1024 * 1024 };
}

/** The line that the server prints when it listens beyond loopback without a sign-in (spec D4). */
export const NETWORK_WARNING = 'Warning: anyone on this network can open the console and run agents on this machine.';

/** Spec D12: the line that follows the phase 1 warning when the console listens beyond loopback without credentials. */
export const SIGN_IN_HINT = 'Set --username and --password to require sign-in.';

/**
 * The sign-in lines of the startup log (spec D12). With credentials: `Sign-in: on (user <name>)`, and never the password.
 * Without them beyond loopback: the phase 1 warning plus the hint. Without them on loopback: nothing, as before.
 */
export function signInLines(host: string, auth: Config['auth']): string[] {
  if (auth) return [`Sign-in: on (user ${auth.username})`];
  return isLoopbackHost(host) ? [] : [NETWORK_WARNING, SIGN_IN_HINT];
}

/** True for the addresses that only this machine can reach: `127.x.x.x`, `::1` and `localhost`. */
export function isLoopbackHost(host: string): boolean {
  return host === 'localhost' || host === '::1' || /^127\./.test(host);
}

/** An address that Windows gives to an adapter with no network (`169.254.0.0/16`): no other device can reach it. */
function isLinkLocal(address: string): boolean {
  return /^169\.254\./.test(address);
}

/** True for a virtual adapter (WSL, Hyper-V) whose network exists only inside this machine. */
function isVirtualInterface(name: string): boolean {
  return /vEthernet|WSL|Hyper-V/i.test(name);
}

interface NetworkAddress {
  url: string;
  virtual: boolean;
}

/** The addresses behind `networkUrls`, real adapters first, then virtual ones, each with its virtual flag. */
function networkAddresses(host: string, port: number, interfaces: ReturnType<typeof networkInterfaces>): NetworkAddress[] {
  if (isLoopbackHost(host)) return [];
  if (host !== '0.0.0.0' && host !== '::') return [{ url: `http://${host.includes(':') ? `[${host}]` : host}:${port}`, virtual: false }];
  const found: NetworkAddress[] = [];
  for (const [name, list] of Object.entries(interfaces)) {
    for (const nic of list ?? []) {
      if (nic.family !== 'IPv4' || nic.internal || isLinkLocal(nic.address)) continue;
      found.push({ url: `http://${nic.address}:${port}`, virtual: isVirtualInterface(name) });
    }
  }
  return [...found.filter((a) => !a.virtual), ...found.filter((a) => a.virtual)];
}

/**
 * The URLs, besides `127.0.0.1`, that the console answers on (spec D3). `0.0.0.0` (and `::`) gives one URL per non-internal IPv4
 * address of `interfaces` (`os.networkInterfaces()`), without link-local `169.254.x.x` addresses, and with virtual adapters
 * (`vEthernet`, `WSL`, `Hyper-V`) after the real ones. A specific address gives that address. A loopback address gives none.
 */
export function networkUrls(host: string, port: number, interfaces: ReturnType<typeof networkInterfaces>): string[] {
  return networkAddresses(host, port, interfaces).map((a) => a.url);
}

/** The `On your network:` startup lines, one per `networkUrls` entry; a virtual adapter's line ends with `(virtual, this PC only)`. */
export function networkLines(host: string, port: number, interfaces: ReturnType<typeof networkInterfaces>): string[] {
  return networkAddresses(host, port, interfaces).map((a) => `On your network: ${a.url}${a.virtual ? ' (virtual, this PC only)' : ''}`);
}
