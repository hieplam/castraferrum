# ADR 0007: the gate trees live in `.worktrees/.castraferrum-gate` of the repository

- Status: accepted (2026-12-20). Issue [#539](https://github.com/hieplam/castraferrum/issues/539); it blocks hieplam/agent-plugins#152. The coordinator of epic
  hieplam/agent-plugins#124 chose way 1 of the issue under the standing rules of that epic.

## Context

The gate (and the goal service, and `publishFile` of a goal card) works in a detached git worktree of the repository.
`GitGateWorkspace` made these trees in the temporary folder: `<tmp>/castraferrum-gate/<job id>`.

The owner's rule puts every worktree in `<repo root>/.worktrees/<branch-name>`. On the owner's machine a git shim, first
on `PATH`, enforces it: `git worktree add` and `git worktree move` into any other folder exit with code 1. A detached
tree has no branch name, so the shim accepts any folder under `<repo root>/.worktrees/` for it. So on that machine the
gate could not prepare a single job, the goal service could not run a manifest, and 82 unit tests were red.

Two ways were open: the console moves its trees, or the shim lets a detached tree in the temporary folder pass. The
shim carries a rule of the owner, and an agent does not loosen it.

## Decision

1. **Folder.** A gate tree is `<repo root>/.worktrees/.castraferrum-gate/<job id>`. `<repo root>` is the main worktree,
   the first one that `git worktree list` gives (the folder that the shim checks), so a repository registered by a
   linked worktree gets its trees in the same place. No branch name may start with a dot, so no worktree of a branch
   can ever be this folder.
2. **Ignore rule in `info/exclude`, not in `.gitignore`.** Before it adds a tree, the gate asks
   `git check-ignore` whether the trees are ignored already (by `.gitignore`, `info/exclude` or the global ignore
   file). If they are not, it appends `/.worktrees/.castraferrum-gate/` to `.git/info/exclude`, once. That file is
   never committed and never shows in `git status`, so a repository with no `.worktrees` folder and no ignore rule
   stays clean, and `git add -A` in the checkout cannot take a tree. A line in `.gitignore` would be a change to a
   tracked file of the owner, so the gate never writes there. This repository also ignores `.worktrees/` in its own
   `.gitignore`, because its people keep their lanes there.
3. **Lock with the process id.** A tree is added with `--lock --reason "castraferrum gate, pid <pid>"`.
   `git worktree prune` then never takes a tree while its job runs.
4. **Clean-up.** `remove` unlocks the tree, removes it and its folder, prunes, and then removes
   `.castraferrum-gate` and `.worktrees` when they are empty, so a repository that had no `.worktrees` folder has
   none after the job. A crash leaves a locked tree. The next `prepare` or `publishFile` on that repository removes
   each gate tree whose lock names a process that no longer runs, or that has no lock. `scripts/worktree-sweep.mjs`
   does the same for this repository when a session starts and after each `git pull`. A tree of a running console,
   and a tree that a person locked with another reason, stay.

## Consequences

- The console needs no folder of its own any more: `GitGateWorkspace` takes only a command runner.
- A command of a job runs inside the repository folder. A tool that looks up the folder tree (Node's module lookup,
  a config search) can find a file of the main checkout above the tree. The gate runs the `setup` lines of
  `goals/gate.json` in the tree first, so a project that installs its packages there does not reach the packages of
  the checkout.
- `scripts/worktree-sweep.mjs` also knows the lanes in `.worktrees/<branch>`: the lane databases are named after the
  last part of that folder, as they were after the part behind `<main folder>-`.
- Two consoles on the same repository see each other's trees as live while both run, and neither removes the tree of
  the other.
