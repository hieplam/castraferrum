import type { ExecutionStats, FinishStatus, RunStatus, RunTrigger } from '../../shared/domain/run';
import type { Page, PageRequest } from './page';

export type RunRecord = {
  id: string;
  loopId: string;
  executionId: string;
  /** Iteration #N; null for a skipped run. */
  iteration: number | null;
  trigger: RunTrigger;
  status: RunStatus;
  skipReason: string | null;
  scheduledFor: Date | null;
  startedAt: Date;
  deadlineAt: Date | null;
  finishedAt: Date | null;
  durationMs: number | null;
  promptSnapshot: string;
  executorKind: string;
  executorConfig: unknown;
  summary: string | null;
  error: string | null;
  costUsd: number | null;
  /** Input and output tokens. A resume replaces the value, as for the cost (decision 28). */
  tokens: number | null;
  sessionId: string | null;
  /** The claimed task of a run that a probe started. */
  taskKey: string | null;
  slot: number | null;
  /** The `result` word and the pull request of the run-end signal (spec 2.3). */
  endResult: string | null;
  endPr: string | null;
  /** The exit code of the command of a `command` run that ended by itself. Every other run has `null`. */
  exitCode: number | null;
  /** How many times the run went on after a hold. */
  resumeCount: number;
};

/** Snapshot of the prompt + executor at run time: editing the loop later does not change history. `id` is issued by the service. */
export type StartRunInput = {
  id: string;
  loopId: string;
  executionId: string;
  trigger: RunTrigger;
  scheduledFor: Date | null;
  startedAt: Date;
  /** `null` = the loop has no time limit — the run never becomes `timed_out` (UC-24). */
  deadlineAt: Date | null;
  promptSnapshot: string;
  executorKind: string;
  executorConfig: unknown;
  taskKey?: string | null;
  /** The lane slot of a claimed run (spec 2.7). */
  slot?: number | null;
};

export type SkippedRunInput = {
  /** Default `schedule`. */
  trigger?: RunTrigger;
  taskKey?: string | null;
  id: string;
  loopId: string;
  executionId: string;
  scheduledFor: Date | null;
  at: Date;
  skipReason: string;
  promptSnapshot: string;
  executorKind: string;
  executorConfig: unknown;
};

export type RunOutcome = {
  status: FinishStatus;
  finishedAt: Date;
  summary?: string | null;
  error?: string | null;
  costUsd?: number | null;
  tokens?: number | null;
  endResult?: string | null;
  endPr?: string | null;
  exitCode?: number | null;
};

export type RunOverviewCounts = { running: number; startedSince: number; failedSince: number };

/** `busy`: the loop already has `limit` (= `loops.max_concurrent` at that moment) `running` runs — `active` is those runs, oldest first. */
export type StartResult = { kind: 'started'; run: RunRecord } | { kind: 'busy'; active: RunRecord[]; limit: number };

export interface RunRepository {
  /**
   * One transaction: loops.run_counter + 1 → insert a `running` run with the iteration just issued. If the loop already has `max_concurrent` `running`
   * runs (trigger `runs_max_concurrent_per_loop`) → rollback, the counter does not advance, returns `busy` with the running runs.
   */
  start(input: StartRunInput): Promise<StartResult>;
  /** A `skipped` run: no iteration number, no counter increment, finishes immediately. */
  recordSkipped(input: SkippedRunInput): Promise<RunRecord>;
  setSession(id: string, sessionId: string): Promise<void>;
  /** Only a `running` or `held` run changes; a finished run keeps its first outcome (first to arrive wins). Throws `RUN_NOT_FOUND`. */
  finish(id: string, outcome: RunOutcome): Promise<RunRecord>;
  /** `running` -> `held`, with no end time. A null `costUsd` keeps the stored cost, and a value replaces it. A run in any other status gives `null` and no change. */
  hold(id: string, costUsd: number | null): Promise<RunRecord | null>;
  /** `held` -> `running`, with a new deadline and one more resume. The session stays. A run in any other status gives `null` and no change. */
  resume(id: string, deadlineAt: Date | null): Promise<RunRecord | null>;
  /** Every `held` run of the loop, oldest first (started_at, id). */
  listHeld(loopId: string): Promise<RunRecord[]>;
  /** Every `held` run of every loop, oldest first (started_at, id). */
  listAllHeld(): Promise<RunRecord[]>;
  /** The stored tokens of every run of the loop. A run with no value counts 0, and a loop with no run gives 0. */
  sumTokens(loopId: string): Promise<number>;
  /** The latest `finished_at` of the loop's runs, with no `skipped` rows. No finished run -> null. */
  latestFinishedAt(loopId: string): Promise<Date | null>;
  /** Oldest first (started_at ascending). */
  listByExecution(executionId: string): Promise<RunRecord[]>;
  findById(id: string): Promise<RunRecord | null>;
  /** Every `running` run of the loop, oldest first (started_at ascending) — at most `max_concurrent`, or more right after N is lowered. */
  listActive(loopId: string): Promise<RunRecord[]>;
  /** Running and deadline_at <= now; earliest deadline first. */
  findOverdue(now: Date): Promise<RunRecord[]>;
  /** Newest first (started_at descending). */
  listByLoop(loopId: string, page: PageRequest): Promise<Page<RunRecord>>;
  /** Every run (any status) with `started_at >= from` and `< to`, ordered by started_at, then id. */
  listBetween(from: Date, to: Date): Promise<RunRecord[]>;
  /** Per-execution figures; an id that does not exist is absent from the Map. */
  statsByExecution(executionIds: string[], now: Date): Promise<Map<string, ExecutionStats>>;
  /**
   * Overview bar (UC-03), counted over ALL loops: runs currently running; runs that started (excluding `skipped`) since `startedFrom`
   * ("today"); failed runs (failed + timed_out + interrupted) that finished since `failedFrom` ("24 hours").
   */
  countOverview(startedFrom: Date, failedFrom: Date): Promise<RunOverviewCounts>;
  /**
   * Recovery: every `running` run → `interrupted`, finished_at = now (the restart time). Duration is computed up to `aliveUntil`
   * (the last heartbeat — when the run actually stopped), never negative, never beyond `now`. Returns the number of runs changed.
   */
  markAllRunningInterrupted(now: Date, aliveUntil?: Date): Promise<number>;
  /** Recovery: every `held` run of a loop outside `keepLoopIds` -> `interrupted`, with the duration rule above. Returns the number of runs changed. */
  markHeldInterrupted(now: Date, aliveUntil: Date, keepLoopIds: string[]): Promise<number>;
}
