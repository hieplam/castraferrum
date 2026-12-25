// Bun runs the install script of a dependency only when package.json trusts that package (`trustedDependencies`). Without the field,
// Bun trusts a list of its own, which holds esbuild. An empty list trusts nobody.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('install scripts of dependencies', () => {
  it('no dependency may run one', () => {
    const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8'));
    expect(pkg.trustedDependencies).toEqual([]);
  });
});
