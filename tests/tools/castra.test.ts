// The installed command `castra` (ADR 0010) and `bun start`. A local server stands in for GitHub, a small package for a release and a
// script for Docker: nothing here reaches the network, the Docker of this machine or the real console.
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { packageFiles } from '../../scripts/package-release.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const posix = process.platform !== 'win32';

let dir: string;
let github: Server;
let port: number;
/** The newest release, and the releases that have a package. */
let latest: string;
let packages: Map<string, Buffer>;

const home = () => join(dir, "it's home");
const command = () => join(dir, 'bin', 'castra');
const versions = () => readdirSync(join(home(), 'versions')).sort();

function put(root: string, name: string, text: string): void {
  mkdirSync(dirname(join(root, name)), { recursive: true });
  writeFileSync(join(root, name), text);
}

/** A release whose server prints its version, its flags and one setting. */
function release(tag: string, bun = '>=1.0.0'): void {
  const src = mkdtempSync(join(dir, 'src-'));
  put(src, 'dep/package.json', JSON.stringify({ name: 'dep', version: '1.0.0' }));
  put(src, 'package.json', JSON.stringify({ name: 'x', version: tag.slice(1), engines: { bun }, scripts: { postinstall: 'exit 9' }, dependencies: { dep: 'file:./dep' } }));
  const lock = spawnSync(process.execPath, ['install', '--lockfile-only', '--ignore-scripts'], { cwd: src, encoding: 'utf8' });
  expect(existsSync(join(src, 'bun.lock')), lock.stderr).toBe(true);
  put(src, 'compose.yml', 'services: {}\n');
  put(src, 'pg-init/a.sql', '');
  put(src, 'server/main.ts', `console.log('server ${tag}', JSON.stringify(process.argv.slice(2)), process.env.LOOPS_USERNAME); if (process.argv.includes('--port=1')) process.exit(3);`);
  mkdirSync(join(src, 'scripts'));
  copyFileSync(join(ROOT, 'scripts/castra.mjs'), join(src, 'scripts/castra.mjs'));
  const archive = join(dir, `${tag}.tgz`);
  expect(spawnSync('tar', ['-czf', archive, '-C', src, '.']).status).toBe(0);
  packages.set(tag, readFileSync(archive));
  latest = tag;
}

function run(file: string, args: string[] = [], env: Record<string, string | undefined> = {}): Promise<{ code: number | null; out: string }> {
  const child = spawn(file, args, {
    cwd: dir,
    env: { ...process.env, CASTRA_RELEASES_URL: `http://127.0.0.1:${port}`, CASTRA_HOME: home(), CASTRA_BIN_DIR: join(dir, 'bin'), DATABASE_URL: '', LOOPS_USERNAME: '', LOOPS_PG_PORT: String(port), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  return new Promise((done, fail) => {
    child.once('error', fail);
    child.once('close', (code) => done({ code, out }));
  });
}
const install = () => run('sh', [join(ROOT, 'scripts/install.sh')]);

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'lc-castra-'));
  packages = new Map();
  github = createServer((req, res) => {
    const tag = /^\/download\/(.+)\/castraferrum\.tgz$/.exec(req.url ?? '')?.[1];
    if (req.url === '/latest') res.writeHead(302, { location: `http://127.0.0.1:${port}/tag/${latest}` }).end();
    else if (req.url === '/latest/download/castra.mjs') res.end(readFileSync(join(ROOT, 'scripts/castra.mjs')));
    else if (tag && packages.has(tag)) res.end(packages.get(tag));
    else res.writeHead(404).end();
  });
  await new Promise<void>((done) => github.listen(0, '127.0.0.1', done));
  port = (github.address() as AddressInfo).port;
});
afterEach(() => {
  github.closeAllConnections();
  github.close();
  rmSync(dir, { recursive: true, force: true });
});

describe.runIf(posix)('castra', () => {
  it('the installer makes the command, and the command runs the newest release with its flags and exit code', async () => {
    release('v1.0.0');
    const installed = await install();
    expect(installed.out).toContain('v1.0.0 is installed');
    expect(installed.code).toBe(0);
    expect(await run(command(), ['--port=1', '--remote'])).toEqual({ code: 3, out: 'server v1.0.0 ["--port=1","--remote"] \n' });
  });

  it('a start installs a newer release first, and a second start downloads nothing', async () => {
    release('v1.0.0');
    await install();
    release('v1.1.0');
    expect((await run(command())).out).toBe('castra: installing v1.1.0\nserver v1.1.0 [] \n');
    expect((await run(command())).out).toBe('server v1.1.0 [] \n');
    expect((await run(command(), ['version'])).out).toBe('v1.1.0\n');
  });

  it('keeps the settings over an update, and a $ in them stays as it is', async () => {
    release('v1.0.0');
    await install();
    put(home(), '.env', 'LOOPS_USERNAME=a$HOME\n');
    release('v1.1.0');
    expect((await run(command(), [], { LOOPS_USERNAME: undefined })).out).toContain('server v1.1.0 [] a$HOME');
  });

  it('runs the version that is here when the update fails: no package yet, a Bun that is too old, a broken archive, no network', async () => {
    release('v1.0.0');
    await install();
    latest = 'v1.1.0';
    expect((await run(command())).out).toMatch(/v1\.1\.0 has no package yet[^]*server v1\.0\.0/);
    release('v1.2.0', '>=99.0.0');
    expect((await run(command())).out).toMatch(/needs Bun >=99\.0\.0[^]*server v1\.0\.0/);
    packages.set('v1.3.0', Buffer.from('not an archive'));
    latest = 'v1.3.0';
    expect((await run(command())).out).toMatch(/tar -xzf failed[^]*server v1\.0\.0/);
    expect((await run(command(), [], { CASTRA_RELEASES_URL: 'http://127.0.0.1:9' })).out).toMatch(/no update[^]*server v1\.0\.0/);
    expect(versions()).toEqual(['v1.0.0']);
  });

  it('refuses a tag that is not a version', async () => {
    release('v1.0.0');
    await install();
    latest = '../../evil';
    expect((await run(command())).out).toMatch(/names no newest release[^]*server v1\.0\.0/);
  });

  it('a failed first install exits 1 and leaves no command', async () => {
    latest = 'v1.0.0';
    const r = await install();
    expect(r.code).toBe(1);
    expect(r.out).toContain('v1.0.0 has no package yet');
    expect(existsSync(command())).toBe(false);
  });

  it('keeps the newest three versions, by number and not by letter', async () => {
    release('v1.2.0');
    await install();
    for (const tag of ['v1.9.0', 'v1.10.0', 'v1.11.0']) {
      release(tag);
      expect((await run(command(), ['update'])).out).toContain(`${tag} is the newest version`);
    }
    expect(versions()).toEqual(['v1.10.0', 'v1.11.0', 'v1.9.0']);
  });

  it('does not replace a program of the same name', async () => {
    release('v1.0.0');
    put(dir, 'bin/castra', '#!/bin/sh\n');
    const r = await install();
    expect(r.code).toBe(1);
    expect(r.out).toContain('is another program');
    expect(readFileSync(command(), 'utf8')).toBe('#!/bin/sh\n');
  });

  it('starts the container that exists when Postgres is down, and makes one only when there is none', async () => {
    release('v1.0.0');
    await install();
    const docker = (startCode: number) => {
      put(dir, 'fake/docker', `#!/bin/sh\necho "$@" >> "${dir}/docker.log"\n[ "$1" = start ] && exit ${startCode}\nexit 0\n`);
      chmodSync(join(dir, 'fake/docker'), 0o755);
      rmSync(join(dir, 'docker.log'), { force: true });
      // Port 9 answers nobody.
      return run(command(), [], { LOOPS_PG_PORT: '9', PATH: `${join(dir, 'fake')}${delimiter}${process.env.PATH}` });
    };
    const calls = () => readFileSync(join(dir, 'docker.log'), 'utf8').trim().split('\n');
    expect((await docker(0)).out).toContain('server v1.0.0');
    expect(calls()).toEqual(['start loop_console_pg']);
    expect((await docker(1)).out).toContain('server v1.0.0');
    expect(calls()).toEqual(['start loop_console_pg', `compose -f ${join(home(), 'compose.yml')} up -d`]);
    expect(existsSync(join(home(), 'pg-init/a.sql'))).toBe(true);
  });
});

describe('the package of a release', () => {
  it('holds what the console reads at run time and no test', () => {
    const files = packageFiles();
    for (const f of ['server/main.ts', 'mcp/http.ts', 'scripts/castra.mjs', 'bun.lock', 'compose.yml', 'pg-init/01-loops-test.sql']) expect(files).toContain(f);
    expect(files.some((f) => f.startsWith('server/adapters/postgres/migrations/') && f.endsWith('.sql'))).toBe(true);
    expect(files.filter((f) => /\.test\.|^tests\/|(^|\/)\.env$/.test(f))).toEqual([]);
  });
});

describe('bun start', () => {
  function checkout(vite: string) {
    put(dir, 'package.json', JSON.stringify({ name: 'x', scripts: { start: 'bun scripts/start.mjs' } }));
    put(dir, 'node_modules/vite/bin/vite.js', vite);
    put(dir, 'server/main.ts', "console.log('server', JSON.stringify(process.argv.slice(2)));");
    mkdirSync(join(dir, 'scripts'), { recursive: true });
    copyFileSync(join(ROOT, 'scripts/start.mjs'), join(dir, 'scripts/start.mjs'));
    return (...flags: string[]) => {
      const r = spawnSync(process.execPath, ['start', ...flags], { cwd: dir, encoding: 'utf8' });
      return { code: r.status, out: r.stdout, err: r.stderr };
    };
  }

  it('builds the UI, then runs the server with the flags; --help builds nothing', () => {
    const start = checkout("console.log('vite', process.argv[2]);");
    expect(start('--port=7170')).toMatchObject({ code: 0, out: 'vite build\nserver ["--port=7170"]\n' });
    expect(start('--help').out).toBe('server ["--help"]\n');
  });

  it('a failed build starts no server and names the fix', () => {
    const r = checkout('process.exit(1);')();
    expect(r.code).toBe(1);
    expect(r.out).toBe('');
    expect(r.err).toContain('bun ci');
  });
});
