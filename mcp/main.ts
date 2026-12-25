// The MCP server of the console as a process (ADR 0008): `node scripts/mcp.mjs`, started by an MCP client in the folder of another
// repository. It reads protocol lines on stdin and writes them on stdout; anything for a person goes to stderr.
//
// Environment (each one optional):
//   CASTRAFERRUM_URL   the address of the console (default http://127.0.0.1:<LOOPS_PORT or 7070>)
//   CASTRAFERRUM_REPO  the repository to work for (default: the main worktree of the working folder)
//   LOOPS_USERNAME, LOOPS_PASSWORD  the sign-in of the console
// LOOPS_PORT, LOOPS_USERNAME and LOOPS_PASSWORD also come from the .env file of this checkout, as for the console. The environment wins.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import pkg from '../package.json' with { type: 'json' };
import { ConsoleClient } from './console-client';
import { McpServer, serveLines } from './protocol';
import { repoRoot } from './repo-root';
import { buildTools, instructions } from './tools';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function settings(env: NodeJS.ProcessEnv) {
  const file = join(ROOT, '.env');
  const stored: Record<string, string | undefined> = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
  const read = (name: string) => (env[name] ?? stored[name]) || undefined;
  const username = read('LOOPS_USERNAME');
  const password = read('LOOPS_PASSWORD');
  return {
    baseUrl: env.CASTRAFERRUM_URL || `http://127.0.0.1:${read('LOOPS_PORT') ?? '7070'}`,
    credentials: username && password ? { username, password } : undefined,
    repo: env.CASTRAFERRUM_REPO || undefined,
  };
}

const { baseUrl, credentials, repo } = settings(process.env);
const repoPath = await repoRoot(repo ?? process.cwd());
const client = new ConsoleClient({ baseUrl, ...(credentials ? { credentials } : {}) });
const server = new McpServer({ name: 'castraferrum', version: pkg.version, instructions: instructions(repoPath), tools: buildTools({ client, repoPath }) });
console.error(`castraferrum mcp: console ${baseUrl}, repository ${repoPath}`);
await serveLines(server, process.stdin, process.stdout);
