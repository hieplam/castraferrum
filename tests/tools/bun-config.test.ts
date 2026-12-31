// Bun is the only way into the command lines of this repository, and bunfig.toml turns off three things of Bun that would change what
// the console does. Each test runs the real Bun in a folder with a copy of the committed bunfig.toml.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { requireBun } from '../support/require-bun';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { packageManager: string; engines: { bun: string }; devEngines: { packageManager: unknown }; scripts: Record<string, string> };
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'lc-bun-config-')));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
copyFileSync(join(ROOT, 'bunfig.toml'), join(dir, 'bunfig.toml'));
mkdirSync(join(dir, 'scripts'));
copyFileSync(join(ROOT, 'scripts', 'no-bun-test.mjs'), join(dir, 'scripts', 'no-bun-test.mjs'));

/** `bun --bun`, which runs these tests, puts a folder with a `node` that is Bun on the PATH. A person's shell has none. */
const isShim = (entry: string) => /[\\/]bun-node-/.test(entry);
const PATH = (process.env.PATH ?? '').split(delimiter).filter((entry) => !isShim(entry)).join(delimiter);

function bun(args: string[], env: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, args, { cwd: dir, encoding: 'utf8', env: { ...process.env, PATH, ...env } });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}

describe('bunfig.toml', () => {
  it('Bun does not read .env by itself, so a $ in a password stays as it is', () => {
    writeFileSync(join(dir, '.env'), 'LC_BUN_PASSWORD=pa$HOME-x\n');
    writeFileSync(join(dir, 'env.mjs'), "const before = process.env.LC_BUN_PASSWORD; process.loadEnvFile('.env'); console.log(before, process.env.LC_BUN_PASSWORD);");
    expect(bun(['env.mjs']).out).toBe('undefined pa$HOME-x');
  });

  it('Bun does not download a package that is missing', () => {
    writeFileSync(join(dir, 'missing.mjs'), "import 'lc-no-such-package';");
    // The address answers nobody: a download would name it in the error.
    const r = bun(['missing.mjs'], { BUN_CONFIG_REGISTRY: 'http://127.0.0.1:9/' });
    expect(r.code).toBe(1);
    expect(r.err).toContain("Cannot find package 'lc-no-such-package'");
  });

  it('a script of package.json gets the PATH of the caller, with no node that is Bun', () => {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'x', scripts: { start: 'bun path.mjs' } }));
    writeFileSync(join(dir, 'path.mjs'), 'console.log(process.env.PATH);');
    const entries = bun(['run', 'start']).out.split(delimiter);
    expect(entries.length).toBeGreaterThan(1);
    expect(entries.filter(isShim)).toEqual([]);
  });

  it('bun test stops and names the right commands', () => {
    writeFileSync(join(dir, 'a.test.ts'), "import { expect, test } from 'bun:test'; test('x', () => expect(1).toBe(1));");
    const r = bun(['test']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('bun run test:unit');
  });
});

describe('package.json', () => {
  it('start does not put a node that is Bun on the PATH of the console', () => {
    expect(pkg.scripts.start).toBe('bun scripts/start.mjs'); // `bun --bun` would
  });

  it('npm refuses to work here, and the version of Bun is one number', () => {
    const version = /^bun@(\d+\.\d+\.\d+)$/.exec(pkg.packageManager)?.[1];
    expect(version).toBeDefined();
    expect(pkg.engines.bun).toBe(`>=${version}`);
    expect(pkg.devEngines.packageManager).toEqual({ name: 'bun', version: `>=${version}`, onFail: 'error' });
  });
});

describe('requireBun', () => {
  it('passes on Bun and throws on Node with the right command', () => {
    expect(() => requireBun('bun --bun vitest')).not.toThrow();
    expect(() => requireBun('bun --bun vitest', { node: '26.0.0' })).toThrow('bun --bun vitest');
  });
});
