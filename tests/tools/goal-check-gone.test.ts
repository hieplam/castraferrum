// One implementation of the goal check (goal G11 of the self-verify work, castraferrum issue 536). The goal check is
// `E goals` of the epic-loop skill, and the console runs that script. This repository had its own copy,
// `scripts/goal-check.mjs`. The ratchet is the count of copies in the two repositories: 2 before, 1 after. This test
// holds it: it fails when the copy of this repository is back.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

describe('goal_check_gone', () => {
  it('scripts/goal-check.mjs does not exist, and git tracks no goal-check.mjs', () => {
    expect(existsSync(join(ROOT, 'scripts', 'goal-check.mjs'))).toBe(false);
    const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split(/\r?\n/);
    expect(tracked.filter((file) => /(^|\/)goal-check\.mjs$/.test(file))).toEqual([]);
  });

  it('no script of package.json names it', () => {
    const scripts = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts;
    expect(Object.entries(scripts).filter(([name, line]) => name === 'goal:check' || line.includes('goal-check'))).toEqual([]);
  });
});
