// npm's allowScripts records which dependencies may run an install script (npm help install-scripts). A package with no
// entry makes `npm ci` warn, and a later npm blocks its script.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

type Locked = { hasInstallScript?: boolean; os?: string[] };

const read = (name: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../${name}`, import.meta.url)), 'utf8'));

describe('install scripts of dependencies', () => {
  it('each one has a decision in package.json allowScripts', () => {
    const packages: Record<string, Locked> = read('package-lock.json').packages;
    const decided: Record<string, boolean> = read('package.json').allowScripts ?? {};
    const undecided = Object.entries(packages)
      // '' is this project. A package with an `os` limit (fsevents) is not installed on every machine.
      .filter(([path, entry]) => path !== '' && entry.hasInstallScript && !entry.os)
      .map(([path]) => path.split('node_modules/').pop()!)
      .filter((name) => !(name in decided));
    expect(undecided).toEqual([]);
  });
});
