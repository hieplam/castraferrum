// The two ratchets of the move to Bun (ADR 0009): no live file starts npm or a script with `node`, and the speed limits only go down.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { checkSpeed, median } from '../../scripts/bench-toolchain.mjs';
import { compareRatchets, oldToolchainCalls } from '../../scripts/ratchets.mjs';

const json = (path: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8'));
const config = json('scripts/ratchets.json');

let dir = '';
afterEach(() => rmSync(dir, { recursive: true, force: true }));
function repo(files: Record<string, string>): string {
  dir = mkdtempSync(join(tmpdir(), 'lc-toolchain-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['add', '-A'], { cwd: dir });
  return dir;
}

describe('calls of npm and node', () => {
  it('this repository has none, and the limit is zero', () => {
    expect(config.toolchain).toEqual({ maxNodeCalls: 0 });
    expect(oldToolchainCalls()).toEqual([]);
  });

  it('names the file and the line of each call in a live file', () => {
    const root = repo({
      'package.json': '{ "scripts": {\n"a": "node scripts/a.mjs",\n"b": "bun scripts/b.mjs" } }',
      '.githooks/pre-commit': '#!/bin/sh\nexec node scripts/lang-scan.mjs\n',
      '.github/workflows/ci.yml': 'run: npm ci\nrun: bun ci\nrun: npx playwright install\n',
      'scripts/x.mjs': "spawn(process.execPath, ['--import', 'tsx', 'a.ts']);\n",
      'scripts/y.mjs': '#!/usr/bin/env node\n',
    });
    expect(oldToolchainCalls(root)).toEqual(['.githooks/pre-commit:2', '.github/workflows/ci.yml:1', '.github/workflows/ci.yml:3', 'package.json:2', 'scripts/x.mjs:1', 'scripts/y.mjs:1']);
  });

  it('leaves records and test data alone, and the word npm where it names the registry or a package', () => {
    const root = repo({ 'docs/plans/old.md': 'npm run verify', 'server/a.test.ts': "'npm run check'", 'README.md': 'The npm registry. Node 24 is not needed.' });
    expect(oldToolchainCalls(root)).toEqual([]);
  });
});

describe('speed limits', () => {
  it('a limit may not go up or go away', () => {
    expect(compareRatchets(config, config)).toEqual([]);
    for (const name of Object.keys(config.speed)) {
      expect(compareRatchets(config, { ...config, speed: { ...config.speed, [name]: config.speed[name] + 1 } }).join()).toContain(`speed.${name}: raised`);
    }
    expect(compareRatchets(config, { ...config, speed: undefined }).join()).toContain('speed: section removed');
    expect(compareRatchets(config, { ...config, toolchain: { maxNodeCalls: 1 } }).join()).toContain('toolchain.maxNodeCalls: raised');
  });

  it('each limit is below the time of npm and Node, so going back to them fails', () => {
    const { rows } = json('scripts/toolchain-speed.json');
    const row: Record<string, string> = { maxInstallWarmMs: 'install-warm', maxCliStartMs: 'cli-start', maxMcpStartMs: 'mcp-start', maxServerStartMs: 'server-start', maxLangHistoryMs: 'lang-history' };
    expect(Object.keys(config.speed).sort()).toEqual(Object.keys(row).sort());
    for (const [name, max] of Object.entries(config.speed as Record<string, number>)) {
      expect(max, name).toBeLessThan(rows[row[name]!].before);
      expect(max, name).toBeGreaterThanOrEqual(rows[row[name]!].after);
    }
  });

  it('the check fails above a limit, and for a limit that nobody measured', () => {
    expect(checkSpeed({ maxA: 10 }, { maxA: 10 })).toEqual({ ok: true, lines: ['maxA: 10 ms (max 10)'] });
    expect(checkSpeed({ maxA: 10 }, { maxA: 11 }).ok).toBe(false);
    expect(checkSpeed({ maxA: 10, maxB: 5 }, { maxA: 1 }).ok).toBe(false);
  });

  it('the median of an even and of an odd number of runs', () => {
    expect(median([9, 1, 5])).toBe(5);
    expect(median([1, 9, 3, 5])).toBe(4);
  });
});
