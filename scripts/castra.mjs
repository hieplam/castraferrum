// The command `castra`: runs the newest release of Castraferrum from GitHub, with no checkout (ADR 0010).
//
//   castra [flags]    installs the newest release when it is not here yet, starts Postgres when it is down, runs the console.
//                     The flags are the ones of `bun start`. With no network it runs the version that is here.
//   castra update     installs the newest release and starts nothing
//   castra version    prints the installed version
//
// scripts/install.sh runs `castra.mjs install` once. This file uses no package: it also runs alone, before anything is installed.
//
// CASTRA_HOME (default ~/.local/share/castraferrum):
//   .env                  settings, the same names as in .env.example; an update keeps it
//   compose.yml, pg-init  Postgres; outside versions/, because the container keeps the path of pg-init
//   current               the version that runs
//   versions/<tag>/       one release with its packages; the newest three stay, so a console that still runs keeps its files
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

const RELEASES = process.env.CASTRA_RELEASES_URL || 'https://github.com/hieplam/castraferrum/releases';
const HOME = process.env.CASTRA_HOME || join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'castraferrum');
const BIN = process.env.CASTRA_BIN_DIR || join(homedir(), '.local', 'bin');
const VERSIONS = join(HOME, 'versions');
const MARK = 'Castraferrum launcher';
const HOUR = 3_600_000;

const current = () => (existsSync(join(HOME, 'current')) ? readFileSync(join(HOME, 'current'), 'utf8').trim() : undefined);

/** The tag of the newest release, from the redirect of the page `latest`: the API of GitHub allows only 60 calls an hour. */
async function latestTag() {
  const res = await fetch(`${RELEASES}/latest`, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(5_000) });
  // The tag becomes the name of a folder, so nothing but a version passes.
  const tag = /\/tag\/(v\d+\.\d+\.\d+)$/.exec(res.headers.get('location') ?? '')?.[1];
  if (!tag) throw new Error(`GitHub names no newest release (HTTP ${res.status})`);
  return tag;
}

function run(program, args, cwd) {
  const r = spawnSync(program, args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${program} ${args[0]} failed: ${(r.stderr || r.error?.message || '').trim()}`);
}

/** Downloads a release into its folder. The folder gets its name at the end, so a folder with a name is complete. */
async function download(tag) {
  console.log(`castra: installing ${tag}`);
  const res = await fetch(`${RELEASES}/download/${tag}/castraferrum.tgz`, { signal: AbortSignal.timeout(300_000) });
  if (res.status === 404) throw new Error(`${tag} has no package yet; a new release gets it a few minutes after it appears`);
  if (!res.ok) throw new Error(`the download of ${tag} failed (HTTP ${res.status})`);
  const fresh = mkdtempSync(join(VERSIONS, '.new-'));
  try {
    const archive = join(fresh, 'castraferrum.tgz');
    writeFileSync(archive, new Uint8Array(await res.arrayBuffer()));
    run('tar', ['-xzf', archive, '-C', fresh]);
    rmSync(archive);
    const needs = JSON.parse(readFileSync(join(fresh, 'package.json'), 'utf8')).engines.bun;
    if (!Bun.semver.satisfies(Bun.version, needs)) throw new Error(`${tag} needs Bun ${needs} and this is ${Bun.version}: run \`bun upgrade\``);
    // The scripts of package.json are for a checkout (git hooks, browsers of the tests).
    run(process.execPath, ['install', '--production', '--frozen-lockfile', '--ignore-scripts'], fresh);
    renameSync(fresh, join(VERSIONS, tag));
  } finally {
    rmSync(fresh, { recursive: true, force: true });
  }
}

function prune(keep) {
  const names = readdirSync(VERSIONS);
  const old = names.filter((n) => n.startsWith('v') && n !== keep).sort((a, b) => Bun.semver.order(b.slice(1), a.slice(1))).slice(2);
  // A download that was stopped (Ctrl+C) leaves its folder; a young one can belong to another castra.
  const stopped = names.filter((n) => n.startsWith('.new-') && Date.now() - statSync(join(VERSIONS, n)).mtimeMs > HOUR);
  for (const name of [...old, ...stopped]) rmSync(join(VERSIONS, name), { recursive: true, force: true });
}

async function update() {
  mkdirSync(VERSIONS, { recursive: true });
  const tag = await latestTag();
  if (tag === current()) return;
  const dir = join(VERSIONS, tag);
  if (!existsSync(dir)) await download(tag);
  for (const name of ['compose.yml', 'pg-init']) cpSync(join(dir, name), join(HOME, name), { recursive: true });
  writeFileSync(join(HOME, 'current.new'), `${tag}\n`);
  renameSync(join(HOME, 'current.new'), join(HOME, 'current'));
  prune(tag);
}

const answers = (port) =>
  new Promise((done) => {
    const socket = connect({ host: '127.0.0.1', port });
    socket.once('connect', () => (socket.destroy(), done(true)));
    socket.once('error', () => (socket.destroy(), done(false)));
  });

/** Starts Postgres when nothing answers on its port. An existing container only starts: `compose up` would make it again. */
async function postgres() {
  if (process.env.DATABASE_URL || (await answers(Number(process.env.LOOPS_PG_PORT || 55432)))) return;
  console.log('castra: starting Postgres');
  if (spawnSync('docker', ['start', process.env.LOOPS_PG_CONTAINER || 'loop_console_pg'], { stdio: 'ignore' }).status === 0) return;
  if (spawnSync('docker', ['compose', '-f', join(HOME, 'compose.yml'), 'up', '-d'], { stdio: 'inherit' }).status === 0) return;
  throw new Error('Postgres is down and Docker did not start it. Is Docker running?');
}

async function start(flags) {
  const help = flags.includes('--help');
  if (!help) {
    try {
      await update();
    } catch (err) {
      if (!current()) throw err;
      console.error(`castra: no update (${err.message}). Starting ${current()}.`);
    }
    if (existsSync(join(HOME, '.env'))) process.loadEnvFile(join(HOME, '.env'));
    await postgres();
  }
  const server = spawn(process.execPath, ['server/main.ts', ...flags], { cwd: join(VERSIONS, current()), stdio: 'inherit' });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.kill(signal));
  process.exitCode = await new Promise((done) => server.once('exit', (code) => done(code ?? 1)));
}

async function install() {
  const command = join(BIN, 'castra');
  if (existsSync(command) && !readFileSync(command, 'utf8').includes(MARK)) throw new Error(`${command} is another program; set CASTRA_BIN_DIR to another folder`);
  await update();
  mkdirSync(BIN, { recursive: true });
  // The folder of the caller can hold a bunfig.toml, which Bun would obey: the launcher leaves it first.
  writeFileSync(command, `#!/bin/sh
# ${MARK}, written by scripts/castra.mjs
export CASTRA_HOME='${HOME.replaceAll("'", "'\\''")}'
cd "$CASTRA_HOME" || exit 1
exec bun --no-env-file "versions/$(cat current)/scripts/castra.mjs" "$@"
`);
  chmodSync(command, 0o755);
  console.log(`castra: ${current()} is installed. Start the console with: castra`);
  if (!(process.env.PATH ?? '').split(delimiter).includes(BIN)) console.log(`castra: ${BIN} is not on your PATH; add it first.`);
}

const [command, ...rest] = process.argv.slice(2);
try {
  if (command === 'install') await install();
  else if (command === 'version') console.log(current());
  else if (command === 'update') {
    await update();
    console.log(`castra: ${current()} is the newest version.`);
  } else await start(command === undefined ? [] : [command, ...rest]);
} catch (err) {
  console.error(`castra: ${err.message}`);
  process.exitCode = 1;
}
