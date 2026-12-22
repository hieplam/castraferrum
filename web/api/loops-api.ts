// HTTP interface of the web (ARCHITECTURE.md section "Web-side layers"): each route of the API table in
// SPEC-phase-1.md section "API contract" is one function. It only uses the types of shared/contracts - the layers above do not know HTTP exists.
// Real: http-loops-api.ts (only web/main.tsx creates it); fake for tests: fake-loops-api.ts.
import type { AuthSessionDto } from '../../shared/contracts/auth';
import type { ApiErrorCode, ValidationIssueDto } from '../../shared/contracts/common';
import type { HealthResponse } from '../../shared/contracts/health';
import type {
  ExecutionDetailDto,
  ExecutionDto,
  ExecutorDto,
  LogLineDto,
  LoopDetailDto,
  LoopDto,
  LoopInputBody,
  LoopUpdateBody,
  OverviewDto,
  RunDto,
  SchedulePreviewDto,
} from '../../shared/contracts/loops';
import type { FolderDto, FolderPlacesDto } from '../../shared/contracts/folders';
import type { ProbeDto, ProbeInputBody } from '../../shared/contracts/goal-loop';
import type { GoalViewDto } from '../../shared/contracts/goals';
import type { HoldDto } from '../../shared/contracts/holds';
import type { NoticeDto } from '../../shared/contracts/notices';
import type { RepoDto, RepoInputBody, RepoListItemDto } from '../../shared/contracts/repos';
import type { GateJobDetailDto, GateViewDto } from '../../shared/contracts/gate';
import type { GoalCardDto, GoalCardListDto } from '../../shared/contracts/goal-cards';
import type { ScoreboardDto } from '../../shared/contracts/scoreboard';
import type { OpenedTerminalDto, TerminalSettingsBody, TerminalSettingsDto } from '../../shared/contracts/settings';
import type { TranscriptPageDto } from '../../shared/contracts/transcript';

export type LoopListFilter = {
  status?: 'active' | 'stopped';
  q?: string;
  /** `true` = only archived loops; empty = only unarchived loops. */
  archived?: boolean;
  /** Only the loops of this repo (UC-25). */
  repoId?: string;
};

export type PageRequest = { cursor?: string; limit?: number };
export type Page<T> = { items: T[]; nextCursor: string | null };

export interface LoopsApi {
  /** The terminal setting of the console: the apps of its computer and the saved values. */
  terminalSettings(): Promise<TerminalSettingsDto>;
  saveTerminalSettings(body: TerminalSettingsBody): Promise<TerminalSettingsDto>;
  /** Opens the session of an ended run in a terminal on the computer of the console. */
  openTerminal(runId: string): Promise<OpenedTerminalDto>;
  listLoops(filter?: LoopListFilter): Promise<LoopDto[]>;
  createLoop(body: LoopInputBody): Promise<LoopDto>;
  getLoop(id: string): Promise<LoopDetailDto>;
  updateLoop(id: string, body: LoopUpdateBody): Promise<LoopDto>;
  startLoop(id: string): Promise<LoopDto>;
  stopLoop(id: string): Promise<LoopDto>;
  duplicateLoop(id: string): Promise<LoopDto>;
  archiveLoop(id: string): Promise<void>;
  restoreLoop(id: string): Promise<LoopDto>;
  listExecutions(loopId: string, page?: PageRequest): Promise<Page<ExecutionDto>>;
  getExecution(id: string): Promise<ExecutionDetailDto>;
  listRuns(loopId: string, page?: PageRequest): Promise<Page<RunDto>>;
  getRun(id: string): Promise<RunDto>;
  getRunLogs(id: string, after?: number): Promise<LogLineDto[]>;
  /** One transcript page of a run (SPEC-phase-2 section "Transcript"): empty `before` = the last page; oldest first. */
  getTranscriptPage(runId: string, before?: number): Promise<TranscriptPageDto>;
  schedulePreview(cron: string, tz?: string, lang?: 'vi' | 'en'): Promise<SchedulePreviewDto>;
  listExecutors(): Promise<ExecutorDto[]>;
  /** Registered repos (SPEC-phase-2 section "API contract"); each repo carries `exists` + `loopCount` (D-UI11). */
  listRepos(): Promise<RepoListItemDto[]>;
  createRepo(body: RepoInputBody): Promise<RepoDto>;
  deleteRepo(id: string): Promise<void>;
  /** The "Browse..." box: one folder + its children on the machine running the console; empty = the home folder. */
  browseFolder(path?: string): Promise<FolderDto>;
  /** The Quick access column + the operating system of the machine running the console. */
  folderPlaces(): Promise<FolderPlacesDto>;
  /** `GET /stats?tz=` - the overview bar + loops per tab (UC-03); "today" in time zone `tz`. */
  overview(tz?: string, repoId?: string): Promise<OverviewDto>;
  /** `GET /process/scoreboard?tz=` - the repeats of each known cause before and after the date its check merged (spec 2.12); weeks start on Monday in `tz`. */
  scoreboard(tz?: string): Promise<ScoreboardDto>;
  /** `GET /repos/:id/gate` - the gate setting of a repo with its queue and record (spec 2.8, task K12). */
  gate(repoId: string): Promise<GateViewDto>;
  /** `PUT /repos/:id/gate` - turns the gate of a repo on or off. The first turn on reads the repo from `origin`; `GATE_NO_REMOTE` when it has none. */
  setGateEnabled(repoId: string, enabled: boolean): Promise<GateViewDto>;
  /** `GET /gate/jobs/:id` - one job with its steps. */
  gateJob(id: string): Promise<GateJobDetailDto>;
  /** `POST /gate/jobs/:id/ratify` - the job of a guarded change takes the queue again (spec 2.8). */
  ratifyGateJob(id: string): Promise<void>;
  /** `POST /gate/jobs` - queues the PR again. `GATE_OFF` when the gate of the repo is off. */
  queueGateJob(repoId: string, prNumber: number): Promise<void>;
  /** `GET /goal-cards?repoId=` - the goal cards of a repo, with the count `acceptedWithNoChange` (spec 2.13). */
  goalCards(repoId: string): Promise<GoalCardListDto>;
  /** `POST /goal-cards/:id/accept` - the one-word yes. `GOAL_CARD_NOT_FOUND`, `GOAL_CARD_NOT_OPEN` (the card is not proposed). */
  acceptGoalCard(id: string): Promise<GoalCardDto>;
  /** `POST /goal-cards/:id/refuse` - the no; it closes the issue. Same errors as accept. */
  refuseGoalCard(id: string): Promise<GoalCardDto>;
  /** `GET /loops/:id/probe`: a loop with no probe gives `null`. */
  getProbe(loopId: string): Promise<ProbeDto | null>;
  /** `PUT /loops/:id/probe`: the loop must be stopped. Errors: `VALIDATION_FAILED` (`issues` of the probe fields), `LOOP_IS_ACTIVE`. */
  saveProbe(loopId: string, body: ProbeInputBody): Promise<ProbeDto>;
  /** `DELETE /loops/:id/probe`: a loop with no probe is not an error. */
  deleteProbe(loopId: string): Promise<void>;
  /** `GET /loops/:id/goals?manifest=` - the goal number, its rows, the standing goals and the loops whose probe failed (spec 2.10). A loop with no stored goal row gives `manifest: null`. */
  goalView(loopId: string, manifest?: string): Promise<GoalViewDto>;
  /** `GET /holds`: the open holds, oldest first (spec 2.5). */
  listHolds(): Promise<HoldDto[]>;
  /** `GET /notices`: the unread notices, newest first (spec 2.6). */
  listNotices(): Promise<NoticeDto[]>;
  /** `POST /notices/:id/read`. */
  markNoticeRead(id: string): Promise<void>;
  /** `GET /auth/session` (remote-access spec D5, public): whether the console asks for sign-in, and whether this browser holds a session. */
  session(): Promise<AuthSessionDto>;
  /** `POST /auth/login`: sets the session cookie. Errors: `INVALID_CREDENTIALS`; `TOO_MANY_ATTEMPTS` with `retryAfterSec` (spec D6). */
  login(username: string, password: string): Promise<void>;
  /** `POST /auth/logout`: ends the session on the server and clears the cookie. */
  logout(): Promise<void>;
  /** `/api/health` - also returns on 503 (`{ ok: false, db: 'down' }`); only throws when the server cannot be reached. */
  health(): Promise<HealthResponse>;
}

/** Error codes the web sees: the API codes + `NETWORK` (cannot reach the server - connection lost, server off). */
export type UiErrorCode = ApiErrorCode | 'NETWORK';

/** Error of every `LoopsApi` function. The web translates by `code` (`t('error.' + code)`), never by `message`. */
export class ApiError extends Error {
  readonly code: UiErrorCode;
  /** HTTP status; `0` when the server cannot be reached. */
  readonly status: number;
  readonly details: unknown;

  constructor(code: UiErrorCode, status: number, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }

  /** Field errors of `VALIDATION_FAILED` (`details.issues`) - empty for every other error. */
  get issues(): ValidationIssueDto[] {
    const issues = (this.details as { issues?: unknown } | undefined)?.issues;
    return Array.isArray(issues) ? (issues as ValidationIssueDto[]) : [];
  }

  /**
   * `TOO_MANY_ATTEMPTS`: the seconds to wait before the next sign-in attempt (the server's `Retry-After`), else `null`.
   */
  get retryAfterSec(): number | null {
    const sec = (this.details as { retryAfterSec?: unknown } | undefined)?.retryAfterSec;
    return typeof sec === 'number' && Number.isFinite(sec) && sec > 0 ? sec : null;
  }

  /** First error of a field (`field` = field path, e.g. `name`, `executor.config.durationSec`). */
  issueFor(field: string): ValidationIssueDto | undefined {
    return this.issues.find((i) => i.field === field);
  }
}

export function isApiError(err: unknown, code?: UiErrorCode): err is ApiError {
  return err instanceof ApiError && (code === undefined || err.code === code);
}

/**
 * The typed error of a call made without a session (remote-access spec D5): every protected route answers 401 `UNAUTHENTICATED`,
 * and the web goes to the sign-in screen on it (web/data/auth.ts).
 */
export function isUnauthenticated(err: unknown): err is ApiError {
  return isApiError(err, 'UNAUTHENTICATED');
}
