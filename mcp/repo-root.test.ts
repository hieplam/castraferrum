// Which repository a working folder belongs to, on real git repositories in the temporary folder.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { repoRoot } from './repo-root';

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'lc-mcp-root-')));
afterAll(() => rmSync(base, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Fake Dev', '-c', 'user.email=fake@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'pipe' });

function repository(name: string): string {
  const dir = join(base, name);
  mkdirSync(join(dir, 'src', 'deep'), { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'first commit');
  return dir;
}

describe('repoRoot', () => {
  it('the root and a subfolder of a repository give the root', async () => {
    const dir = repository('plain');
    expect(await repoRoot(dir)).toBe(dir);
    expect(await repoRoot(join(dir, 'src', 'deep'))).toBe(dir);
  });

  it('a linked worktree in .worktrees gives the main worktree, so each lane of a repository reaches the same loops', async () => {
    const dir = repository('lanes');
    git(dir, 'worktree', 'add', '-q', join('.worktrees', 'lane'), '-b', 'lane');
    expect(await repoRoot(join(dir, '.worktrees', 'lane'))).toBe(dir);
  });

  it('a folder with no repository gives the folder itself, in its canonical form', async () => {
    const dir = join(base, 'no-git');
    mkdirSync(dir);
    symlinkSync(dir, join(base, 'link'), 'dir');
    expect(await repoRoot(join(base, 'link'), async () => null)).toBe(dir);
  });

  it('a folder that is gone gives the path as it was written', async () => {
    expect(await repoRoot(join(base, 'gone'), async () => null)).toBe(join(base, 'gone'));
  });
});
