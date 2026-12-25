// bun run bench:toolchain [--before <checkout>] [--runs n] [--only id,id] [--record] | --check
// The speed ratchet of the toolchain: how long the command lines of this repository take, from the command to its result.
//
//   --before <checkout>  measures another checkout too (for the move to Bun: one of the last commit with npm). The two sides take
//                        turns, run by run, so the load of the machine meets both.
//   --record             writes the medians to scripts/toolchain-speed.json
//   --check              measures only the rows that have a limit in scripts/ratchets.json (`speed`), on this checkout, and exits 1 when
//                        a median is above its limit
//
// A checkout with a package-lock.json runs with npm and Node, any other one with Bun. Each number is the median of the runs.
// The limits hold on the machine of toolchain-speed.json. A slower or a busy machine proves nothing, so `verify` and CI do not run
// this; `bun run ratchets --base main` does refuse a limit that went up. The installs run in a temporary folder with no lifecycle
// script. The server row needs Postgres and uses the test database (LOOPS_TEST_DATABASE_URL).
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { databaseUrl, loadDotEnv } from '../server/config.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RECORD = join(ROOT, 'scripts', 'toolchain-speed.json');

const isNpm = (dir) => existsSync(join(dir, 'package-lock.json'));

/** Runs a command to its end and gives its time. A command that fails gives no number. */
function timed(dir, [program, ...args], env = {}) {
  const started = performance.now();
  const r = spawnSync(program, args, { cwd: dir, encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 256 * 1024 * 1024 });
  const ms = performance.now() - started;
  if (r.status !== 0) throw new Error(`${program} ${args.join(' ')} in ${dir}: exit ${r.status} ${r.error?.message ?? ''}\n${(r.stdout + r.stderr).slice(-2000)}`);
  return ms;
}

/** An install in an empty folder. `cache` is an empty folder (every package comes from the network) or null (the cache of the user). */
function install(dir, cache) {
  const at = mkdtempSync(join(tmpdir(), 'lc-bench-install-'));
  try {
    for (const name of ['package.json', 'package-lock.json', 'bun.lock', 'bunfig.toml']) if (existsSync(join(dir, name))) copyFileSync(join(dir, name), join(at, name));
    return isNpm(dir)
      ? timed(at, ['npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund', ...(cache ? ['--cache', cache] : [])])
      : timed(at, ['bun', 'ci', '--ignore-scripts'], cache ? { BUN_INSTALL_CACHE_DIR: cache } : {});
  } finally {
    rmSync(at, { recursive: true, force: true });
  }
}

function coldInstall(dir) {
  const cache = mkdtempSync(join(tmpdir(), 'lc-bench-cache-'));
  try {
    return install(dir, cache);
  } finally {
    rmSync(cache, { recursive: true, force: true });
  }
}

/** The time until `done(child, resolve)` calls `resolve`. The process is stopped afterwards, and its end is awaited. */
async function until(dir, argv, env, stdio, done, stop) {
  const started = performance.now();
  const child = spawn(argv[0], argv.slice(1), { cwd: dir, env: { ...process.env, ...env }, stdio });
  const exited = new Promise((r) => child.once('exit', r));
  try {
    return await Promise.race([
      new Promise((r) => done(child, () => r(performance.now() - started))),
      exited.then((code) => Promise.reject(new Error(`${argv.join(' ')} in ${dir} ended early (exit ${code})`))),
    ]);
  } finally {
    stop(child);
    await exited;
  }
}

const runtime = (dir, npm, bun) => (isNpm(dir) ? ['node', ...npm] : ['bun', ...bun]);

function mcpStart(dir) {
  const hello = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'bench', version: '0' } } };
  return until(dir, runtime(dir, ['scripts/mcp.mjs'], ['--no-env-file', 'scripts/mcp.mjs']), {}, ['pipe', 'pipe', 'ignore'], (child, ready) => {
    child.stdout.once('data', ready);
    child.stdin.write(`${JSON.stringify(hello)}\n`);
  }, (child) => child.stdin.end());
}

function serverStart(dir) {
  const env = { LOOPS_PORT: '0', LOOPS_TEST_MODE: '1', DATABASE_URL: databaseUrl(process.env, 'test'), LOOPS_CLOUDFLARE: '', LOOPS_REMOTE: '' };
  return until(dir, runtime(dir, ['--import', 'tsx', 'server/main.ts'], ['server/main.ts']), env, ['ignore', 'ignore', 'inherit', 'ipc'], (child, ready) => {
    child.on('message', async (msg) => {
      if (msg?.type === 'listening' && (await fetch(`http://127.0.0.1:${msg.port}/api/health`)).status === 200) ready();
    });
  }, (child) => child.connected && child.send({ type: 'shutdown' }));
}

/** A script of package.json, with the arguments after its name. */
const script = (name, ...args) => (dir) => {
  const start = name === 'start' ? ['start'] : ['run', name];
  return timed(dir, isNpm(dir) ? ['npm', ...start, ...(args.length ? ['--', ...args] : [])] : ['bun', ...start, ...args]);
};

/** `runs` is the default number of runs; `limit` is the name of the maximum in scripts/ratchets.json. */
const ROWS = [
  { id: 'install-cold', what: 'install, empty cache', run: coldInstall, runs: 3 },
  { id: 'install-warm', what: 'install, warm cache', run: (dir) => install(dir, null), runs: 5, limit: 'maxInstallWarmMs' },
  { id: 'cli-start', what: '`start --help`: command to output', run: script('start', '--help'), runs: 15, limit: 'maxCliStartMs' },
  { id: 'mcp-start', what: 'MCP server: start to first answer', run: mcpStart, runs: 15, limit: 'maxMcpStartMs' },
  { id: 'server-start', what: 'console: start to /api/health 200', run: serverStart, runs: 15, limit: 'maxServerStartMs' },
  { id: 'lang-history', what: 'language scan of the whole history', run: (dir) => timed(dir, runtime(dir, ['scripts/lang-scan.mjs', '--history', '--coupling'], ['scripts/lang-scan.mjs', '--history', '--coupling'])), runs: 3, limit: 'maxLangHistoryMs' },
  { id: 'typecheck', what: '`typecheck`', run: script('typecheck'), runs: 5 },
  { id: 'arch', what: '`arch`', run: script('arch'), runs: 5 },
  { id: 'build', what: '`build`', run: script('build'), runs: 10 },
  { id: 'unit', what: '`test:unit`', run: script('test:unit'), runs: 3 },
  { id: 'contract', what: '`test:contract`', run: script('test:contract'), runs: 3 },
  { id: 'api', what: '`test:api`', run: script('test:api'), runs: 1 },
];

export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** One line for each limit, and whether all hold. A limit that no row measures fails, so a renamed row cannot drop its limit. */
export function checkSpeed(limits, measured) {
  const lines = [];
  let ok = true;
  for (const [name, max] of Object.entries(limits)) {
    const ms = measured[name];
    const held = ms !== undefined && ms <= max;
    ok &&= held;
    lines.push(`${name}: ${ms === undefined ? 'not measured' : `${Math.round(ms)} ms`} (max ${max})${held ? '' : ' FAILED'}`);
  }
  return { ok, lines };
}

async function measure(rows, dirs, runs) {
  const out = {};
  for (const row of rows) {
    const times = dirs.map(() => []);
    for (let i = 0; i < (runs ?? row.runs); i++) for (const [side, dir] of dirs.entries()) times[side].push(await row.run(dir));
    out[row.id] = times.map((t) => Math.round(median(t)));
    console.log(`${row.id.padEnd(13)} ${out[row.id].map((ms) => `${ms} ms`.padStart(10)).join('')}${dirs.length === 2 ? `   x${(out[row.id][0] / out[row.id][1]).toFixed(2)}` : ''}   ${row.what}`);
  }
  return out;
}

async function main() {
  const { values } = parseArgs({ options: { before: { type: 'string' }, runs: { type: 'string' }, only: { type: 'string' }, record: { type: 'boolean' }, check: { type: 'boolean' } } });
  loadDotEnv();
  const runs = values.runs === undefined ? undefined : Number(values.runs);
  if (runs !== undefined && !(Number.isInteger(runs) && runs > 0)) throw new Error('--runs must be a whole number above 0');
  if (values.check) {
    const { speed } = JSON.parse(readFileSync(join(ROOT, 'scripts', 'ratchets.json'), 'utf8'));
    const rows = ROWS.filter((r) => r.limit);
    const got = await measure(rows, [ROOT], runs);
    const r = checkSpeed(speed, Object.fromEntries(rows.map((row) => [row.limit, got[row.id][0]])));
    console.log([...r.lines, r.ok ? 'speed ratchet: ok' : 'speed ratchet: failed'].join('\n'));
    process.exitCode = r.ok ? 0 : 1;
    return;
  }
  const only = values.only?.split(',');
  for (const id of only ?? []) if (!ROWS.some((r) => r.id === id)) throw new Error(`there is no row ${id}: ${ROWS.map((r) => r.id).join(', ')}`);
  const dirs = [...(values.before ? [resolve(values.before)] : []), ROOT];
  for (const dir of dirs) mkdirSync(join(dir, 'reports'), { recursive: true });
  const got = await measure(ROWS.filter((r) => !only || only.includes(r.id)), dirs, runs);
  if (!values.record) return;
  if (dirs.length !== 2) throw new Error('--record needs --before');
  const versionOf = (program) => spawnSync(program, ['--version'], { encoding: 'utf8' }).stdout.trim();
  const record = {
    measured: new Date().toISOString().slice(0, 10),
    machine: `${cpus()[0].model.trim()}, ${cpus().length} threads, ${process.platform}`,
    before: `npm ${versionOf('npm')}, Node ${versionOf('node')}, tsx`,
    after: `Bun ${versionOf('bun')}`,
    unit: 'ms, median',
    rows: Object.fromEntries(Object.entries(got).map(([id, [before, after]]) => [id, { before, after }])),
  };
  writeFileSync(RECORD, `${JSON.stringify(record, null, 2)}\n`);
}

if (import.meta.main) await main();
