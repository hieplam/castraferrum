# ADR 0009: Bun is the package manager, the runtime and the only way into the commands

- Status: accepted (2026-12-25). The owner asked for it, with a measurement before and after.

## Context

The repository used npm to install and Node with `tsx` to run its TypeScript. A command started in one of three ways: a script of
npm, `npx`, or `node` with the path of a file. The owner wants one main package manager and one entry, and fast starts.

Bun does not compile to machine code ahead of time. It turns TypeScript into JavaScript very fast and runs that on JavaScriptCore,
which has bytecode and a JIT as V8 has; `bun build --compile` packs the same JavaScript with the runtime in one file. So the gain
is in starts and installs, and it had to be measured.

## Decision

1. **One entry.** `bun ci` installs from `bun.lock`, `bun start` starts the console, `bun run <script>` runs a script of
   `package.json` and `bun scripts/<file>` a tool. `tsx` and `package-lock.json` are gone. `devEngines` makes `npm` and `npx` stop
   with `EBADDEVENGINES`. Rejected: Bun as installer only, with Node as runtime. That keeps two programs and most of the start time.
2. **Tools run on Bun by name.** A script says `bun --bun vitest`, because `bunx vitest` and `bun run vitest` follow the first line
   of the tool and run on Node when Node is installed. `tests/support/require-bun.ts` stops Vitest and Playwright on Node.
3. **No `[run] bun = true` in `bunfig.toml`.** It puts a `node` that is Bun on `PATH`, and the console gives its `PATH` to the agents
   and the commands of every other repository. For the same reason `start` is `bun server/main.ts` with no `--bun`.
4. **`env = false`.** Bun reads `.env` by itself and expands each `$`, which would change a password. The console reads the file as
   text. `bunfig.toml` counts only in the working folder, so an MCP client starts the server with `bun --no-env-file`: without the
   flag the `.env` of the other repository would reach it.
5. **`auto = "disable"`.** Bun would otherwise download a package that is missing while a script runs, in its newest version.
6. **Flags are arguments.** `bun start --port=7170` hands the flag over as it is, so the `npm_config_*` variables are no longer read.
7. **A managed repository may still use npm.** The commands of its goal files and of its gate are its own.

## Measurement

Medians on AMD Ryzen 7 9700X 8-Core Processor, 16 threads, linux, 2026-12-25, in `scripts/toolchain-speed.json`. Before: npm 11.21.3, Node v26.15.0, tsx. After: Bun 1.5.0. The two
sides took turns, on a machine that also ran other jobs.

| What | npm and Node (ms) | Bun (ms) | Times faster |
|---|---|---|---|
| Install, empty cache | 4111 | 2789 | 1.47 |
| Install, warm cache | 2396 | 97 | 24.70 |
| `start --help`, command to output | 366 | 127 | 2.88 |
| MCP server, start to first answer | 102 | 31 | 3.29 |
| Console, start to `/api/health` 200 | 388 | 202 | 1.92 |
| Language scan of the whole history | 5624 | 2631 | 2.14 |
| `typecheck` | 6335 | 6179 | 1.03 |
| `arch` | 856 | 616 | 1.39 |
| `build` | 294 | 214 | 1.37 |
| `test:unit` | 25656 | 25430 | 1.01 |
| `test:contract` | 2872 | 2840 | 1.01 |
| `test:api` (one run) | 133132 | 100394 | 1.33 |

The starts and the installs gain. `typecheck`, `test:unit` and `test:contract` do not: their time is the work of the TypeScript
compiler and the tests, not the start of a program.

Two ratchets hold it. `toolchain.maxNodeCalls` in `scripts/ratchets.json` is 0: `bun run ratchets` fails on a live file that calls
npm, `npx` or `tsx`, or that starts a script with `node`. The `speed` limits lie between the two columns: `bun run bench:toolchain --check` fails above
them, and `bun run ratchets --base main` refuses a higher limit. `verify` and CI do not measure time, because a slower or busy
machine proves nothing.

## Consequences

- Each machine that runs the console or its MCP server needs Bun 1.5.0 or newer. An MCP registration that says
  `node .../mcp.mjs` gets an error that names the new command.
- A test server sits behind a small TCP proxy that keeps its port over a restart. The old helper handed an open port to a child
  process, which Bun cannot do.
- An error of `fetch` or `spawn` carries its code in `code`; the text of Bun does not always name it.
- Some text keeps npm on purpose: the sources of the approved design preview, whose hash the owner approved, the sample prompts,
  and the plans and specs that record past work.
