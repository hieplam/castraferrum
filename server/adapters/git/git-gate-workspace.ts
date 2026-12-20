import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { devNull } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { shellArgv } from '../../../shared/domain/gate-commands';
import { matchesGlob, type ChangedFile } from '../../../shared/domain/scope-guard';
import type { CommandResult, CommandRunner } from '../../ports/command-runner';
import { NO_LOGIN_PROMPT_ENV } from '../process/no-login-prompt';
import { GateWorkspaceError, type GateTree, type GateWorkspace, type PrepareResult } from '../../ports/gate-workspace';

const GIT_TIMEOUT_MS = 5 * 60_000;
/** The runner keeps the tail of a longer output, so a listing or a file must fit in full. */
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const PATHS_PER_CALL = 50;
const MAIN_REF = 'refs/remotes/origin/main';
const HEAD_REF = 'refs/gate/head';
const PROTECTED_BRANCHES = new Set(['main', 'master']);

/**
 * The folder of the gate trees, under the root of the repository (ADR 0007). The owner's rule puts every worktree in
 * `<repo root>/.worktrees/`, and a machine can enforce it, so the temporary folder is not an option. No branch name
 * starts with a dot, so no worktree of a branch can ever be this folder.
 */
export const GATE_TREES = ['.worktrees', '.castraferrum-gate'] as const;
/** The line that the gate adds to `.git/info/exclude` of a repository that does not ignore its trees yet. */
export const GATE_EXCLUDE_LINE = '/.worktrees/.castraferrum-gate/';
/** The lock of a gate tree names the process that made it, so a later run can tell a crash leftover from a live job. */
const LOCK_REASON = `castraferrum gate, pid ${process.pid}`;
const LOCK_LINE = /^locked castraferrum gate, pid (\d+)$/;

/** The folder of the gate trees of a repository whose root (the main worktree) is `repoRoot`. */
export function gateTreesOf(repoRoot: string): string {
  return join(repoRoot, ...GATE_TREES);
}

/** Whether a process with this id runs. `EPERM`: it runs, under another user. */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

type Listed = { path: string; locked: string | null };

/** The blocks of `worktree list --porcelain`, the main worktree first. */
function parseWorktrees(stdout: string): (Listed & { bare: boolean })[] {
  const list: (Listed & { bare: boolean })[] = [];
  for (const line of stdout.split('\n')) {
    if (line.startsWith('worktree ')) list.push({ path: line.slice('worktree '.length), locked: null, bare: false });
    const last = list[list.length - 1];
    if (!last) continue;
    if (line === 'bare') last.bare = true;
    if (line === 'locked' || line.startsWith('locked ')) last.locked = line;
  }
  return list;
}

function removeEmptyFolder(dir: string): void {
  try {
    rmdirSync(dir);
  } catch {
    // Not empty, or not there: both are fine.
  }
}

function textOf(result: CommandResult): string {
  const reason = result.timedOut ? 'git timed out' : result.error;
  return [result.stdout, result.stderr, reason].filter(Boolean).join('\n');
}

/** One entry of `ls-tree -z`: `<mode> <type> <object>\t<path>`. */
function parseTree(stdout: string): { type: string; object: string; path: string }[] {
  return stdout
    .split('\0')
    .filter(Boolean)
    .map((entry) => {
      const tab = entry.indexOf('\t');
      const [, type = '', object = ''] = entry.slice(0, tab).split(' ');
      return { type, object, path: entry.slice(tab + 1) };
    });
}

export class GitGateWorkspace implements GateWorkspace {
  private readonly runner: CommandRunner;
  readonly #queues = new Map<string, Promise<unknown>>();
  /** A second queue, for adding and removing trees: `publishFile` holds the first one while it removes its tree. */
  readonly #treeQueues = new Map<string, Promise<unknown>>();

  constructor(deps: { runner: CommandRunner }) {
    this.runner = deps.runner;
  }

  /** `literal: false` is only for `check-ignore`, which refuses the pathspec magic `--literal-pathspecs`; give it a path with no glob characters. */
  private git(dir: string, args: string[], opts: { literal?: boolean } = {}): Promise<CommandResult> {
    const argv = [
      'git',
      ...(opts.literal === false ? [] : ['--literal-pathspecs']),
      '-c',
      `core.hooksPath=${devNull}`,
      '-c',
      'user.name=castraferrum-gate',
      '-c',
      'user.email=gate@castraferrum.invalid',
      '-c',
      'commit.gpgsign=false',
      '-C',
      dir,
      ...args,
    ];
    return this.runner.run({ argv, cwd: dir, env: { ...NO_LOGIN_PROMPT_ENV }, timeoutMs: GIT_TIMEOUT_MS, maxBytes: MAX_OUTPUT_BYTES });
  }

  private async must(dir: string, args: string[]): Promise<string> {
    const result = await this.git(dir, args);
    if (result.exitCode !== 0) {
      throw new GateWorkspaceError(`git ${args[0]} failed: ${textOf(result)}`, result.exitCode, result.stderr);
    }
    return result.stdout;
  }

  /**
   * Runs `fn` after every earlier call for the same folder has ended, pass or fail.
   * Two fetches into the same refs of one repository must not overlap: git then fails with `cannot lock ref`.
   */
  #serial<T>(repoPath: string, fn: () => Promise<T>, queues = this.#queues): Promise<T> {
    const key = resolve(repoPath);
    const previous = queues.get(key) ?? Promise.resolve();
    const run = previous.then(fn, fn);
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    queues.set(key, tail);
    void tail.then(() => {
      if (queues.get(key) === tail) queues.delete(key);
    });
    return run;
  }

  /** The worktrees of the repository. With no worktree listed (a test double of the runner), the root is `repoPath`. */
  async #listed(repoPath: string): Promise<{ root: string; bare: boolean; trees: Listed[] }> {
    const list = parseWorktrees(await this.must(repoPath, ['worktree', 'list', '--porcelain']));
    const first = list[0];
    let root = first?.path ?? resolve(repoPath);
    try {
      root = realpathSync(root);
    } catch {
      // A root that is not on the disk (a test double) stays as git gave it.
    }
    return { root, bare: first?.bare ?? false, trees: list.slice(1) };
  }

  /** The folder of the gate trees, `.worktrees/.castraferrum-gate` in the root of the repository (the first worktree that git lists). */
  async #treesFolder(repoPath: string): Promise<string> {
    return gateTreesOf((await this.#listed(repoPath)).root);
  }

  /**
   * Makes git ignore the gate trees, so that `git status` of the checkout stays as it was and no tree can be committed.
   * A repository that already ignores them (`.gitignore`, `info/exclude` or the global file) is left alone. Else the
   * line goes in `info/exclude`, which is never committed (ADR 0007).
   */
  async #ignore(repoPath: string): Promise<void> {
    const { root, bare } = await this.#listed(repoPath);
    if (bare) return;
    const probe = await this.git(root, ['check-ignore', '-q', '--', `${GATE_TREES.join('/')}/probe`], { literal: false });
    if (probe.exitCode === 0) return;
    if (probe.exitCode !== 1) throw new GateWorkspaceError(`git check-ignore failed: ${textOf(probe)}`, probe.exitCode, probe.stderr);
    const exclude = resolve(root, (await this.must(root, ['rev-parse', '--git-path', 'info/exclude'])).trim());
    mkdirSync(dirname(exclude), { recursive: true });
    const before = existsSync(exclude) ? readFileSync(exclude, 'utf8') : '';
    const gap = before === '' || before.endsWith('\n') ? '' : '\n';
    appendFileSync(exclude, `${gap}# The trees of the Castraferrum gate (ADR 0007)\n${GATE_EXCLUDE_LINE}\n`);
  }

  /** Makes git ignore the trees, then adds a detached tree, locked with the id of this process. One at a time for a repository, so the line goes in once. */
  #add(repoPath: string, trees: string, dir: string, sha: string): Promise<CommandResult> {
    return this.#serial(
      trees,
      async () => {
        await this.#ignore(repoPath);
        return this.git(repoPath, ['worktree', 'add', '--detach', '--lock', '--reason', LOCK_REASON, dir, sha]);
      },
      this.#treeQueues,
    );
  }

  /** Removes one tree, its registration and its folder, then the folder of the trees when it is empty. */
  #drop(repoPath: string, trees: string, dir: string): Promise<void> {
    return this.#serial(
      trees,
      async () => {
        // The exits are not read: the worktree may not exist, and on Windows a held file can stop git. `rmSync` then retries.
        await this.git(repoPath, ['worktree', 'unlock', dir]);
        await this.git(repoPath, ['worktree', 'remove', '--force', dir]);
        rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
        await this.must(repoPath, ['worktree', 'prune']);
        removeEmptyFolder(trees);
        removeEmptyFolder(dirname(trees));
      },
      this.#treeQueues,
    );
  }

  /**
   * Removes every gate tree that a stopped process left: its lock names a process that no longer runs, or it has no
   * lock. A tree of a live process, and a tree that someone else locked, stay.
   */
  async #sweep(repoPath: string, trees: string): Promise<void> {
    const prefix = trees + sep;
    for (const tree of (await this.#listed(repoPath)).trees) {
      let path = tree.path;
      try {
        path = realpathSync(path);
      } catch {
        // A folder that is gone keeps its listed path; the shape of the path still says whether it is a gate tree.
      }
      if (!path.startsWith(prefix)) continue;
      const owner = tree.locked === null ? null : LOCK_LINE.exec(tree.locked);
      if (tree.locked !== null && (!owner || isAlive(Number(owner[1])))) continue;
      await this.#drop(repoPath, trees, path);
    }
  }

  fetch(repoPath: string, head: { headRef: string; headSha: string }): Promise<{ mainSha: string; headMatches: boolean }> {
    return this.#serial(repoPath, async () => {
      await this.must(repoPath, ['fetch', '--no-tags', 'origin', `+refs/heads/main:${MAIN_REF}`, `+refs/heads/${head.headRef}:${HEAD_REF}`]);
      const mainSha = (await this.must(repoPath, ['rev-parse', MAIN_REF])).trim();
      const fetchedHead = (await this.must(repoPath, ['rev-parse', HEAD_REF])).trim();
      return { mainSha, headMatches: fetchedHead === head.headSha };
    });
  }

  fetchMain(repoPath: string): Promise<string> {
    return this.#serial(repoPath, async () => {
      await this.must(repoPath, ['fetch', '--no-tags', 'origin', `+refs/heads/main:${MAIN_REF}`]);
      return (await this.must(repoPath, ['rev-parse', MAIN_REF])).trim();
    });
  }

  async readAt(repoPath: string, sha: string, path: string): Promise<string | null> {
    const entries = parseTree(await this.must(repoPath, ['ls-tree', '-z', sha, '--', path]));
    const blob = entries.find((entry) => entry.path === path && entry.type === 'blob');
    return blob ? this.must(repoPath, ['cat-file', 'blob', blob.object]) : null;
  }

  async listAt(repoPath: string, sha: string, dir: string): Promise<string[]> {
    const prefix = `${dir}/`;
    const entries = parseTree(await this.must(repoPath, ['ls-tree', '-z', sha, '--', prefix]));
    return entries
      .filter((entry) => entry.type === 'blob' && entry.path.endsWith('.json'))
      .map((entry) => entry.path.slice(prefix.length))
      .sort();
  }

  async changed(repoPath: string, mainSha: string, headSha: string): Promise<{ mergeBase: string; files: ChangedFile[] }> {
    const mergeBase = (await this.must(repoPath, ['merge-base', mainSha, headSha])).trim();
    const fields = (await this.must(repoPath, ['diff', '--name-status', '--no-renames', '-z', mergeBase, headSha])).split('\0');
    const files: ChangedFile[] = [];
    for (let i = 0; i + 1 < fields.length; i += 2) {
      files.push({ status: fields[i]!, path: fields[i + 1]! });
    }
    return { mergeBase, files };
  }

  async prepare(repoPath: string, jobId: string, mainSha: string, headSha: string): Promise<PrepareResult> {
    try {
      const trees = await this.#treesFolder(repoPath);
      const dir = join(trees, jobId);
      await this.#sweep(repoPath, trees);
      await this.remove(repoPath, jobId);
      const add = await this.#add(repoPath, trees, dir, headSha);
      if (add.exitCode !== 0) return await this.failed(repoPath, jobId, textOf(add));
      const rebase = await this.git(dir, ['rebase', mainSha]);
      if (rebase.exitCode !== 0) {
        await this.git(dir, ['rebase', '--abort']);
        return await this.failed(repoPath, jobId, textOf(rebase));
      }
      const rebasedSha = (await this.must(dir, ['rev-parse', 'HEAD'])).trim();
      return { ok: true, tree: { dir, baseSha: mainSha, rebasedSha } };
    } catch (e) {
      return this.failed(repoPath, jobId, e instanceof Error ? e.message : String(e));
    }
  }

  private async failed(repoPath: string, jobId: string, output: string): Promise<PrepareResult> {
    try {
      await this.remove(repoPath, jobId);
      return { ok: false, output };
    } catch (e) {
      return { ok: false, output: `${output}\n${e instanceof Error ? e.message : String(e)}` };
    }
  }

  async stubRestore(tree: GateTree, files: ChangedFile[], testGlobs: string[]): Promise<string[]> {
    const paths = [...new Set(files.map((file) => file.path))].filter((path) => !matchesGlob(path, testGlobs));
    const atBase = new Set((await this.must(tree.dir, ['ls-tree', '-r', '-z', '--name-only', tree.baseSha])).split('\0'));
    // Deletes go first: a path of the PR can stand where the base has a file with the name of its folder.
    for (const path of paths) {
      if (!atBase.has(path)) rmSync(join(tree.dir, path), { force: true });
    }
    const toCheckout = paths.filter((path) => atBase.has(path));
    for (let i = 0; i < toCheckout.length; i += PATHS_PER_CALL) {
      await this.must(tree.dir, ['checkout', tree.baseSha, '--', ...toCheckout.slice(i, i + PATHS_PER_CALL)]);
    }
    return paths;
  }

  async stubUndo(tree: GateTree): Promise<void> {
    await this.must(tree.dir, ['reset', '-q', '--hard', tree.rebasedSha]);
    await this.must(tree.dir, ['clean', '-fdq']);
  }

  run(tree: GateTree, command: { line: string; env: Record<string, string>; timeoutMs: number; signal?: AbortSignal }): Promise<CommandResult> {
    return this.runner.run({
      argv: shellArgv(command.line, process.platform),
      cwd: tree.dir,
      env: command.env,
      timeoutMs: command.timeoutMs,
      windowsVerbatimArguments: true,
      ...(command.signal ? { signal: command.signal } : {}),
    });
  }

  async publishFile(repoPath: string, file: { branch: string; path: string; text: string; message: string }): Promise<void> {
    if (PROTECTED_BRANCHES.has(file.branch)) throw new GateWorkspaceError(`publishFile refuses the branch ${file.branch}`, null, '');
    // The whole call is one item of the queue, so it fetches itself: a call of `fetchMain` here waits for this item and never ends.
    await this.#serial(repoPath, async () => {
      await this.must(repoPath, ['fetch', '--no-tags', 'origin', `+refs/heads/main:${MAIN_REF}`]);
      const mainSha = (await this.must(repoPath, ['rev-parse', MAIN_REF])).trim();
      const id = `publish-${file.branch.replace(/[^\w.-]/g, '-')}`;
      const trees = await this.#treesFolder(repoPath);
      const dir = join(trees, id);
      await this.#sweep(repoPath, trees);
      await this.remove(repoPath, id);
      try {
        const add = await this.#add(repoPath, trees, dir, mainSha);
        if (add.exitCode !== 0) throw new GateWorkspaceError(`git worktree failed: ${textOf(add)}`, add.exitCode, add.stderr);
        const target = join(dir, file.path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, file.text);
        await this.must(dir, ['add', '--', file.path]);
        await this.must(dir, ['commit', '-q', '-m', file.message]);
        // A retry starts from a newer `main`, so the commit of the first try is not an ancestor. `--force` replaces only this branch.
        await this.must(dir, ['push', '--force', 'origin', `HEAD:refs/heads/${file.branch}`]);
      } finally {
        await this.remove(repoPath, id);
      }
    });
  }

  async remove(repoPath: string, jobId: string): Promise<void> {
    const trees = await this.#treesFolder(repoPath);
    await this.#drop(repoPath, trees, join(trees, jobId));
  }
}
