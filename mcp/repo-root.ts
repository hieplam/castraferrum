// Which repository an MCP server works for: the main worktree of the folder that it was started in.
import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';

/** Runs `git` in `cwd` and gives its output, or `null` when git fails (no repository, no git). */
export type GitRunner = (cwd: string, args: string[]) => Promise<string | null>;

const runGit: GitRunner = (cwd, args) =>
  new Promise((resolve) => {
    execFile('git', args, { cwd, encoding: 'utf8', windowsHide: true }, (err, stdout) => resolve(err ? null : stdout));
  });

/**
 * The canonical path of the repository of `cwd`. A linked worktree (`.worktrees/<branch>`) and a subfolder give the main worktree,
 * the first one that `git worktree list` prints, so every session of one repository reaches the same loops. A folder with no git
 * repository gives the folder itself: the console takes any folder as a repo.
 */
export async function repoRoot(cwd: string, git: GitRunner = runGit): Promise<string> {
  const out = await git(cwd, ['worktree', 'list', '--porcelain']);
  const first = out?.split(/\r?\n/).find((line) => line.startsWith('worktree '));
  const root = first ? first.slice('worktree '.length) : cwd;
  return realpath(root).catch(() => root);
}
