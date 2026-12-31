# ADR 0010: the command `castra` runs the newest release

- Status: accepted (2026-12-31). The owner asked for an installed command that always runs the newest build, and for a `bun start` that
  never shows an old one.

## Context

`bun start` served `dist/web` as it was. After a pull without `bun run build` the server was new and the page was old, so a fixed
defect still showed. A release on GitHub was a tag and a changelog with no file, so running the console needed a checkout.

## Decision

1. **`bun start` builds the UI first** (`scripts/start.mjs`), then runs the server in the same process. A failed build starts nothing.
   Rejected: a warning about an old build, which leaves the work to the reader; and a build in `server/main.ts`, which an installed
   release cannot do, because it has no Vite.
2. **Each release holds a package.** The job `package` of `release-please.yml` builds the UI, writes `castraferrum.tgz`, `castra.mjs` and
   `install.sh` (`scripts/package-release.mjs`), starts the package once with `--help` and attaches the three files. The archive has no
   `node_modules`: Claude Code comes as a program for each platform, so the installer takes the packages from `bun.lock`. Rejected:
   `bun build --compile`, for the same reason.
3. **`castra` updates, then starts.** It reads the newest tag from the redirect of `releases/latest` (the API of GitHub allows 60 calls an
   hour), installs that release into a folder of its own and runs it. When any step fails, it says why and starts the version that is
   here, so a start needs no network. It never replaces a console that runs: the update counts from the next start.
4. **Settings and Postgres live outside the versions.** `.env`, `compose.yml` and `pg-init` are in `CASTRA_HOME`. An existing container is
   started and never made again, because it can belong to a checkout. `castra` and `bun start` use the same database, so they show the
   same loops, and the single-server lock lets only one of them run.
5. **The launcher is a part of the release**, so it updates itself. The file on the `PATH` only finds the current version.

## Consequences

- `castra` runs the newest code of this repository with no question. Whoever can publish a release here can run code on each machine that
  uses it, so the rule for pull requests from a fork (`CLAUDE.md`) protects those machines too.
- A new release has no package for the few minutes that the job takes. `castra` says so and starts the version that is here.
- Linux and macOS only. Windows runs the console from a checkout.
