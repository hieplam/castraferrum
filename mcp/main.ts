// The MCP server of the console as a process (ADR 0008): `node scripts/mcp.mjs`.
//
//   node scripts/mcp.mjs                       stdio: an MCP client starts it in the folder of another repository. It reads protocol
//                                              lines on stdin and writes them on stdout; anything for a person goes to stderr.
//   node scripts/mcp.mjs --http [--port=7075]  HTTP: one process for every session, on 127.0.0.1. The address names the repository:
//                                              http://127.0.0.1:7075/mcp?repo=<absolute path>. The console starts the same listener
//                                              itself with --mcp-port.
//
// Environment (each one optional):
//   CASTRAFERRUM_URL   the address of the console (default http://127.0.0.1:<LOOPS_PORT or 7070>)
//   CASTRAFERRUM_REPO  stdio only: the repository to work for (default: the main worktree of the working folder)
//   LOOPS_MCP_PORT     HTTP only: the port, when --port is absent (default 7075)
//   LOOPS_USERNAME, LOOPS_PASSWORD  the sign-in of the console
// The LOOPS_ variables also come from the .env file of this checkout, as for the console. The environment wins.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { startMcpHttp } from './http';
import { serveLines } from './protocol';
import { repoRoot } from './repo-root';
import { serverFactory } from './serve';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const USAGE = 'Usage: node scripts/mcp.mjs [--http [--port=<0-65535>]]';

function fail(message: string): never {
  console.error(`${message}\n${USAGE}`);
  process.exit(2);
}

function settings(env: NodeJS.ProcessEnv, argv: string[]) {
  const file = join(ROOT, '.env');
  const stored: Record<string, string | undefined> = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
  const read = (name: string) => (env[name] ?? stored[name]) || undefined;
  let http = false;
  let portArg: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--http') http = true;
    else if (arg.startsWith('--port=')) portArg = arg.slice('--port='.length);
    else if (arg === '--port' && argv[i + 1] !== undefined) portArg = argv[++i];
    else fail(`unknown argument ${arg}`);
  }
  if (portArg !== undefined && !http) fail('--port needs --http');
  const port = Number(portArg ?? read('LOOPS_MCP_PORT') ?? 7075);
  if (!Number.isInteger(port) || port < 0 || port > 65535) fail('the port must be a whole number, 0 to 65535');
  const username = read('LOOPS_USERNAME');
  const password = read('LOOPS_PASSWORD');
  return {
    http,
    port,
    baseUrl: env.CASTRAFERRUM_URL || `http://127.0.0.1:${read('LOOPS_PORT') ?? '7070'}`,
    credentials: username && password ? { username, password } : undefined,
    repo: env.CASTRAFERRUM_REPO || undefined,
  };
}

const cfg = settings(process.env, process.argv.slice(2));
const serverFor = serverFactory({ baseUrl: cfg.baseUrl, ...(cfg.credentials ? { credentials: cfg.credentials } : {}) });

if (cfg.http) {
  const listener = await startMcpHttp({ port: cfg.port, serverFor }).catch((err: Error) => {
    console.error(`Cannot listen on 127.0.0.1:${cfg.port}: ${err.message}`);
    process.exit(1);
  });
  console.error(`castraferrum mcp: ${listener.url}?repo=<absolute path of a repository>, console ${cfg.baseUrl}`);
  const stop = () => void listener.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
} else {
  const folder = cfg.repo ?? process.cwd();
  console.error(`castraferrum mcp: console ${cfg.baseUrl}, repository ${await repoRoot(folder)}`);
  await serveLines(await serverFor(folder), process.stdin, process.stdout);
}
