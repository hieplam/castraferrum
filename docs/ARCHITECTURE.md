# Castraferrum - architecture

Castraferrum is a local web UI that runs and watches many agent loops. A loop is a prompt plus a cron schedule
plus a repository; each time it fires, one fresh Claude Code session starts in that repository (see
[ADR 0001](adr/0001-fresh-session-per-tick.md)). This document explains how the code is layered, how a run
flows through it, what is stored, and how it is tested. The use cases are in [USE-CASES.md](USE-CASES.md) and
the HTTP surface is in [API.md](API.md).

## The picture

```mermaid
flowchart TB
  subgraph WEB["Browser - React + Vite"]
    P[pages] --> F[features] --> D["data (TanStack Query)"] --> AI["api: LoopsApi / LiveEvents interfaces"]
  end
  AI -- "HTTP JSON + SSE" --> H
  subgraph SRV["Bun - one process"]
    H["http/ - Fastify routes + SSE"] --> S
    T["scheduler/ - 1 second ticker"] --> S
    S["services/ - Loop, Run, Scheduling, Probe, Recovery, Live, Transcript"] --> PO
    PO["ports/ - interfaces: repositories, executor, clock, event bus, id, transcript source, folder browser"]
    AD["adapters/ - Postgres, executors, clock, in-process bus, filesystem, process, transcripts"] -. implements .-> PO
    M["main.ts + compose.ts - composition root, the only place that wires interfaces to implementations"]
  end
  AD --> PG[("PostgreSQL - Docker")]
```

Solid arrows are calls and only point downwards. No layer calls the layer above it; data goes up only as return
values (even streams: a service pulls events from an executor with an `AsyncIterable`, it never hands the
executor a callback to call back).

### The full flow

This diagram shows the components that take part in one run. Each number on an arrow is a step in this list:

```mermaid
flowchart TB
  ui["Browser: React UI<br/>web/"]

  subgraph node["Bun server, one process on 127.0.0.1:7070"]
    http["HTTP API<br/>server/http/ (Fastify)"]
    ticker["Ticker, runs every 1 second<br/>server/scheduler/"]
    loopsvc["LoopService<br/>Start, Stop, edit"]
    sched["SchedulingService<br/>finds the loops that are due"]
    run["RunService<br/>controls one run from start to finish"]
    executor["ClaudeAgentExecutor<br/>server/adapters/executors/claude/"]
    bus["In-process event bus"]
    streams["LiveService, TranscriptService<br/>SSE streams through server/http/"]
  end

  db[("PostgreSQL in Docker<br/>loops, runs, logs, next_run_at")]

  subgraph machine["Same machine, with the Claude Code login"]
    session["Claude Code session<br/>one per run, cwd is the repository"]
    repo[/"Registered repository"/]
    jsonl[/"Session file<br/>~/.claude/projects/*/*.jsonl"/]
  end

  ui -- "1. create, Start" --> http
  http --> loopsvc
  ticker -- "2. every second" --> sched
  loopsvc -- "1. first run" --> run
  sched -- "2. run of a due loop" --> run
  run -- "3. insert the run<br/>5. store logs and result" --> db
  run -- "4. execute()" --> executor
  executor -- "4. Agent SDK" --> session
  session -- "edits, commits" --> repo
  session -- "writes" --> jsonl
  run -- "5. publish" --> bus
  bus -- "5" --> streams
  jsonl -- "6. follow the file" --> streams
  streams -- "5, 6. SSE" --> ui
```

1. The engineer creates a loop in the UI and presses Start. `LoopService` opens an execution (one Start-to-Stop
   span) and starts the first run.
2. Every second, the ticker calls `SchedulingService`. `SchedulingService` reads `next_run_at` from PostgreSQL,
   moves it forward and asks `RunService` for a run of each loop that is due.
3. `RunService` inserts the run. A database trigger rejects the insert when the loop is at `max_concurrent`, and
   `RunService` then records a `skipped` run. PostgreSQL holds this rule, so two ticks cannot both start a run.
4. `ClaudeAgentExecutor` starts Claude Code through the Agent SDK. The session works in the registered repository
   with the Claude Code login of the machine. The run ends when Claude Code exits.
5. `RunService` stores each log line and the final result in PostgreSQL and publishes an event for each change.
   `LiveService` sends those events to the browser over Server-Sent Events (SSE).
6. Claude Code writes its own session file. `TranscriptService` reads that file and streams it to the UI, so
   PostgreSQL holds no copy of the transcript.

## Technology

| Part | Choice | Why |
|---|---|---|
| Runtime and package manager | Bun, plain process, no container for the app ([ADR 0009](adr/0009-bun-is-the-only-toolchain.md)) | The executor must reach the host's repositories and the Claude Code login; one program installs, runs TypeScript with no build step and starts every command |
| HTTP | Fastify 5 + TypeScript | `app.inject()` tests routes without a port |
| Validation and shared types | zod + `fastify-type-provider-zod` | One schema validates requests, encodes responses and types the UI (`shared/contracts`) |
| Database | PostgreSQL in Docker | Constraints (partial unique indexes, CHECK, a trigger) hold the invariants inside the database |
| DB access | Drizzle ORM + drizzle-kit | Schema in TypeScript, generated SQL migrations applied at startup; sits behind repository interfaces |
| Scheduling | Own 1 second ticker + `loops.next_run_at`; `croner` only as the pure "next run" function | Overlap protection in the database, tests with a fake clock, state visible with `SELECT` |
| Schedule sentences | Hand-written for the five builder shapes; `cronstrue` for the Advanced shape | Wording stays under our control |
| i18n | Hand-written `shared/i18n/en.ts` and `vi.ts` ([ADR 0003](adr/0003-hand-written-i18n.md)) | Two fixed languages do not need a library |
| Realtime | Server-Sent Events | One direction is enough; the browser reconnects by itself |
| UI | React 19, Vite, React Router, TanStack Query; CSS from `design/ds/tokens.css` and `design/ds/components.css` (the design system, `design/ds/SYSTEM.md`) | SSE events only invalidate the query cache; reusing the design system's CSS as it is makes the app match the approved preview pixel for pixel |
| Tests | Vitest, Playwright, dependency-cruiser | See "Testing" below |
| Not used | queue, Redis, DI container, monorepo tool, microservices | One process plus Postgres is enough |

Postgres 18 mounts its volume at `/var/lib/postgresql` (not `/data` as in 17 and below). The test database
`loops_test` is created by `pg-init/` the first time the volume is initialised. Versions are pinned in
`package.json` and `bun.lock`; upgrading is one pull request with `bun run verify` green. Notable pins:
TypeScript stays on 6.x because dependency-cruiser reads `import type` through the TypeScript JS API, which
TypeScript 7 does not ship.

## Layers and the dependency rule

| Folder | Role | May import | Must not import |
|---|---|---|---|
| `shared/domain/` | types and pure rules: schedule (cron to builder, sentence, next runs), run state transitions, figures, domain errors | `shared/i18n` (plain text), pure libraries (croner, cronstrue) | every other folder |
| `shared/contracts/` | zod schemas of requests, responses, events, error codes | `shared/domain`, zod | `server/`, `web/` |
| `shared/i18n/` | UI texts | itself | everything else |
| `server/ports/` | interfaces a service needs: repositories, executor, clock, event bus, id, active-run registry, DB probe, transcript source, folder browser | `shared/domain` | services, http, adapters, other libraries |
| `server/services/` | use cases; every service is an interface plus a `Default...` class | `shared/domain`, `server/ports` | http, scheduler, adapters, `fastify`, `drizzle-orm`, `pg`, Node modules (go through a port) |
| `server/adapters/` | implementations of the ports: `postgres/`, `memory/` (test double), `executors/` (`claude/` is the only place that imports the Agent SDK; `command/` runs one command with no session), `fs/`, `process/` (runs a command with no shell), `transcripts/claude-jsonl/`, `crypto/` (tokens and constant-time compares on Node `crypto`), clock, event bus, ids, active runs | ports, shared, libraries | services, http |
| `server/http/`, `server/scheduler/` | entry layer: take a request or a tick, call a service through its interface, map domain to DTO and errors to HTTP codes | `shared/*`, interfaces in `server/services/contracts.ts` | adapters, ports, `Default...` classes |
| `server/main.ts`, `compose.ts`, `config.ts` | composition root and process (port, signals); environment | everything except `web/` | nobody imports `main.ts` |
| `mcp/` | the MCP server that an agent client starts in another repository (`scripts/mcp.mjs`, [ADR 0008](adr/0008-mcp-server-for-other-repositories.md)): a client of the HTTP API | `shared/*`, zod, Node modules | `server/`, `web/`, server libraries |

Inside the service layer the direction is also one way: `LoopService` and `SchedulingService` call
`RunService`; `RunService` calls no service. Classes only know each other through the interfaces in
`contracts.ts`. There are no cycles anywhere.

`bun run arch` enforces the table with dependency-cruiser (mostly as allow-lists, so an unlisted npm package is a
violation too) plus `no-circular`. A rule that cannot be expressed as an import ("only `web/api/` may touch the
network") is a text scan in `scripts/arch-lib.mjs`. The folder `tests/arch-fixtures/` mimics the real tree with at
least one deliberately violating file per rule, each marked with a comment naming the rule; `bun run arch` prints
`dependency-cruiser: N violations` (must be 0) and `arch-fixtures: k/k violations caught`, and fails when a
declared violation is not caught, when an unexpected one appears, or when a rule has no violating file.
See [ADR 0002](adr/0002-ports-and-adapters.md) for the reasoning.

### Browser side

| Folder | Role | Must not import |
|---|---|---|
| `web/ui/` | design system: `web/ui/kit/` imports the two CSS files of `design/ds/` directly and holds thin React wrappers around the exact CSS classes; `web/ui/toast.tsx` holds the toast; knows no business logic and no i18n | every other `web/` folder |
| `web/prefs/` | language and light/dark (provider, `useT()`, localStorage, `data-theme` and `lang` on `<html>`), number and duration formatting | anything outside itself except `shared/i18n` and `shared/domain` |
| `web/app/` | app frame: router, frame, top navigation, tab bar, status banner | - |
| `web/api/` | `LoopsApi` and `LiveEvents` interfaces with the HTTP and SSE implementations; only shared contract types | `ui`, `data`, `features`, `pages` |
| `web/data/` | TanStack Query hooks and the live-event to cache bridge | `pages`, `features`, concrete `http-*` / `sse-*` files |
| `web/features/` | business components: loop table, form with schedule builder, detail screens, transcript | `pages`, concrete api files, direct `fetch` |
| `web/pages/` | features assembled per route | `web/api/*` |

Every `web/` folder is barred from `server/` and server libraries; nothing outside `web/api/` touches the
network. Component tests plug `FakeLoopsApi` and `FakeLiveEvents` into the same providers instead of mocking
`fetch`.

## Interfaces

### Services (what the entry layer calls, `server/services/contracts.ts`)

- `LoopService`: `list`, `get`, `create` (always Stopped), `update` (with `version`), `start`, `stop`,
  `duplicate`, `archive`, `restore`, `listExecutions`, `getExecution`, `executors`.
- `RunService`: `startFirst`, `startScheduled` (busy gives a skipped run), `startClaimed`, `resumeHeld`, `cancel`, `expireOverdue`, `get`,
  `listByLoop`, `logs`.
- `HoldService`: `tick()`, which the background ticker calls each second. It closes the holds that ended and resumes the
  held runs. It calls `RunService` and no other service.
- `ProbeService`: `get`, `save`, `remove` for the settings of a loop's probe, and `tick()`, which the background
  ticker calls every second.
- `SchedulingService.tick()` is called every second; `RecoveryService.recover()` once at startup;
  `HealthService.check()`; `LiveService` (`events`, `runLogs` as async iterables); `TranscriptService`
  (`page`, `follow`).
- `AuthService` (sign-in, remote-access spec D3 to D6): `login` (under the attempt limit), `session(token)`, `status`,
  `logout`, `clientKey`. `required` is false when the console starts without credentials.
- `SettingsService`: `terminal()` and `saveTerminal(input)`, the console-wide terminal setting.
- `TerminalService.open(runId)` opens the session of an ended run in the terminal app of the settings, on the machine of the console
  (see "Open a session in a terminal").
- Further services cover repos and the folder browser.

### Ports (what services call, `server/ports/`)

Repositories (`LoopRepository`, `ExecutionRepository`, `RunRepository`, `RunLogRepository`,
`HeartbeatRepository`, `RepoRepository`, `LoopProbeRepository`, `ClaimRepository`, `SettingsRepository`), `Clock`, `IdGenerator`, `DbProbe`,
`DirectoryProbe`, `FolderBrowser`, `ActiveRunRegistry`, `EventPublisher` and `EventSource`, `TranscriptSource`,
`SessionStore` (the signed-in sessions; `adapters/memory/session-store.ts`), `Secrets` (random session tokens and the
constant-time compare; `adapters/crypto/`), `CommandRunner` (runs a command with no shell, and kills a hung command with its whole process tree),
`ClaimGateway` (runs the claim and release commands of a probe row, `adapters/claims/`), `TunnelRunner` and
`TunnelStatus` (the `cloudflared` child process and its state; `adapters/tunnel/cloudflared-runner.ts`), `TerminalLauncher`
(finds the terminal apps of the machine and starts one; `adapters/terminal/`), and `LoopExecutor`.

Rules every repository follows (held by the contract tests):

- Ids are issued by the service (`IdGenerator`), never by the repository, so tests build deterministic data.
- `open` of an execution is one transaction: bump the counter, set the loop active, insert the execution; a
  violation of the one-open-execution index rolls back and returns `already_active`.
- `version` changes only on a configuration edit (and archive/restore). Start, Stop, the ticker's
  `advanceNextRun` and recovery do not change it, so they never raise a false edit conflict.
- `finish` only changes a run that is still `running`; whoever finishes first wins.
- The in-memory double enforces the same named constraints as Postgres, so service tests trust it.

### The executor contract

An executor is `{ kind, describe(), execute(input, signal) }` where `execute` returns an async iterable of
events: `session`, `log` and one final `result` or `usage_limit`. Every implementation passes the same suite
(`tests/contract/executor.contract.ts`):

- exactly one `session` before any other event (the Agent SDK reports it in the `system` init message, so a
  cancelled or timed-out run still has a session id);
- then zero or more `log` events, then exactly one `result` or `usage_limit`, or a thrown error;
- never throw synchronously (a bad configuration only fails on iteration);
- when the signal aborts (even before the call) the iterable ends within `describe().cancelWithinMs` and emits
  no `result` after the abort;
- one session id per run; no database access; no knowledge of services.

The one exception to "session first": a run that fails before the agent starts (the repo directory is
missing) emits an error `log` and a failed `result` without a session. A `usage_limit` before any message that
holds an id has no session either. The two `usage_limit` cases of the suite run on mock and on the fake `query`,
not on real Claude, because no agent can force a limit.

The command executor (below) is outside this suite, because it starts no session by design and the suite
demands one first. Its own test file, `server/adapters/executors/command/command-executor.test.ts`, holds the
other rules of the contract on real child processes: never throw synchronously, zero or more `log` events and
one final `result`, and an abort that ends the iterable within `cancelWithinMs` with no `result`.

## Composition root

`compose.ts` exports `composeServer(options)`, the only function that connects interfaces to implementations.
`main.ts` reads configuration, calls it, listens on the port and handles shutdown. API tests call
`composeServer` too, so they run the real wiring and there is no second hand-wired copy. No DI framework: one
file shows every wire.

Startup order: open the database and apply migrations; take the instance lock (a Postgres advisory lock on a
dedicated connection, one database - one server); build the clock, bus, repositories, executors, services; run
recovery (before the ticker and before HTTP); build the HTTP app; then `startTicker()` and `listen`; then, with
`--cloudflare`, `startTunnel()`.
`startTicker()` starts the schedule ticker and the background ticker. The array `background` in `compose.ts`
lists the services of the background ticker.

An accepted goal card becomes a goal in `DefaultGoalCardStarter` (`server/services/goal-card-starter.ts`). It opens the epic, publishes the
manifest on the branch `goal/card-<issue>` and opens its pull request, then makes the loop with the probe of `epic.mjs`. With `repo_gate.enabled`
it queues the pull request last. Each step stores its result on the row before the next step, so a retry after a throw makes no second epic, pull
request or loop. The manifest reaches `main` only through that pull request: `goals/**` is guarded, so a gate job ends at `needs_ratification`.
`LOOPS_EPIC_SCRIPT` replaces the path of `epic.mjs`, and the default is the script of the epic-loop skill.

The goal check is not in this repository. A goal manifest (`goals/<name>.json` with an `epic`) has one format and one implementation: the
command `goals` of the same `epic.mjs` (`references/goal-manifest.md` of the epic-loop skill, in the repository agent-plugins). After a merge, and
for the nightly rows, `DefaultGoalService` (`server/services/goal-service.ts`) runs `node "<epic.mjs>" goals <manifest> --json --cadence <name>` in
a worktree of `main` and reads the one line that it prints. Every tree of the gate, the goal service and `publishFile` is a locked, detached worktree in
`.worktrees/.castraferrum-gate/` of the repository, ignored through `.git/info/exclude` ([ADR 0007](adr/0007-gate-trees-in-the-worktrees-folder.md)). By hand, in the root of the repository: `node "<epic.mjs>" goals goals/<name>.json`.
With an `epic.mjs` that has no command `goals`, the goal number does not move, and the report of the gate tick names the line that failed.
`tests/api/goal-contract.test.ts` holds the contract: it runs the real script on the fixture `both-expect-kinds.json` of epic-loop, and the rows
that the service stores must equal the committed result. That test needs the real script and never skips
(`tests/support/epic-script.ts` lists where it looks). The other tests run a test double, `tests/support/fake-epic.mjs`.
`tests/tools/goal-check-gone.test.ts` fails when a `scripts/goal-check.mjs` comes back.

Graceful shutdown: stop the tunnel first (no request arrives through it after that), stop the tickers (wait for the running ticks; a hung probe adds at most its 30 second limit
and the 1 second kill grace), `app.close()` (a `preClose` hook aborts every
SSE stream, otherwise Fastify waits forever), abort every running run **without writing a result**, wait for
them to settle, write a last heartbeat, release the lock, close the database. Runs left `running` are handled by
the next startup exactly like a crash, only with an `endedAt` equal to the real shutdown time. Windows has no
real signal for a child process, so a parent opens an IPC channel and sends `{ type: 'shutdown' }`; Ctrl+C in a
console is SIGINT.

## Main flows

### Start and Stop

```
start(id):  executions.open(id, now, nextRunAt = nextRunAfter(cron, tz, now))   // one transaction
            runService.startFirst(id, execution.id)                             // first run begins now
stop(id):   executions.close(id, 'stopped', now)                                // one transaction, loop -> stopped
            for each running run: runService.cancel(run.id, 'cancelled')        // database changes immediately
            // close first, cancel second: a tick that sneaks in can no longer advance next_run_at
```

### The tick (every second, `SchedulingService.tick`)

```
every 10 seconds: heartbeat.beat(now)                  // so recovery can tell when the server stopped
runService.expireOverdue()                             // runs past deadline_at are cancelled as timed_out
for loop in loops.findDue(now, 50):
    next = nextRunAfter(loop.cron, loop.timezone, now) // computed from NOW: a laptop waking up runs once, no backlog
    if !loops.advanceNextRun(loop.id, loop.nextRunAt, next): continue   // compare-and-set; edited or stopped meanwhile
    runService.startScheduled(loop.id, loop.openExecutionId, loop.nextRunAt)
```

A run's deadline (`deadline_at = started_at + timeoutSec`) lives in the database and is checked on the tick;
there is no `setTimeout`, so winding the test clock forward is enough to time a run out.

### The probe tick (every second, `ProbeService.tick`)

A loop with a row in `loop_probes` is a probe loop ([ADR 0004](adr/0004-console-owns-the-goal-life-cycle.md)).
Start gives it `next_run_at` null and no first run, so `findDue` skips it. A loop with no row is not changed.

```
if the previous tick has not finished: return           // no overlap
for each open run_claims row whose run is neither running nor held:  // also of a stopped loop; a row with no run counts
    release (a failed command keeps the row, next try 60 s later), then close
for each loop_probes row, at the same time, each caught alone:
    skip a loop that is not active, or is archived
    skip a loop in an open plan-window hold             // no call; it stores the state `held` once, the last line stays
    skip until 60 s after last_probe_at, or until a run ended after last_probe_at
    skip a loop with no free lane                       // running + held runs >= max_concurrent
    commands.run({ argv, cwd: repo.path, timeoutMs: 30000 }), then parseProbeLine
    probes.record(state, lastLine, the tick's now)      // a run that ends during the call gives a new probe
    a wait or blocked line sends one notice, only when the stored line had another action or reason (decision 46)
    a failed probe sends one notice, only when the stored state was not probe_failed
    a hold line opens that hold
    a done line: finishGoal when no run of the loop lives (running or held), else nothing until the next probe
    for each task of a take, or the plan of a plan line (one task, kind plan, no claimGateway call), until the free lanes end:
        skip a task that lists a resource with an open hold
        claims.open                                     // `taken` goes to the next task
        claimGateway.claim                              // a refusal closes the row and goes to the next task
        runService.startClaimed                         // a skipped run gives an excused release and a close
```

`server/scheduler/background-ticker.ts` keeps one in-flight promise for each service, and a busy service skips a
beat. So a hung probe holds back its own service for at most 31 seconds, and it cannot hold back the schedule
tick, which has its own ticker. Exit 0 with a valid line sets the state of the action. A bad exit, a time-out or
a bad line sets `probe_failed`.

The order `open`, `claim`, run means that a claim on a task always has its row, so a claim cannot outlive its run. The
close reason is `run <status>[ <end word>]`. A release is excused for `interrupted`, `skipped`, a row with no run,
`RESOURCE_DOWN` and `USAGE_LIMIT`, because none of them is a failure of the task. Each release carries `--if-claimed`, because a plain
release reopens a closed issue. `RunService` writes the run-end signal of the final text to `end_result` and `end_pr`.

A `plan` line starts one run with a row of kind `plan`. The row holds the key of the plan and calls no `ClaimGateway`, so no label exists. The partial
unique index gives `taken` while a run of this key lives, also a held run. The run ends the row with a close only. The prompt of the run is the claimed
line, the line `Failing goal rows: G4, G5.`, a blank line and the loop prompt. A `done` line calls `LoopService.finishGoal`, which closes the execution with
`goal_met` and cancels nothing. With a running or held run, the state is `complete` and the loop closes on the first probe after the run ends. A `wait`,
`blocked` or `probe_failed` result sends a notice with the key `wait:<loop>:<reason>`, `blocked:<loop>:<reason>` or `probe_failed:<loop>`.

### Holds (every second, `HoldService.tick`)

A hold is a stop on a resource, with one row in `resource_holds` and at most one open row for each resource. So one root
cause gives one hold and one notice, however many runs report it. `openHold` in `server/services/hold-open.ts` is the
one place that opens a hold, because `RunService` cannot call `HoldService`.

A usage limit on a run with trigger `probe` opens `plan-window`, which stops every probe loop. The run becomes `held`: it
has no process, it keeps its session id, its claim, its lane and its slot, it has no deadline check, and it writes no
`run.finished`. A run with no session id cannot resume, so it fails with `end_result` `USAGE_LIMIT`, and its release is
excused. A loop with no probe writes `failed`, as it did before holds.

```
if the previous tick has not finished: return           // no overlap
for each open hold, each caught alone:
    plan-window with until: close at until + 60 s
    plan-window with no until:
        the trial is running: wait
        the trial has any status other than running or held: close
        each 30 minutes from checked_at ?? opened_at:
            no held run: close
            resume the oldest held run as the trial, write checked_at
    a named hold: close at until, or when the check of a probe `resources` entry exits 0, run each everySec
    a named hold with no check and no until: close 30 minutes after opened_at
no plan-window hold is open: resume every held run, oldest first over all loops
```

A resume sets `running` and a new `deadline_at`, adds 1 to `resume_count`, and calls the executor with `resumeSessionId`
and the resume message of spec 2.7. The env comes again from `runs.slot`. The cost of a resumed run replaces the stored
cost, because the session reports a cumulative cost. A limit with no cost keeps the stored cost. Stop cancels held runs
as well. Recovery makes them `interrupted` when their loop stops at a restart, and a loop with `restartPolicy`
`resume` keeps them held.

### One run (`RunService`)

```mermaid
sequenceDiagram
  participant E as entry layer (ticker / HTTP)
  participant R as RunService
  participant DB as RunRepository / RunLogRepository
  participant X as LoopExecutor
  participant B as EventPublisher
  E->>R: startScheduled(...) / startFirst(...)
  R->>DB: start(execution, snapshot of prompt + executor)
  alt database says busy (limit reached)
    R->>DB: recordSkipped("round #N still running")
    R->>B: run.skipped
  else started
    R->>B: run.started
    R-->>E: RunView (does not wait for the run)
    loop for await ev of X.execute(input, signal)
      R->>DB: session: setSession - log: append
      R->>B: run.log
    end
    R->>DB: finish(succeeded | failed | cancelled | timed_out)
    R->>B: run.finished
  end
```

- **Hand-over to the gate (decision 47).** A run does not wait for the gate. It writes `end_result` and `end_pr`, and the
  next probe tick reads them in the orphan step. A `succeeded` run with `PR_OPEN`, `repo_gate.enabled` and a link to a
  pull request of `repo_gate.github_repo` goes to `GateService.queue`, then `ClaimRepository.handOver`. From then on the
  gate owns the claim, and only its settle step ends the row. A throw or a null job id keeps the row with its run for a
  try 60 s later, and a restart between the two calls finds the live job again. Each other end, also `PR_OPEN` with the
  gate off or with a link to another repository, releases the claim as before. A `plan` row has no label, so it only
  closes. A take, a plan and a resume each read `getRepoGate`, and with the gate on the run gets `CASTRAFERRUM_GATE=1`
  and `gateGuard`. With the gate off, and in a loop with no probe, its input has neither key.
- **Cancellation writes the database first.** `cancel`, `stop` and `expireOverdue` signal the executor through
  `ActiveRunRegistry.abort`, but `RunService` immediately writes the log line and `finish(cancelled | timed_out)`
  without waiting for the executor. A late "done" from an executor that ignored the signal cannot overwrite it
  (`finish` is first-wins). Only the code path that really changed the run publishes `run.finished`.
- **Stop between tick and run:** the controller is registered right after `runs.start`, then the execution is
  checked; if it already closed, the run is cancelled at once without calling the executor.
- **Executor errors:** a failed `result` or a thrown error makes the run `failed` (with an error log line); an
  executor that ends without a result also fails; an unregistered executor kind fails. The loop and the
  execution are untouched.
- **Overlap protection is in the database.** A trigger takes a row lock on the loop and counts `running` runs;
  when the count reaches `loops.max_concurrent` the insert is rejected and the service records a `skipped` run.
  Two ticks, or a tick and the Start run, can never both win. A similar partial unique index allows only one
  open execution per loop.
- **A claimed run** (trigger `probe`, spec 2.7) holds the lowest free slot of its loop, from 0, and `runs.slot` stores it.
  Its env is `CASTRAFERRUM_SLOT` plus the `lane_env` of the probe with `{slot}` and `{port}` filled in. The executor
  spreads that env over its base env and then drops `ANTHROPIC_API_KEY`. The env is not stored. The prompt snapshot is the
  prompt line, a blank line, and the loop prompt. A run with no probe has no slot, no extra env and the plain prompt.
  - Prompt line: `[Castraferrum] The console claimed task <key> for this run (action <take or plan>). Do not run next or claim. Do this task only.`
  - Resume message: `[Castraferrum] The usage limit has reset. Continue the same task from where you stopped.`

### Startup recovery (`RecoveryService`, before the ticker and HTTP)

`t = heartbeat.last() ?? now`. The restart policy is per loop: `loops.restart_policy`, default `stop`. It is one field for a loop with
a probe and a loop with none: `restartPolicy` of the loop API and of the probe API read and write the same column.
A loop stays active only when it was active with an open execution and has `restartPolicy` `resume`.
Every `running` run of any loop becomes `interrupted` (its executor lived in the dead process), and so does every
`held` run of a loop that stops; the duration is measured up to `t`. Each loop that stops closes its open execution
as `server_down` at `max(t, startedAt)`, which is within 10 seconds of the real stop, and is set to Stopped. Then a
heartbeat is written. A kept loop keeps its open execution, its `next_run_at` and its `held` runs with their hold rows, so
the same session resumes after the reset. A stopped loop stays stopped for every policy. For each loop that stops,
running again is always a person pressing Start.

What starts the next work of a kept loop, with no HTTP call:

- **With a probe:** the first probe tick of a process treats each probe as due, because `last_probe_at` survives the restart.
- **With no probe:** the schedule tick, at `next_run_at`. The interrupted run is not started again. Marks that passed while the
  server was down give one run at the first tick, because the tick computes the next mark from now.

The execution of a kept loop stays open, and is not closed as `server_down` with a new one after it. An execution is one
Start-to-Stop span, and nobody pressed Stop or Start. The `interrupted` run in it shows the restart, and its elapsed time
includes the time the server was down.

### Parallel runs

`max_concurrent` (1 to 10) is the number of simultaneous `running` runs a loop may have. A tick at the limit is
skipped with the list of runs still going. Lowering the limit never cancels running runs; Stop cancels all.

## The command executor

`CommandExecutor` (kind `command`, `server/adapters/executors/command/`) runs one command per run, with no model
session (UC-43). Its config is `{ argv, timeoutSec? }`: an argv array, started with no shell (`spawn` with
`shell: false`) in the repo of the loop, in its own process group, with the environment of the console plus the
lane env of the run. A loop of this kind has no prompt (`describe().needsPrompt` is `false`, so the loop rules
take an empty one).

- It emits no `session` event, so the run has no session id, no transcript and no cost, and the `sessions`
  figure of the active period does not count it.
- Each output line is a `log` event (stdout `info`, stderr `warn`), at most 5 000 lines of at most 4 000
  characters a run; the lines after that are counted in one last line.
- The final `result` carries `exitCode` and, as `summary`, the last output line that is not empty. Exit code 0
  is `succeeded`. Any other code is `failed` with the error `Exit code <n>`. The run service stores the code in
  `runs.exit_code`.
- A command that cannot start (no such program) or that a signal from outside stopped is `failed` with no exit
  code. A repo folder that is gone gives `Repo does not exist: <path>`, as for Claude.
- `timeoutSec` of the config is the executor's own limit, in real seconds: past it the executor stops the
  command and reports the outcome `timed_out`, which the run service stores as the run status `timed_out`. The
  time limit of the loop still holds too, through the abort signal.
- A stop (Stop, the time limit of the loop, a shutdown) sends SIGTERM to the process group and SIGKILL one second
  later, so no child of the command is left behind. A console that is killed (no graceful shutdown) cannot stop
  the command: it runs to its end by itself, and recovery marks its run `interrupted` as for every running run. With `restartPolicy`
  `resume` the next cron run can then start beside it, so a command that must not overlap itself needs its own lock.

The other rules of a loop do not change: the schedule, `max_concurrent` and the skipped run when one is still
busy are those of the run service and the database trigger.

### A command loop that watches the CI

`scripts/ci-red-watch.mjs -R <owner/name>` is made for a loop of this kind: it uses no model, so a pass over a green
branch costs two `gh` calls and no token. The argv of the loop is `["bun", "<checkout>/scripts/ci-red-watch.mjs", "-R",
"<owner/name>"]`, with a cron such as `*/10 * * * *`.

- For each workflow it reads the newest finished run of the default branch. Only a run that a push or a schedule
  started counts, so no text of a pull request reaches an issue. A run that failed, timed out or could not start is red.
- A red run opens one issue with the label `ci-red`: the run, the commit, the failed jobs with their failed steps, and
  the last 150 lines of the failed log. The body holds `<!-- fingerprint:<hash> -->`, the hash of
  `shared/domain/fingerprint.ts` over the repository, the workflow and the failed jobs.
- An open issue with the same title or fingerprint gets one comment for each new red run, and nothing for a run that it
  names already. So a pass every 10 minutes writes once for each run.
- A closed issue with the same fingerprint is opened again when the red run began after the close. An issue that was
  closed as not planned stays closed, and so the owner can silence a failure.
- The title and the label are those of `.github/workflows/ci-red-issue.yml`, which opens the same issue from inside
  GitHub for the workflow `ci` of this repository. A repository with both gets one issue. The loop also serves a
  repository that has no such workflow, and each workflow of it.
- Only issues by the owner of the repository or by `app/github-actions` count; `tests/tools/ci-red-watch.test.ts`
  proves each rule against the fake `gh`.

The summary of the run is the last line: `{"v":1,"branch","red","created","updated","reopened","known","muted","waiting"}`.

## The Claude executor

`ClaudeAgentExecutor` (kind `claude`) wraps `query()` from the Agent SDK. Per run it uses the loop's repo as
`cwd`, the configured model and effort, the `claude_code` system prompt preset, full permissions, and the
environment minus `ANTHROPIC_API_KEY` (the login is used, not a key). It does not understand the agent's work:
it only logs lifecycle lines (start with session id, finish with state and cost) and records the final text as
the summary and the SDK's cost. Tool calls and thoughts stay in Claude Code's own transcript.

### The review tool profile

A process-review run uses the tool profile `review`. The run service reads it from the variable
`CASTRAFERRUM_TOOL_PROFILE` of the lane env: no variable or `full` gives a run exactly as before, `review` gives
`ExecutionInput.toolProfile = 'review'`, and any other word fails the run before the executor with
`Unknown tool profile "<value>"`. For `review` the Claude executor passes `tools: ['Read','Grep','Glob','Bash','Write']`
and adds one `PreToolUse` hook (matcher `.*`, after the merge guard entry if there is one). The hook calls
`checkReviewTool` (`shared/domain/review-guard.ts`) for every call, also in a subagent. `Write` is allowed only
inside `reports/process-review/` of the run folder. `Bash` is allowed only for `scripts/process-review.mjs`,
`scripts/process-file-issues.mjs` and `scripts/process-review-due.mjs`, with a value of `--out` inside that folder.
Every other tool, `mcp__*` too, is refused. A scratch folder cannot be the limit, because it holds no session
(issue 311): the hook is the only limit. Limit: a script on the allowed list is trusted, and a link inside the
folder that points outside is not resolved.

### A run ends when Claude Code exits, not at the first result

The first `result` message is not the end of a run. When the agent starts a background command and ends its
turn, Claude Code keeps the process alive, finishes the background task, wakes the agent with a notification and
runs another turn before it exits (measured up to 660 seconds). So the executor feeds the SDK a streaming input
(a queue of user messages, first the prompt), reads messages until the process exits on its own, and tracks the
set of background tasks from `system/background_tasks_changed` events (the `ambient` ones are ignored). It
closes the input only when it gets a successful `result` while that set is empty; a set that becomes empty while
idle schedules a 60 second settle timer that a new turn cancels.

If background tasks are still alive more than 30 minutes after the last result, the executor calls `stopTask` for
each (without awaiting it: `stopTask` hangs once the input is closed). Claude Code stops the tasks but does not
wake the agent, so the agent would never get a turn to tidy up. The executor therefore sends exactly one cleanup
message through the input, only after every `stopTask` finished and the agent is idle (if a new turn started
first, that turn is the cleanup turn). The wording, quoted verbatim by a unit test that re-reads this file, is:

> [Castraferrum] This run has waited for background tasks for more than 30 minutes since your last reply, so the
> console stopped these tasks: <description 1>, <description 2>. This is the last turn of the run: tidy up the
> unfinished work (record the state so the next run can continue), do not start new background tasks, then reply
> briefly with what you did.

From then on the input closes only at the `result` of the cleanup turn (the settle timer is gone); if that turn
starts new background tasks they are stopped first. Limits: the cleanup turn has 10 minutes from sending (or
from its own start when Claude Code woke the agent), and the process has 120 seconds after the input closes (or
after a `stopTask` that never finishes) before the abort controller kills it. The run still ends `failed` with
"Waited more than 30 minutes for background tasks - stopped: ...", while its summary and cost come from the
cleanup answer. The four time limits are constructor options so tests can shrink them.

### A usage limit ends a run with its own event

Three messages are triggers, each one alone and in any order, also from a subagent: `rate_limit_event` with
status `rejected`, an assistant message with `error: 'rate_limit'`, and an error `result` with the text
`You've hit your`. The statuses `allowed` and `allowed_warning` never stop a run. No stored run holds a
`rate_limit_event` or a `result`, so the design depends on none of them (evidence S1 in the goal-driven loop
plan).

After the first trigger the executor reads on until a `result`, the end of the stream, or `limitSettleMs`
(5 seconds), so a hung stream cannot hang a run. It merges what it saw, aborts the process, writes one
`Error · <message>` line and emits `usage_limit`. A limit is applied over a later `result` and over the
over-ceiling error. A `resetsAt` that is missing, not positive, or 1e11 or more (not epoch seconds) gives `null`.
`RunService` writes `failed` with the message for every loop.

`rate_limit_event` can come before `system/init`, so `session` comes from the first message that holds an id.
With `resumeSessionId` the executor sets the SDK option `resume`, sends the prompt as the head message and logs
`Resume round #N · session <id>`. The session id stays, and `total_cost_usd` does not restart at 0. So the cost
of a resumed run replaces the stored cost and is never added to it.

### The merge guard

`ExecutionInput.gateGuard` turns on a `PreToolUse` hook for the run (spec 2.15, decision 29). The hook has the
matcher `Bash|PowerShell|mcp__.*`. It reads `tool_name` and `tool_input.command` and calls `checkMergeCommand` in
`shared/domain/merge-guard.ts`. A refusal returns `permissionDecision: 'deny'` with a reason. Any other call
returns `{}`. With `gateGuard` off or absent, the executor passes no `hooks` key to the SDK, so a run works as it
did before. The run service sets `gateGuard` for a gated repository (K7). The console has no login, so a run on this
machine can reach `POST /api/gate/jobs/:id/ratify`. The rule `ratify` of the guard refuses that path.

The hook refuses on the text of the command and does not parse a shell. A nested form (`bash -c`, `xargs`,
`node -e`) gives the same result as the plain form. The check refuses `gh pr merge`, the REST merge and status
paths, a write to `check-runs`, the GraphQL merge mutations, `git push` to `main` or `master`, a `gh` call
that starts with `$`, and a few merge tools of an MCP server. The cost is a false refusal when a command only
names these words, for example in `git commit -m`. The reason text says: put the words in a file.

Limit: the hook reads only the text of the command. A script file that holds the merge (`bash m.sh`) passes the
hook, and so does an encoded command. Only the merge audit (K9) finds that merge. The epic accepts these two
layers (decision 1). `bypassPermissions` does not skip the hook, and the hook also fires in a subagent, whose
input carries `agent_id` and `agent_type` (evidence S2).

Facts measured on Claude Code 2.1.x with Agent SDK 0.3.x that this design depends on:

- `total_cost_usd` is cumulative across the turns of one `query()`; take the last value, do not add them.
- A transcript whose last two lines are `last-prompt` and `cost-state` belongs to a process that exited cleanly;
  a session closed mid-flight lacks them. Tests use this as an oracle.
- `session_state_changed idle` fires after every turn, even with background tasks alive, so it cannot signal the
  end of a run.
- `abort()` with a live background task makes the iterator throw "Operation aborted" about 7 seconds later and
  can leave the task's child processes alive on Windows; `stopTask` cleans the whole process tree.
- The SDK hooks `SessionStart` and `SessionEnd` do not fire in a one-shot `query()`.

## The MCP server

An agent session in another repository manages the loops of that repository through `bun scripts/mcp.mjs`
([ADR 0008](adr/0008-mcp-server-for-other-repositories.md)). It is a process of its own, started by the MCP client
(Claude Code) in the folder of that repository, and it reaches the console only over the HTTP API:

```mermaid
flowchart LR
  agent["Agent session<br/>cwd: another repository"] -- "MCP, JSON-RPC lines on stdio" --> mcp["scripts/mcp.mjs<br/>mcp/"]
  mcp -- "HTTP JSON, /api" --> http["Console<br/>server/http/"]
```

- `mcp/protocol.ts` is the wire protocol, written by hand: `initialize`, `ping`, `tools/list` and `tools/call`, one
  JSON-RPC message for each line. A failure of a tool is a result with `isError` and the text `<CODE>: <message>`, where
  the code is the one of the API; only an unknown tool or method is a protocol error. Nothing but protocol lines goes to
  stdout.
- `mcp/repo-root.ts` finds the repository: the main worktree of the working folder (`git worktree list`), or
  `CASTRAFERRUM_REPO`. `mcp/tools.ts` checks each loop id and run id against that repository before it calls the API,
  and answers `LOOP_NOT_IN_THIS_REPO` for any other one. `loop_create` registers the repository when it is new.
- `mcp/console-client.ts` calls `CASTRAFERRUM_URL` (default `http://127.0.0.1:<LOOPS_PORT or 7070>`). On a 401
  `UNAUTHENTICATED` it signs in once with `LOOPS_USERNAME` and `LOOPS_PASSWORD` and keeps the cookie in memory.
- `scripts/mcp.mjs` imports `tsx` from its own place, so the process starts in any folder with the packages of this checkout.
- `mcp/http.ts` is the second transport, Streamable HTTP with no stream and no session: `POST /mcp?repo=<absolute path>`
  with one JSON-RPC message answers 200 with one JSON message (202 with no body for a notification, 405 for GET and
  DELETE). `mcp/serve.ts` keeps one server for each repository that an address names. The listener binds `127.0.0.1` only
  and answers 403 to a Host or an Origin that is not a loopback name. `server/main.ts` starts it after `listen` when
  `--mcp-port` (`LOOPS_MCP_PORT`) is set, prints `MCP: <address>`, gives it the credentials of the console, and closes it
  first on shutdown; `bun scripts/mcp.mjs --http` starts the same listener as a process of its own. It is never on the
  port of the console, so the tunnel and the reverse proxy do not carry it.
- `tests/api/mcp-server.test.ts` plays the MCP client against a real process and the real server, and holds the exact
  tool list: a step that the console keeps for a person (ratify, the gate, a goal card, the settings) has no tool.

## Open a session in a terminal

A browser cannot start a program, so the server opens the terminal, on its own machine
([spec](specs/2026-10-22-open-in-terminal.md)). Anyone who can use the console can already make a loop run commands on
that machine, so this adds no new power.

**The settings store.** `SettingsRepository` (`get(key)`, `set(record)`) keeps console-wide settings in the key-value
table `console_settings`, with a Postgres and a memory adapter. The service that owns a key checks the shape of its
value. Today there is one key, `terminal`: `{ app, command, launcher }`. With nothing stored, `SettingsService` answers
with the first app found on the machine and `claude --resume {sessionId}`. A loop can replace the command (not the
app) with `resumeCommand` in its Claude executor config.

**`POST /api/runs/:id/terminal`** goes to `TerminalService.open`:

1. The run has ended and has a session id that is a UUID. A UUID cannot carry shell syntax, so the only free text in the
   command is what a person wrote.
2. The repo folder exists, and the chosen app is on the machine.
3. The command is the `resumeCommand` of the loop, else the command of the settings, with the session id filled in
   (`shared/domain/resume-command.ts`).
4. `TerminalLauncher.open({ app, cwd, command, launcher })` starts the terminal.

**The launcher.** `TerminalLauncher` has two methods: `detect()` lists the apps of the platform with `found`, and
`open(request)` starts one. `adapters/terminal/` holds:

- `detect.ts`: `PATH` on Windows and Linux, the application folders on macOS.
- `argv.ts`: the argv of each app, pinned by unit tests. The repo folder is always an argument of its own; only the two
  macOS apps put it in a line that a shell reads, and there it is quoted.
- `spawn-launcher.ts` (`SpawnTerminalLauncher`): spawns without a shell, detached, so that the window lives on without
  the console. `osascript` is awaited for at most 10 seconds, so that a refused Automation permission is reported.
- `hook-launcher.ts` (`HookTerminalLauncher`): the test seam `LOOPS_TERMINAL_LAUNCHER` (see "Testing").

A failure is a `TerminalError` with a reason (`notFound`, `automationDenied`, `exited`, `timeout`), which becomes
`TERMINAL_FAILED` (502).

## Transcript of a run

The UI shows what Claude did by tailing the JSONL file Claude Code itself writes
([ADR 0001](adr/0001-fresh-session-per-tick.md) explains why runs are separate sessions; the transcript is read,
never copied into Postgres).

### Claude Code transcript layout

- Location: `<CLAUDE_CONFIG_DIR or ~/.claude>/projects/<folder derived from cwd>/<session_id>.jsonl`. The folder
  name is not reproducible from the cwd: the same directory produced `...repo-atlas-...` from `claude -p` and
  `...repo-Atlas-...` from the SDK. So the file is found by scanning `projects/*` for the session id, and the
  location is cached in memory. Changing `CLAUDE_CONFIG_DIR` loses the login.
- A short 16 second run is about 41 lines and 400 KB, of which only four are conversation lines (`user` prompt,
  `assistant` tool use, `user` tool result, `assistant` text). The rest are internal types: `attachment` (lines up
  to 75 KB), `api-request-*`, `queue-operation`, `last-prompt`, `ai-title`, `system`, and `cost-state` at the end.
  Over 46 real files, `assistant` and `user` lines are about a third of all lines; the longest line was 1.77 MB.
- Each `thinking`, `tool_use` and `text` block is its own `assistant` line; the line's `type` key comes after
  `message`, so the type cannot be read by looking at the start of the line.
- Claude writes the file 0.1 to 0.7 seconds after it emits a message. `fs.watch` on Windows delivered 20 of 20
  appends with a 1 ms average delay; polling `stat` every 100 ms averaged 64 ms.
- Conversation entries are sparse near the end of big files: the last 256 KB of a 71 MB file held 3 entries, the
  last 4 MB held 36 to 75; parsing 4 MB takes 10 to 17 ms. The SDK's own `getSessionMessages` on that file took
  253 ms, grew RSS by 184 MB and returned 3 messages, so it is not used.
- **Empty thinking.** Most `thinking` blocks are `{"thinking":"","signature":"..."}`: text is empty, only the
  signature remains. Of 5072 thinking blocks on one machine only 833 (16 percent) had text, all from opus, fable
  or sonnet in interactive sessions; haiku had none, and none of 36 blocks from SDK loop runs. The UI shows a
  "Thinking" row with an explanatory note rather than hiding it.
- Subagent transcripts live at `<projectDir>/<session_id>/subagents/agent-<id>.jsonl` with a `.meta.json`.

### Reading and following

```
browser (one stream per tab)                  server                                   disk
GET /api/runs/:id/transcript?before=N  -> TranscriptService.page -> runs.findById -> sessionId
                                          -> TranscriptSource.locate(sessionId)  -> scan projects/*/<id>.jsonl (cached)
                                          -> readBack(ref, before, 50 entries / 4 MB) -> read backwards in 256 KB chunks
GET /api/runs/:id/transcript/stream (SSE) -> TranscriptService.follow
    1. subscribe to run.finished of this run         (subscribe BEFORE reading)
    2. no cursor: snapshot = readBack(null); with a cursor: skip the snapshot
    3. file not there yet: emit "missing", retry every 500 ms (run already done: missing + ended)
    4. TranscriptSource.follow(ref, end): fs.watch + 50 ms debounce + 500 ms stat   -> entries { entries, end }
    5. run.finished: wait 1 s, final readForward, emit ended { status }, close
```

- Pages are by entry count (at least 50) with a byte budget (4 MB); the cursor is a byte offset; the browser
  loads older pages as the user scrolls up and the DOM has no cap. A page never reads the whole file.
- The server sends text verbatim and untruncated; it only drops internal line kinds. Folding long tool results is
  the UI's job.
- Streams share no state: two tabs are two `follow` calls, each with its own watcher. Reconnecting sends
  `Last-Event-ID` = the byte offset of the last entry received.
- Transcript streams are aborted in `preClose` like log streams.
- Nothing about transcripts is stored in Postgres: no table, no column, no path.

## Folder browsing for repo registration

A browser cannot reveal the absolute path of a folder a user picks, so the server lists directories. The port
`FolderBrowser` has one real adapter (`NodeFolderBrowser`) that is the only place knowing path rules per
operating system: it takes the platform and a filesystem as injected values and uses `path.win32` or
`path.posix` accordingly. A `MemoryFolderFs` (an in-RAM machine: operating system, home, known folders, tree,
forbidden directories, symlinks) lets unit tests run the macOS and Linux rules on Windows and lets test mode
swap the whole machine.

- Windows: the real locations of Desktop, Documents and Downloads are asked once from PowerShell (a Known Folder
  can live inside OneDrive under a localised name); roots are the drive letters. Hidden or noisy entries are
  filtered (`$...`, `AppData`, old junctions such as `Application Data`, system folders at the drive root).
- macOS: roots are the boot volume and `/Volumes`; `~/Library` and Unix folders at `/` are filtered; a directory
  that exists but cannot be listed (TCC blocks Desktop, Documents, Downloads until allowed) answers 200 with
  `unreadable: denied`.
- Equality of two paths is case-insensitive on Windows and macOS. The UI never joins or splits paths itself; it
  uses `parent`, `crumbs` and `path` from the server.

## Persistence (PostgreSQL)

Tables (schema in `server/adapters/postgres/schema.ts`; `bun run db:generate` writes SQL to `server/adapters/postgres/migrations/`, which
is committed and applied at startup):

| Table | Holds | Key constraints |
|---|---|---|
| `repos` | registered repositories: id, name, path | unique lower(name); unique path (real path at registration) |
| `loops` | configuration, status, `next_run_at`, counters (`run_counter`, `execution_counter`), `version`, `max_concurrent`, `timeout_sec` (null = no limit), `restart_policy` (`stop` or `resume`), `archived_at` | unique live name; `archived_at` only when stopped; `next_run_at` only when active; FK to `repos` |
| `loop_executions` | one Start-to-Stop span: `seq`, `started_at`, `ended_at`, `end_reason` (`stopped`, `server_down` or `goal_met`) | unique (loop, seq); at most one open per loop |
| `runs` | one firing: `iteration`, `trigger` (`start`, `schedule` or `probe`), `status`, `skip_reason`, timestamps, `deadline_at`, `duration_ms`, prompt and executor snapshot, `summary`, `error`, `cost_usd`, `session_id`, `task_key`, `slot`, `end_result`, `end_pr`, `exit_code` (a `command` run), `resume_count` | trigger `runs_max_concurrent_per_loop` (lock the loop row, count `running`, reject at `max_concurrent`); unique (loop, iteration) |
| `run_logs` | lines of a run: `seq`, `at`, `level`, `message`, `data` | primary key (run, seq) |
| `resource_holds` | a stop on a resource: `resource`, `reason`, `opened_at`, `until` (null when the end is not known), `checked_at`, `closed_at`, `opened_by_run_id`, `trial_run_id` (no FK: a hold outlives its run) | primary key `id`; partial unique index: one open row for each `resource` |
| `run_claims` | the claim of a task for one run: `task_key`, `run_id` (no FK: the row comes before the run), `opened_at`, `closed_at`, `close_reason`, `kind` (`task`, or `plan` for a row with no label), `owner` (`run` or `gate`, decision 4), `gate_job_id` (set when the gate owns the row) | primary key `id`; FK to `loops` and to `gate_jobs`; partial unique index: one open row for each `loop_id` and `task_key`; a row has `gate_job_id` exactly when its owner is `gate` |
| `loop_probes` | the probe of a loop: argv commands (`command`, `claim`, `release`), `resources`, lane settings, `state`, `last_line`, `last_probe_at` | primary key `loop_id`; FK to `loops` |
| `goal_cards` | one row for each `goal-card` issue: `github_repo`, `issue_number`, `title`, `door` (`one-way` or `two-way`, the stored door), `card` (jsonb), `state` (`proposed`, `accepted`, `refused`, `started`), `start_after`, `changed`, `epic_number`, `pr_number`, `loop_id`, `created_at`, `decided_at` | one `proposed` row for each repository, one row for each issue; FK to `repos` (deleted with it) |
| `repo_gate` | the merge gate of a repository: `enabled` (default false: the gate is off until a person turns it on), `github_repo`, `check_command` (argv), `updated_at` | primary key `repo_id`; FK to `repos` (deleted with it) |
| `gate_jobs` | one PR head in the gate queue: `repo_id`, `pr_number`, `head_sha`, `task_key`, `state`, `failed_step`, `queued_at`, `started_at`, `finished_at`, `ratified_at` | partial unique index `gate_jobs_one_running`: at most one `running` job; partial unique index `gate_jobs_one_live_per_head`: at most one `queued` or `running` row for each repo, PR and head commit; FK to `repos` |
| `gate_steps` | one step of a job: `seq`, `step`, `status`, `exit_code`, `ms`, `output_tail` | primary key (job, seq); FK to `gate_jobs` |
| `console_settings` | console-wide settings: `key`, `value` (jsonb), `updated_at` | primary key `key` |
| `server_heartbeat` | a single row written every 10 seconds | `id` is a fixed boolean |

Run states: `running`, `succeeded`, `failed`, `cancelled`, `timed_out`, `interrupted`, `skipped`, `held`.

`RunRepository.start` is one transaction: bump `loops.run_counter`, insert the `running` run with the new
`iteration`; a rejection by the trigger rolls back (the counter does not move) and returns `busy` with the runs
now going. Figures per execution are one aggregate query with `count(*) FILTER (...)`; "running for" is
`coalesce(ended_at, now) - started_at`. The session ids of an execution:
`SELECT session_id FROM runs WHERE execution_id = $1 AND session_id IS NOT NULL ORDER BY started_at`.

## Live events (SSE)

- `GET /api/events` carries state events (`loop.created`, `loop.updated`, `execution.started`, `execution.ended`,
  `run.started`, `run.finished`, `run.skipped`); the UI turns them into query-cache invalidations. The stream
  does not replay missed events: after a reconnect the UI reloads everything, which is cheaper and simpler.
- `GET /api/runs/:id/logs/stream` subscribes first, replays stored lines after `after`, then pushes new ones,
  deduplicating by `seq`. It ends with `end` when the run finishes.
- The in-process bus is enough because there is one process. Moving executors out later would swap the adapter
  for Postgres `LISTEN/NOTIFY` without touching services.
- UI side: `SseLiveEvents` owns the connection and, on error, closes the `EventSource` itself (the browser's own
  retry would hide the attempt number) and retries after 1, 2, 4, 8 seconds, capped at 8. State is
  `connecting | open | down`. Going from `down` to `open` invalidates every query. The database lamp follows
  `/api/health` every 5 seconds. Browsers hide `:ping` comments from JavaScript, so a hung server whose TCP
  connection is still open is not detected; a dead server drops TCP and is noticed at once.

## Sign-in

With `--username` and `--password` (remote-access spec D1 to D6) the console needs a session for its API.

- `compose.ts` always builds `DefaultAuthService` from the credentials (or none), a `MemorySessionStore`, `NodeSecrets`
  and the clock, and hands it to the HTTP app as `api.auth`. Without credentials `required` is false and nothing below
  is installed, so the console behaves as before.
- **The guard** is one `onRequest` hook in `server/http/app.ts`, added before every route, so it runs first on all of
  them, the not-found handler included. `needsSession` (`server/http/auth-routes.ts`) says yes for every `/api/*`
  path except the D5 public list (`GET /api/health`, `GET /api/auth/session`, `POST /api/auth/login`) and the
  test-mode routes. The hook reads the `castra_session` cookie and asks `AuthService.session(token)`; no session
  answers 401 `UNAUTHENTICATED`. SSE routes answer 401 before their stream opens, because the hook runs before the
  handler hijacks the response. The UI bundle stays public: it holds no data.
- **The cookie**: `POST /api/auth/login` sets `castra_session=<32 random bytes, base64url>` with `Max-Age=2592000`,
  `Path=/`, `HttpOnly`, `SameSite=Lax`, and `Secure` when `X-Forwarded-Proto` is `https` (`cloudflared` sets it).
  `EventSource` cannot send headers but sends same-origin cookies, which is why sessions are cookies and not HTTP Basic.
  Sessions live in memory: sign-out or a restart ends them.
- **Login**: both the username and the password are compared every time, each as `timingSafeEqual` over SHA-256
  digests, so a wrong username takes as long as a wrong password. 5 failures of one client within 15 minutes
  (by the clock port) give 429 `TOO_MANY_ATTEMPTS` with `Retry-After` until the oldest of them leaves the window; a
  success clears the count. The client is the socket address, or `CF-Connecting-IP`, then `X-Real-IP`, when the socket is loopback.
- **In the web** (task R5): `LoopsApi` gains `session()`, `login()` and `logout()`, and a 401 `UNAUTHENTICATED` from any
  call is the typed `ApiError` that `isUnauthenticated` names. `web/data/auth.ts` holds the session query; the query
  client's error handler (`web/data/session-cache.ts`) marks the session ended on that 401. `web/app/AuthGate.tsx` guards
  the frame: a signed-out browser goes to `/signin?next=<path>`, the one route outside the frame
  (`web/pages/SignInRoute.tsx`, `web/features/signin/SignInView.tsx`), which leads back to `next` (a path of this
  console only) after signing in. `useAuthSync` closes the live connection while signed out, opens it again at once after
  sign-in, and asks the session again when the live connection is lost, so a server restart (which ends every session)
  shows the sign-in screen. The desktop top bar shows the user and Sign out; the phone has them in Settings (Account).

### Behind a reverse proxy

A reverse proxy such as nginx can run on the same machine and forward to the console on `127.0.0.1` (local-name spec D4,
D7, D8). The proxy sets `X-Forwarded-Proto: https`, so the session cookie gets `Secure`, and sets `X-Real-IP` to the
address of the device. `clientKey` trusts `CF-Connecting-IP` and `X-Real-IP` only when the socket is loopback, so each
device has its own sign-in count and a device on the network cannot forge its address. The proxy must not buffer, or the
live updates of SSE do not arrive. `--public-url` (`LOOPS_PUBLIC_URL`) holds the `https://` address; startup prints it
as `Open: <url>`. `tests/support/fake-reverse-proxy.mjs` stands in for nginx in the e2e test of UC-42.

### Through a Cloudflare tunnel

With `--cloudflare=<token>` (`LOOPS_CLOUDFLARE`; remote-access spec D7 to D11, ADR 0006) the console runs the tunnel
connector itself. `config.ts` refuses the flag without `--username` and `--password` (exit 2, D8) and turns
`--cloudflared=<path>` into a command (a path that ends in `.mjs` runs with the current Bun). `compose.ts` builds a
`CloudflaredRunner` (`server/adapters/tunnel/`) and gives its state to `DefaultHealthService`; without the flag the state is
`off`. `main.ts` calls `startTunnel()` after `listen`. If the program cannot start (`ENOENT`), startup stops with exit
code 1 and the `winget install --id Cloudflare.cloudflared` message.

- The runner starts `cloudflared tunnel --no-autoupdate --metrics 127.0.0.1:<free port> run`. The token is only in the
  child's `TUNNEL_TOKEN`: never an argument, and `LOOPS_CLOUDFLARE` is removed from the child's environment.
- Each output line goes to the console log as `[cloudflared] <line>`. The token, and each part of it longer than 8
  characters, becomes `***`.
- State (`GET /api/health` field `tunnel`): `connecting` until `GET /ready` on the metrics address answers 200, then
  `connected`; `down` after an exit. After an exit that the console did not ask for, the runner starts it again after 1,
  2, 4, 8, 16, then every 30 seconds; a connection sets the wait back to 1 second. Each change prints `Tunnel: <state>`.
- The tunnel ends at the console on `127.0.0.1`. The edge adds `CF-Connecting-IP` and `X-Forwarded-Proto: https`, so the
  cookie gets `Secure` and `clientKey` counts sign-ins for each device, as behind a reverse proxy.
- The tunnel lives only while the console runs: shutdown stops it first (a kill, then a forced kill after 5 seconds).
  A console that is killed without a shutdown cannot stop its child.
- `tests/support/fake-cloudflared.mjs` stands in for `cloudflared` in the unit tests of the runner and in the e2e test of
  UC-41 (`tests/e2e/tunnel.spec.ts`).


## Testing

| Layer | Tool | Real or fake | What it proves |
|---|---|---|---|
| Domain | Vitest | pure | schedule builder round trip, sentences, next runs (time zones, `*/7`, day 31), state transitions, figures |
| Service | Vitest, `server/services/*.test.ts` with `tests/support/service-kit.ts` | in-memory repositories, a clock that only moves when the test winds it, a scripted executor | the logic of each use case: Start, Stop, skip on overlap, timeout, failed run keeps the execution open, restart, wake-up runs once, edit conflict |
| Repository contract | Vitest | one suite run on `memory/` and `postgres/` | the double behaves like the database; `bun run test:contract` prints `memory: N passed, postgres: N passed` and fails when the two differ |
| Executor contract | Vitest, real time | mock and Claude (fake `query`; real Claude with `LC_REAL_CLAUDE=1`) | swapping executors cannot break `RunService`; session first; stop within `cancelWithinMs` |
| API | Vitest + `app.inject()` (SSE: real listen + `fetch`) | real `composeServer` + Postgres `loops_test` | status codes, validation, error codes, SSE, test-only routes, graceful shutdown and restart, instance lock; `tests/api/api-surface.test.ts` reads [API.md](API.md) |
| Process smoke | `scripts/api-smoke.mjs` | the real `server/main.ts`, killed and restarted | the whole life cycle over HTTP, each step checked with `SELECT` |
| Component and pure UI logic | Vitest | `FakeLoopsApi` | form logic is split into pure functions tested with no browser; browser behaviour is covered by e2e and screenshots |
| i18n | Vitest | pure | `en` and `vi` have the same keys, no empty strings |
| End to end | Playwright | everything real: browser, build, Fastify, Postgres; a mock executor and a windable clock; one test opens real Claude (haiku, low effort) in a `lc-real-claude-*` directory | every use case, tests tagged `@UC-NN` |
| Visual | Playwright project `visual` + pixelmatch per region | real, with a fixed clock | each state of the approved preview, drawn in the same browser and run, against the real screen, per-region pixel ratio under a threshold; a hash in [APPROVED.md](../design/APPROVED.md) guards the preview |
| Architecture | dependency-cruiser + `tests/arch-fixtures/` | - | the one-way layering and the interface rules |

**Test mode** (`LOOPS_TEST_MODE=1`, only with a database whose name ends in `_test`): `OffsetClock` (real time
plus an offset moved through `POST /api/__test/clock`), `POST /api/__test/reset` empties the tables between
tests. E2E winds the clock so a tick arrives at once instead of after a real minute; real time still passes, so
durations stay honest. A fake Claude (`lc-fake-claude-*` directories with a `[soak:N]` prompt) goes through the
real `ClaudeAgentExecutor` for the parallel-run use case. Test mode opens no terminal window: `LOOPS_TERMINAL_LAUNCHER=<script>`
(only with a `*_test` database) names a script that runs in place of the terminal app with the JSON `{ app, argv, cwd }`
(`tests/support/fake-terminal.mjs`), and without the variable `POST /runs/:id/terminal` fails.

**Ratchet.** `bun run uc-coverage` reads the `UC-NN` IDs from [USE-CASES.md](USE-CASES.md) and counts those with
at least one green e2e test (skipped, red or flaky do not count) from `reports/e2e.json`; `--min k` exits 1 when
the count falls below `k`.

**`bun run verify`** is the one command every change must pass: typecheck, language scan baseline, `arch`,
`ratchets -- --base main`, unit, contract, API (these run one after another because contract and API share `loops_test`), `api-smoke`,
build, e2e, and `uc-coverage --min 32`. E2E starts its own server on `127.0.0.1:7071` from the build so it does
not touch the one in use on 7070, and tests that kill the server or cut Postgres use
`tests/support/server-process.ts`: a real `server/main.ts` with a private database and a TCP proxy in front of Postgres. The server binds port 0
(`LOOPS_PORT=0`, only with a `*_test` database) and reports the port over IPC, so no port number is picked before it is taken.

## Ports and commands

| | |
|---|---|
| API and UI (built) | `127.0.0.1:7070` (`LOOPS_PORT`); `--remote` or `--host=<address>` (`LOOPS_HOST`, `LOOPS_REMOTE=1`) changes the interface, and the startup log lists each `On your network:` URL |
| MCP over HTTP (off by default) | `127.0.0.1:<LOOPS_MCP_PORT>`, with `--mcp-port`; always loopback, whatever `--host` says |
| Vite dev server | `127.0.0.1:5180`, proxying `/api` to 7070 |
| E2E server | `127.0.0.1:7071` (`LOOPS_E2E_PORT`) |
| Postgres (Docker project `loop-console`) | host `127.0.0.1:55432` (`LOOPS_PG_PORT`), databases `loops` and `loops_test`, volume `loop_console_pg` |

## Decisions

The decision records that matter most have their own files in [adr/](adr/). The remaining ones, in short:

| Decision | Reason |
|---|---|
| Schedule lives in the database (`next_run_at`) plus a 1 second ticker, not an in-memory cron | overlap protection in the database, testable with a wound clock, inspectable with `SELECT` |
| No queue | one process, Postgres holds the state, the interfaces leave room for a worker later |
| Deadlines are checked on the tick, no `setTimeout` | one time source (`Clock`) for everything |
| SSE, not WebSocket | one direction is enough |
| Smallest schedule unit is a minute | enough for agent loops and avoids burning money |
| An execution entity (Start to Stop) groups runs, and every run stores its session id | measures how long a loop has run and groups session ids for analysis, cancelled runs included |
| Restart closes executions as `server_down` at the last heartbeat and stops the loop, by a per-loop `restartPolicy`, default `stop`; `resume` keeps the loop active on the same execution, with or without a probe | running again is a person's choice, and `resume` is that choice made once; the heartbeat bounds the error to 10 seconds |
| Only Start and Stop; Stop cancels running and held runs | simplicity: a hold pauses runs for a resource, and a person has no pause or resume and no one-off runs |
| Cancellation writes the database first, signals second | Stop is `cancelled` within 5 seconds regardless of the executor |
| Composition root split in two (`compose.ts`, `main.ts`) | API tests must run the real wiring without importing `main.ts` |
| Server runs TypeScript directly with `tsx` | Vitest, Vite and the server read the same sources; migrations sit next to them |
| DTOs are zod codecs in `shared/contracts` | one schema validates, encodes and types; no hand-written Date mappers |
| An interrupted run keeps the duration up to the last heartbeat | the figure is when the run really stopped, never negative |
| Transcript by tailing the JSONL file, no hybrid with the SDK stream | the console is a viewer and keeps no copy; measured delay fits the 2 second budget |
| Unlimited transcript streams, one watcher per tab | keep it simple; two tabs show both |
| The server sends transcript text verbatim | the owner wants everything, thinking included |
| Gate trees are in `<repo root>/.worktrees/.castraferrum-gate/`, not in the temporary folder ([ADR 0007](adr/0007-gate-trees-in-the-worktrees-folder.md)) | the owner's rule (and a git shim on the owner's machine) puts every worktree in `.worktrees/`; `info/exclude` keeps `git status` of the checkout clean |
| The per-loop run limit is a database trigger | a unique index only expresses N = 1; raw SQL inserts are blocked too; lowering N touches no running run |
