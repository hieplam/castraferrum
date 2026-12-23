// Composition root (ARCHITECTURE.md § Composition root): the ONLY place that connects interfaces to implementations. main.ts calls
// this function and then handles the process side (reading .env, listening on the port, shutdown signals); the API tests (tests/api) call this very function, so the tests
// run on the real server's exact wiring — there is no second wiring.
import { InMemoryActiveRuns } from './adapters/active-runs/in-memory-active-runs';
import { OffsetClock } from './adapters/clock/offset-clock';
import { SystemClock } from './adapters/clock/system-clock';
import { InProcessEventBus } from './adapters/events/in-process-event-bus';
import { CommandClaimGateway } from './adapters/claims/command-claim-gateway';
import { NodeSecrets } from './adapters/crypto/node-secrets';
import { ClaudeAgentExecutor } from './adapters/executors/claude/claude-agent-executor';
import { testModeQuery } from './adapters/executors/claude/test-mode-query';
import { CommandExecutor } from './adapters/executors/command/command-executor';
import { MockExecutor } from './adapters/executors/mock/mock-executor';
import { StaticExecutorRegistry } from './adapters/executors/static-executor-registry';
import { spawn } from 'node:child_process';
import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { NodeDirectoryProbe } from './adapters/fs/node-directory-probe';
import { NodeFolderBrowser } from './adapters/fs/node-folder-browser';
import { GitGateWorkspace } from './adapters/git/git-gate-workspace';
import { GhGitHost } from './adapters/github/gh-git-host';
import { OverridableFolderBrowser } from './adapters/fs/overridable-folder-browser';
import { OverridableDirectoryProbe } from './adapters/fs/overridable-directory-probe';
import { RandomIdGenerator } from './adapters/ids/random-id-generator';
import { FanoutNotifier } from './adapters/notify/fanout-notifier';
import { StoreNotifier } from './adapters/notify/store-notifier';
import { WebhookNotifier } from './adapters/notify/webhook-notifier';
import { FsReviewReports } from './adapters/fs/fs-review-reports';
import { MemorySessionStore } from './adapters/memory/session-store';
import { NodeCommandRunner } from './adapters/process/node-command-runner';
import { openDb, truncateAll, type Db } from './adapters/postgres/db';
import { PgDbProbe } from './adapters/postgres/db-probe';
import { acquireInstanceLock, type InstanceLock } from './adapters/postgres/instance-lock';
import { createPgRepositories } from './adapters/postgres/repositories';
import { detectApps, isOnDisk } from './adapters/terminal/detect';
import { HookTerminalLauncher } from './adapters/terminal/hook-launcher';
import { SpawnTerminalLauncher, type SpawnFn } from './adapters/terminal/spawn-launcher';
import { ClaudeJsonlTranscriptSource } from './adapters/transcripts/claude-jsonl/claude-jsonl-transcript-source';
import { CloudflaredRunner } from './adapters/tunnel/cloudflared-runner';
import { terminalPlatform, type TerminalPlatform } from '../shared/domain/terminal-apps';
import { defaultEpicScript } from './config';
import { buildHttpApp, type HttpApp, type TestHooks } from './http/app';
import type { Notifier } from './ports/notifier';
import type { TerminalLauncher } from './ports/terminal-launcher';
import type { TunnelRunner } from './ports/tunnel';
import { startBackgroundTicker, type BackgroundTicker } from './scheduler/background-ticker';
import { startTicker, type Ticker } from './scheduler/ticker';
import type { BackgroundService, RecoveryReport } from './services/contracts';
import { DefaultAuthService } from './services/auth-service';
import { DefaultFolderService } from './services/folder-service';
import { DefaultGateService } from './services/gate-service';
import { DefaultGoalCardService } from './services/goal-card-service';
import { DefaultGoalCardStarter } from './services/goal-card-starter';
import { DefaultGoalService } from './services/goal-service';
import { DefaultGoalViewService } from './services/goal-view-service';
import { DefaultHealthService } from './services/health-service';
import { DefaultHoldService } from './services/hold-service';
import { DefaultLiveService } from './services/live-service';
import { DefaultLoopService } from './services/loop-service';
import { DefaultNoticeService } from './services/notice-service';
import { DefaultProcessService } from './services/process-service';
import { DefaultScoreboardService } from './services/scoreboard-service';
import { DefaultProbeService } from './services/probe-service';
import { DefaultRecoveryService } from './services/recovery-service';
import { DefaultRepoService } from './services/repo-service';
import { DefaultRunService } from './services/run-service';
import { DefaultSchedulingService } from './services/scheduling-service';
import { DefaultSettingsService } from './services/settings-service';
import { DefaultTerminalService } from './services/terminal-service';
import { DefaultTranscriptService } from './services/transcript-service';

export type ComposeOptions = {
  databaseUrl: string;
  /**
   * `LOOPS_TEST_MODE=1`: a clock that can fast-forward + the `/api/__test/*` routes + forcing folders present / missing + a fake folder world for the
   * "Browse…" box; the real Claude only opens in folders
   * named `lc-real-claude-*` (test-mode-query.ts).
   */
  testMode: boolean;
  /**
   * Registers the Mock executor (default = `testMode`). The real console has only Claude (project owner: "remove mock entirely"); Mock
   * is now only for tests (contract, API tests, e2e, api-smoke).
   */
  mockExecutor?: boolean;
  webRoot?: string;
  log?: (msg: string) => void;
  /** Defaults to 1 000 ms. API tests shorten it. */
  tickEveryMs?: number;
  /** Length of one "second" of the Mock executor. Defaults to 1 000 ms; only tests shorten it. */
  mockTickMs?: number;
  /** SSE `:ping` heartbeat. Defaults to 15 000 ms. */
  sseHeartbeatMs?: number;
  /** How long to wait for Postgres when opening the DB. Defaults to 30 000 ms. */
  dbWaitMs?: number;
  /**
   * The `projects/` folders searched for transcript files. Defaults to `${CLAUDE_CONFIG_DIR ?? ~/.claude}/projects` — the exact env
   * the Claude executor passes to its child process, so the console and Claude always share one folder. API tests pass a temporary root.
   */
  transcriptRoots?: string[];
  /** Transcript page size (default 50 entries / 4 MB). Test mode: `LOOPS_TRANSCRIPT_PAGE=<n>` forces `minEntries` (e2e). */
  transcriptPage?: { minEntries: number; maxBytes: number };
  /** `LOOPS_NOTIFY_WEBHOOK`: each new notice is also posted to this URL. Unset = no push (the default). */
  notifyWebhook?: string;
  /** The `gh` program of the gate. Defaults to `gh`. A path that ends in `.mjs` runs as a script (the fake `gh` of tests). */
  ghBin?: string;
  /** `LOOPS_TERMINAL_LAUNCHER`: a script that runs in place of the terminal app (open-in-terminal spec D11). Without it, test mode opens nothing. */
  terminalLauncher?: string;
  /** Says whether a program is on this machine, for the detection of the terminal apps. Defaults to the disk; only tests replace it. */
  terminalExists?: (path: string) => boolean;
  /** The platform whose terminal apps the console has. Defaults to the one of this machine; only tests replace it. */
  terminalPlatform?: TerminalPlatform;
  /** The `epic.mjs` of the epic-loop skill: the probe of a started goal card, and the goal check (`goals`). Defaults to the script of the skill. */
  epicScript?: string;
  /**
   * Sign-in credentials (`--username`, `--password`; remote-access spec D1 to D6). Set = every route but the D5 public ones needs a
   * session; unset = no sign-in, the console behaves as before.
   */
  auth?: { username: string; password: string };
  /**
   * `--cloudflare` (remote-access spec D7 to D10): the token and the command of `cloudflared`. Set = `startTunnel()` starts the
   * connector as a child process, health reports its state, and shutdown stops it first. Unset = health says `tunnel: off`.
   */
  tunnel?: { token: string; command: string[] };
};

export type ComposedServer = {
  app: HttpApp;
  /** Writes a notice to the table and pushes it to the webhook (if set). `send` never rejects. */
  notifier: Notifier;
  /** Result of the recovery at startup (runs BEFORE the ticker and HTTP open). */
  recovery: RecoveryReport;
  /** Starts the 1-second tickers (main.ts calls it right before `listen`). */
  startTicker(): void;
  /**
   * Starts the tunnel connector (main.ts calls it after `listen`). Does nothing without the `tunnel` option. Rejects when the
   * program cannot start, with the install command in the message.
   */
  startTunnel(): Promise<void>;
  /**
   * Graceful shutdown: stop the ticker → close HTTP (abort SSE streams) → abort the signals of running runs WITHOUT recording a result, wait for them
   * to exit → write the last heartbeat (= the execution's `endedAt` after restart) → release the lock → close the DB. Unfinished runs stay `running`
   * and the next startup marks them `interrupted` + closes the execution `server_down` — as if the server died, except at the right shutdown time.
   */
  shutdown(): Promise<void>;
  /**
   * Observation for tests: listeners on the bus (a closed SSE must unregister), runs executing in the process, ticks run so far,
   * number of open transcript streams; `backgroundTick` awaits one tick of each background service.
   */
  inspect: { listeners(): number; activeRuns(): number; ticks(): number; transcriptFollowers(): number; backgroundTick(): Promise<void> };
};

export async function composeServer(opts: ComposeOptions): Promise<ComposedServer> {
  const db: Db = await openDb(opts.databaseUrl, { log: opts.log, waitMs: opts.dbWaitMs }); // + apply migrations
  let lock: InstanceLock;
  try {
    lock = await acquireInstanceLock(db.pool); // one DB — one server (the second server's recovery would wreck the first server)
  } catch (err) {
    await db.close();
    throw err;
  }

  const testClock = opts.testMode ? new OffsetClock() : null;
  const clock = testClock ?? new SystemClock();
  const bus = new InProcessEventBus(); // both EventPublisher and EventSource
  const repos = createPgRepositories(db.pool);
  // Order = order of the form's executor choice buttons (Claude first — the approved preview).
  const executors = new StaticExecutorRegistry([
    // phase 2: each run is one Claude Code session, using the machine's login (subscription plan)
    new ClaudeAgentExecutor(opts.testMode ? { query: testModeQuery() } : {}),
    ...((opts.mockExecutor ?? opts.testMode) ? [new MockExecutor({ random: Math.random, tickMs: opts.mockTickMs })] : []),
    // one command in the repo of the loop, with no model session (a check, a nightly script)
    new CommandExecutor(),
  ]);
  const ids = new RandomIdGenerator();
  // The store takes a notice first; only a notice that is new and unread goes on to the pushes, so one cause gives one push.
  const notifier = new StoreNotifier({
    notices: repos.notices,
    ids,
    onNew: new FanoutNotifier(opts.notifyWebhook ? [new WebhookNotifier(opts.notifyWebhook)] : []),
  });
  const active = new InMemoryActiveRuns();
  const runService = new DefaultRunService({ ...repos, executors, active, clock, ids, events: bus, notifier });
  const loopService = new DefaultLoopService({ ...repos, runService, executors, clock, ids, events: bus });
  const commands = new NodeCommandRunner();
  const claimGateway = new CommandClaimGateway(commands);
  // The gate merges only for a repository with `repo_gate.enabled`, which is false until a person turns it on.
  const gitHost = new GhGitHost({ runner: commands, ghBin: opts.ghBin ?? 'gh' });
  const gateWorkspace = new GitGateWorkspace({ runner: commands });
  const goalService = new DefaultGoalService({ goals: repos.goals, repos: repos.repos, gate: repos.gate, host: gitHost, workspace: gateWorkspace, clock, ids, epicScript: opts.epicScript ?? defaultEpicScript() });
  const goalViewService = new DefaultGoalViewService({ goals: repos.goals, loops: repos.loops, repos: repos.repos, gate: repos.gate, probes: repos.probes, runs: repos.runs, workspace: gateWorkspace });
  const gateService = new DefaultGateService({
    gate: repos.gate,
    repos: repos.repos,
    host: gitHost,
    workspace: gateWorkspace,
    goals: goalService,
    commands,
    claims: repos.claims,
    probes: repos.probes,
    gateway: claimGateway,
    clock,
    ids,
    sleep: async (ms, signal) => {
      await delay(ms, undefined, { signal });
    },
  });
  const probeService = new DefaultProbeService({ ...repos, commands, claimGateway, gateQueue: gateService, runService, loopService, clock, ids, notifier });
  const goalCardStarter = new DefaultGoalCardStarter({ cards: repos.goalCards, repos: repos.repos, gate: repos.gate, gateQueue: gateService, host: gitHost, workspace: gateWorkspace, loops: loopService, probes: probeService, epicScript: opts.epicScript ?? defaultEpicScript() });
  const goalCardService = new DefaultGoalCardService({ cards: repos.goalCards, repos: repos.repos, gate: repos.gate, host: gitHost, workspace: gateWorkspace, notifier, starter: goalCardStarter, clock, ids });
  const holdService = new DefaultHoldService({ ...repos, commands, runService, clock });
  const testDirs = opts.testMode ? new OverridableDirectoryProbe(new NodeDirectoryProbe()) : null;
  const repoService = new DefaultRepoService({ repos: repos.repos, directories: testDirs ?? new NodeDirectoryProbe(), clock, ids });
  const testFolders = opts.testMode ? new OverridableFolderBrowser(new NodeFolderBrowser()) : null;
  const folderService = new DefaultFolderService({ repos: repos.repos, folders: testFolders ?? new NodeFolderBrowser() });
  const scheduling = new DefaultSchedulingService({ loops: repos.loops, heartbeat: repos.heartbeat, runService, clock });
  const notices = new DefaultNoticeService({ notices: repos.notices, clock });
  const processService = new DefaultProcessService({ runs: repos.runs, gate: repos.gate, host: gitHost });
  const scoreboardService = new DefaultScoreboardService({ repos: repos.repos, runs: repos.runs, gate: repos.gate, reports: new FsReviewReports(), commands, clock });
  const platform = opts.terminalPlatform ?? terminalPlatform(process.platform);
  const detect = () => detectApps({ platform, env: process.env, exists: opts.terminalExists ?? isOnDisk });
  const noWindowInTests: SpawnFn = () => {
    throw new Error('test mode opens no terminal: set LOOPS_TERMINAL_LAUNCHER');
  };
  const launcher: TerminalLauncher = opts.terminalLauncher
    ? new HookTerminalLauncher({ detect, spawn, script: opts.terminalLauncher })
    : new SpawnTerminalLauncher({ detect, spawn: opts.testMode ? noWindowInTests : spawn });
  const settings = new DefaultSettingsService({
    settings: repos.settings,
    clock,
    platform,
    host: hostname(),
    detect: () => launcher.detect(),
  });
  const terminal = new DefaultTerminalService({ ...repos, directories: testDirs ?? new NodeDirectoryProbe(), settings, launcher });
  const live = new DefaultLiveService({ source: bus, runs: repos.runs, logs: repos.logs });
  const transcripts = new DefaultTranscriptService({
    runs: repos.runs,
    events: bus,
    source: new ClaudeJsonlTranscriptSource({
      roots: opts.transcriptRoots ?? [join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects')],
    }),
    page: opts.transcriptPage,
  });

  let recovery: RecoveryReport;
  try {
    recovery = await new DefaultRecoveryService({ ...repos, clock }).recover();
    await repos.gate.requeueRunning(clock.now()); // decision 37: a restart cannot leave the queue stopped
  } catch (err) {
    await lock.release();
    await db.close();
    throw err;
  }

  // Services that can wait on a slow command. Each has its own in-flight promise, so none of them holds back the schedule tick or another.
  const background: BackgroundService[] = [probeService, gateService, holdService, goalCardService];
  let ticker: Ticker | null = null;
  let backgroundTicker: BackgroundTicker | null = null;
  let ticks = 0;
  const tick = () => {
    backgroundTicker = startBackgroundTicker(background, {
      everyMs: opts.tickEveryMs ?? 1000,
      onTick: (r) => r.errors.forEach((e) => opts.log?.(`Background tick failed for loop ${e.loopId}: ${e.message}`)),
      onError: (err) => opts.log?.(`Background tick failed (retried every tick): ${err instanceof Error ? err.message : String(err)}`),
    });
    ticker = startTicker(scheduling, {
      everyMs: opts.tickEveryMs ?? 1000,
      onTick: (r) => {
        if (r.ran) ticks++;
      },
      onError: (err) => opts.log?.(`Schedule tick failed (retried every tick): ${err instanceof Error ? err.message : String(err)}`),
    });
  };
  const stopTickers = async () => {
    await Promise.all([ticker?.stop(), backgroundTicker?.stop()]);
    ticker = null;
    backgroundTicker = null;
  };
  /** Stops every run executing in the process (without recording a result) and waits for them to exit. */
  const drainRuns = async () => {
    active.abortAll();
    await runService.settled();
  };

  const testHooks: TestHooks | undefined = testClock && testDirs && testFolders
    ? {
        clock: testClock,
        directories: testDirs,
        folders: testFolders,
        async repoGate({ repoId, ...input }) {
          await repos.gate.setRepoGate(repoId, { ...input, checkCommand: input.checkCommand ?? [] }, clock.now());
        },
        async reset() {
          const wasTicking = ticker !== null;
          await gateService.stop();
          await stopTickers();
          await drainRuns();
          await truncateAll(db.pool);
          gateService.resume();
          testClock.reset();
          testDirs.clear();
          testFolders.clear();
          if (wasTicking) tick();
        },
      }
    : undefined;

  // Sessions live in memory (spec D3). In test mode the clock is the offset clock, so API tests wind session expiry and the limit.
  const auth = new DefaultAuthService({ credentials: opts.auth, sessions: new MemorySessionStore(), secrets: new NodeSecrets(), clock });

  const tunnel: TunnelRunner | null = opts.tunnel
    ? new CloudflaredRunner({ token: opts.tunnel.token, command: opts.tunnel.command, log: (line) => opts.log?.(line) })
    : null;

  const app = await buildHttpApp({
    health: new DefaultHealthService({ db: new PgDbProbe(db.pool), ...(tunnel ? { tunnel } : {}) }),
    api: {
      loops: loopService,
      repos: repoService,
      folders: folderService,
      runs: runService,
      live,
      transcripts,
      probes: probeService,
      gate: gateService,
      goalCards: goalCardService,
      goalView: goalViewService,
      holds: holdService,
      settings,
      terminal,
      notices,
      processEvents: processService,
      scoreboard: scoreboardService,
      now: () => clock.now(),
      auth,
    },
    testHooks,
    webRoot: opts.webRoot,
    sseHeartbeatMs: opts.sseHeartbeatMs,
  });

  let closing: Promise<void> | null = null;
  return {
    app,
    notifier,
    recovery,
    startTicker() {
      if (!ticker) tick();
    },
    async startTunnel() {
      await tunnel?.start();
    },
    shutdown() {
      closing ??= (async () => {
        await tunnel?.stop(); // first: no request arrives through the tunnel after this (spec D9)
        await gateService.stop();
        await stopTickers();
        await app.close();
        await drainRuns();
        await repos.heartbeat.beat(clock.now()).catch(() => {}); // if the DB is already down, fall back to the latest heartbeat (up to 10 seconds old)
        await lock.release();
        await db.close();
      })();
      return closing;
    },
    inspect: {
      listeners: () => bus.listenerCount(),
      activeRuns: () => active.size(),
      ticks: () => ticks,
      transcriptFollowers: () => transcripts.followers(),
      backgroundTick: async () => {
        if (backgroundTicker) await backgroundTicker.once();
        else await Promise.all(background.map((s) => s.tick()));
      },
    },
  };
}
