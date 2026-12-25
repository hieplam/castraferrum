// The tools of the MCP server (ADR 0008): what an agent session in another repository can do with the loops of its own repository.
// Each tool is one or a few calls of the HTTP API. The list is short on purpose: a step that the console keeps for a person
// (ratify a gate job, accept a goal card, turn the gate on or off, delete a repo, the settings) has no tool.
import { z } from 'zod';
import type { probeEnvelopeDto } from '../shared/contracts/goal-loop';
import type { executorListDto, logListDto, loopDetailDto, loopDto, loopListDto, LoopUpdateBody, runDto, runPageDto, schedulePreviewDto } from '../shared/contracts/loops';
import type { repoDto, repoListDto } from '../shared/contracts/repos';
import { ConsoleError, type ConsoleClient } from './console-client';
import { errorResult, textResult, type Tool } from './protocol';

type Loop = z.input<typeof loopDto>;
type LoopDetail = z.input<typeof loopDetailDto>;
type Run = z.input<typeof runDto>;
type Repo = z.input<typeof repoDto>;
type Probe = z.input<typeof probeEnvelopeDto>;

export type ToolContext = { client: ConsoleClient; repoPath: string };

const enc = encodeURIComponent;
const SUMMARY_CHARS = 600;
const cut = (text: string | null): string | null => (text !== null && text.length > SUMMARY_CHARS ? `${text.slice(0, SUMMARY_CHARS)}... (${text.length} characters; run_get gives the whole text)` : text);

/** The repository of this server in the console, and the rule that a tool only reaches a loop of that repository. */
class RepoScope {
  readonly #client: ConsoleClient;
  readonly path: string;
  #repo: Repo | null = null;

  constructor(ctx: ToolContext) {
    this.#client = ctx.client;
    this.path = ctx.repoPath;
  }

  /** The registered repo, or `null` when the console does not know the folder yet. */
  async find(): Promise<Repo | null> {
    if (this.#repo) return this.#repo;
    const { items } = await this.#client.request<z.input<typeof repoListDto>>('GET', '/repos');
    this.#repo = items.find((r) => r.path === this.path) ?? null;
    return this.#repo;
  }

  /** Registers the folder when it is new, so that an agent needs no person for the first loop. */
  async ensure(): Promise<Repo> {
    const found = await this.find();
    if (found) return found;
    try {
      this.#repo = await this.#client.request<Repo>('POST', '/repos', { body: { path: this.path } });
    } catch (err) {
      if (!(err instanceof ConsoleError) || err.code !== 'REPO_PATH_TAKEN') throw err;
      this.#repo = await this.find(); // another session registered it between the two calls
    }
    if (!this.#repo) throw new ConsoleError('REPO_NOT_FOUND', 404, `The console did not register ${this.path}`);
    return this.#repo;
  }

  async loop(id: string): Promise<LoopDetail> {
    const loop = await this.#client.request<LoopDetail>('GET', `/loops/${enc(id)}`);
    const repo = await this.find();
    if (!repo || loop.repo.id !== repo.id) {
      throw new ConsoleError('LOOP_NOT_IN_THIS_REPO', 403, `Loop ${id} is not a loop of ${this.path}. This server manages only the loops of that repository.`);
    }
    return loop;
  }

  async run(id: string): Promise<Run> {
    const run = await this.#client.request<Run>('GET', `/runs/${enc(id)}`);
    await this.loop(run.loopId);
    return run;
  }
}

// ---------------------------------------------------------------- what a tool answers

const runRow = (run: Run) => ({
  id: run.id,
  iteration: run.iteration,
  trigger: run.trigger,
  status: run.status,
  startedAt: run.startedAt,
  finishedAt: run.finishedAt,
  durationMs: run.durationMs,
  summary: cut(run.summary),
  error: cut(run.error),
  skipReason: run.skipReason,
  costUsd: run.costUsd,
  sessionId: run.sessionId,
  exitCode: run.exitCode,
});

const loopRow = (loop: Loop) => ({
  id: loop.id,
  name: loop.name,
  description: loop.description,
  status: loop.status,
  archived: loop.archivedAt !== null,
  cron: loop.cron,
  timezone: loop.timezone,
  nextRunAt: loop.nextRunAt,
  executor: loop.executor.kind,
  iterations: loop.iterations,
  runningRuns: loop.activeRuns.map((r) => ({ id: r.id, iteration: r.iteration, startedAt: r.startedAt })),
  lastRun: loop.lastRun ? runRow(loop.lastRun) : null,
});

const loopFull = (loop: Loop | LoopDetail) => ({
  ...loopRow(loop),
  prompt: loop.prompt,
  timeoutSec: loop.timeoutSec,
  maxConcurrent: loop.maxConcurrent,
  restartPolicy: loop.restartPolicy,
  executor: loop.executor,
  version: loop.version,
  currentActivePeriod: loop.currentExecution,
  ...('runCount' in loop ? { runCount: loop.runCount } : {}),
});

// ---------------------------------------------------------------- arguments

const loopId = z.string().min(1).describe('The id of a loop of this repository (loop_list gives the ids).');
const runId = z.string().min(1).describe('The id of a run (run_list gives the ids).');
const argv = z.array(z.string()).describe('A command as an argv array, started with no shell.');

const loopFields = {
  name: z.string().describe('The name of the loop, at most 80 characters. It must be new in the console, so say what the loop is for.'),
  prompt: z
    .string()
    .describe('What the agent does in one run. Each run is a fresh session with no memory of the last one, so the prompt must stand alone. Empty for a command loop.'),
  cron: z.string().describe('The schedule as a cron expression of 5 fields, such as "*/30 * * * *". The smallest unit is a minute. schedule_preview reads it back.'),
  description: z.string().describe('A note for people, at most 500 characters.'),
  timezone: z.string().describe('The IANA time zone of the cron expression. The default is Asia/Ho_Chi_Minh.'),
  timeoutSec: z.number().int().nullable().describe('The time limit of one run in seconds, 60 to 86400. null (the default) is no limit.'),
  maxConcurrent: z.number().int().describe('How many runs of the loop can go at the same time, 1 to 10. The default is 1: a fire while a run still goes is skipped.'),
  restartPolicy: z.enum(['stop', 'resume']).describe('What a restart of the console does with the loop while it is active: stop it (the default) or keep it active.'),
  executor: z
    .strictObject({
      kind: z.string().describe('"claude" (an agent session, the default) or "command" (one command, no agent).'),
      config: z.record(z.string(), z.unknown()).optional().describe('claude: { model: opus|sonnet|haiku, effort: low|medium|high|xhigh|max }. command: { argv: [...], timeoutSec? }. executor_list gives the schemas.'),
    })
    .describe('What a run starts. Leave it out for a claude loop with the model opus and the effort medium.'),
};

// ---------------------------------------------------------------- the tools

function define<S extends z.ZodType>(def: { name: string; description: string; input: S; readOnly: boolean; run(args: z.output<S>): Promise<unknown> }): Tool {
  return {
    name: def.name,
    description: def.description,
    inputSchema: z.toJSONSchema(def.input, { io: 'input' }) as Record<string, unknown>,
    readOnly: def.readOnly,
    async call(raw) {
      const parsed = def.input.safeParse(raw);
      if (!parsed.success) return errorResult(`INVALID_ARGUMENTS: ${z.prettifyError(parsed.error)}`);
      try {
        return textResult(JSON.stringify(await def.run(parsed.data), null, 2));
      } catch (err) {
        if (!(err instanceof ConsoleError)) throw err;
        return errorResult(`${err.code}: ${err.message}${err.details === undefined ? '' : `\n${JSON.stringify(err.details)}`}`);
      }
    },
  };
}

export function buildTools(ctx: ToolContext): Tool[] {
  const { client } = ctx;
  const scope = new RepoScope(ctx);
  const none = z.strictObject({});
  const one = z.strictObject({ loopId });

  /** A loop action with no body: check the scope, post, answer the loop as it is afterwards. */
  const action = (name: string, path: string, description: string) =>
    define({
      name,
      description,
      input: one,
      readOnly: false,
      async run(args) {
        await scope.loop(args.loopId);
        await client.request('POST', `/loops/${enc(args.loopId)}/${path}`);
        return loopFull(await scope.loop(args.loopId));
      },
    });

  return [
    define({
      name: 'repo_status',
      description: 'Says which repository this server works for, whether the console knows it, and how many loops it has there. Call it first when you are not sure that the console runs.',
      input: none,
      readOnly: true,
      async run() {
        const repo = await scope.find();
        const loops = repo ? (await client.request<z.input<typeof loopListDto>>('GET', '/loops', { query: { repoId: repo.id } })).items : [];
        return {
          console: client.baseUrl,
          repo: { path: scope.path, registered: repo !== null, id: repo?.id ?? null, name: repo?.name ?? null },
          loops: { total: loops.length, active: loops.filter((l) => l.status === 'active').length },
        };
      },
    }),
    define({
      name: 'loop_list',
      description: 'Lists the loops of this repository: state, schedule, next run, running runs and the last run with its summary.',
      input: z.strictObject({
        status: z.enum(['active', 'stopped']).optional().describe('Only the loops in this state.'),
        archived: z.boolean().optional().describe('true lists only the archived loops. The default lists the loops that are not archived.'),
        q: z.string().optional().describe('Only the loops whose name holds this text.'),
      }),
      readOnly: true,
      async run(args) {
        const repo = await scope.find();
        if (!repo) return { loops: [] };
        const { items } = await client.request<z.input<typeof loopListDto>>('GET', '/loops', { query: { ...args, repoId: repo.id } });
        return { loops: items.map(loopRow) };
      },
    }),
    define({
      name: 'loop_get',
      description: 'One loop in full: the prompt, the executor, the figures of its current active period, its version and its probe.',
      input: one,
      readOnly: true,
      async run(args) {
        const loop = await scope.loop(args.loopId);
        const { probe } = await client.request<Probe>('GET', `/loops/${enc(args.loopId)}/probe`);
        return { ...loopFull(loop), probe };
      },
    }),
    define({
      name: 'loop_create',
      description:
        'Makes a loop in this repository; the console registers the repository first when it is new. A loop is a prompt plus a schedule: each fire starts one fresh agent session in the repository, with full permissions and no person watching, and each run costs usage. The new loop is stopped unless start is true.',
      input: z.strictObject({
        name: loopFields.name,
        prompt: loopFields.prompt,
        cron: loopFields.cron,
        description: loopFields.description.optional(),
        timezone: loopFields.timezone.optional(),
        timeoutSec: loopFields.timeoutSec.optional(),
        maxConcurrent: loopFields.maxConcurrent.optional(),
        restartPolicy: loopFields.restartPolicy.optional(),
        executor: loopFields.executor.optional(),
        start: z.boolean().optional().describe('true starts the loop at once: the first run begins now, the next ones follow the schedule.'),
      }),
      readOnly: false,
      async run({ start, ...fields }) {
        const repo = await scope.ensure();
        let loop = await client.request<Loop>('POST', '/loops', { body: { ...fields, repoId: repo.id } });
        if (start) loop = await client.request<Loop>('POST', `/loops/${enc(loop.id)}/start`);
        return loopFull(loop);
      },
    }),
    define({
      name: 'loop_update',
      description: 'Changes the fields that you give and keeps the others. A new prompt or executor holds from the next run; a run that goes on keeps the old ones. A new schedule moves the next run.',
      input: z.strictObject({
        loopId,
        name: loopFields.name.optional(),
        prompt: loopFields.prompt.optional(),
        cron: loopFields.cron.optional(),
        description: loopFields.description.optional(),
        timezone: loopFields.timezone.optional(),
        timeoutSec: loopFields.timeoutSec.optional(),
        maxConcurrent: loopFields.maxConcurrent.optional(),
        restartPolicy: loopFields.restartPolicy.optional(),
        executor: loopFields.executor.optional(),
      }),
      readOnly: false,
      async run({ loopId: id, ...changes }) {
        const now = await scope.loop(id);
        const body: LoopUpdateBody = {
          name: changes.name ?? now.name,
          description: changes.description ?? now.description,
          prompt: changes.prompt ?? now.prompt,
          repoId: now.repo.id,
          cron: changes.cron ?? now.cron,
          timezone: changes.timezone ?? now.timezone,
          timeoutSec: changes.timeoutSec !== undefined ? changes.timeoutSec : now.timeoutSec,
          maxConcurrent: changes.maxConcurrent ?? now.maxConcurrent,
          restartPolicy: changes.restartPolicy ?? now.restartPolicy,
          executor: changes.executor ?? now.executor,
          version: now.version,
        };
        return loopFull(await client.request<Loop>('PUT', `/loops/${enc(id)}`, { body }));
      },
    }),
    action('loop_start', 'start', 'Starts a stopped loop: a new active period opens, the first run begins now and the next ones follow the schedule (a loop with a probe: the probe decides).'),
    action('loop_stop', 'stop', 'Stops an active loop: its running runs are cancelled within 5 seconds and no run starts until loop_start.'),
    action('loop_archive', 'archive', 'Hides a stopped loop from the default list and keeps its history. Stop the loop first.'),
    action('loop_restore', 'restore', 'Brings an archived loop back, stopped.'),
    define({
      name: 'run_list',
      description: 'The runs of a loop, newest first, one page at a time: state, times, summary, error, cost and session id.',
      input: z.strictObject({
        loopId,
        limit: z.number().int().min(1).max(100).optional().describe('Runs in a page, 1 to 100. The default is 20.'),
        cursor: z.string().optional().describe('The nextCursor of the page before, for the next page.'),
      }),
      readOnly: true,
      async run(args) {
        await scope.loop(args.loopId);
        const page = await client.request<z.input<typeof runPageDto>>('GET', `/loops/${enc(args.loopId)}/runs`, { query: { limit: args.limit, cursor: args.cursor } });
        return { runs: page.items.map(runRow), nextCursor: page.nextCursor };
      },
    }),
    define({
      name: 'run_get',
      description: 'One run in full: the whole summary and error, the prompt that it used, its executor, and the session id (in the repository, `claude --resume <sessionId>` opens the session).',
      input: z.strictObject({ runId }),
      readOnly: true,
      run: (args) => scope.run(args.runId),
    }),
    define({
      name: 'run_logs',
      description: 'The stored log lines of a run: the lifecycle lines of an agent run, or the output of a command run. It gives the last lines; after pages forward from a sequence number.',
      input: z.strictObject({
        runId,
        after: z.number().int().min(0).optional().describe('Only the lines with a sequence number above this one. The default is 0: every line.'),
        limit: z.number().int().min(1).max(1000).optional().describe('At most this many lines, the last ones. The default is 200.'),
      }),
      readOnly: true,
      async run(args) {
        await scope.run(args.runId);
        const { items } = await client.request<z.input<typeof logListDto>>('GET', `/runs/${enc(args.runId)}/logs`, { query: { after: args.after ?? 0 } });
        const lines = items.slice(-(args.limit ?? 200));
        return { lines: lines.map((l) => ({ seq: l.seq, at: l.at, level: l.level, message: l.message })), omittedBefore: items.length - lines.length };
      },
    }),
    define({
      name: 'probe_set',
      description:
        'Saves the probe of a stopped loop. A probe is a command that the console calls again and again; its last output line says whether a run starts and for which task, so the loop follows a goal and not only a clock. docs/ARCHITECTURE.md of the Castraferrum checkout ("The probe tick") has the line format. Most loops need no probe.',
      input: z.strictObject({
        loopId,
        command: argv,
        claim: argv.optional(),
        release: argv.optional(),
        resources: z.array(z.strictObject({ name: z.string(), check: argv, everySec: z.number().int() })).optional(),
        laneEnv: z.record(z.string(), z.string()).optional(),
        laneBasePort: z.number().int().nullable().optional(),
        restartPolicy: loopFields.restartPolicy.optional(),
        tokenBudget: z.number().int().nullable().optional().describe('The token limit of the loop, 1 or more; null is no limit.'),
      }),
      readOnly: false,
      async run({ loopId: id, ...body }) {
        await scope.loop(id);
        return client.request<Probe>('PUT', `/loops/${enc(id)}/probe`, { body });
      },
    }),
    define({
      name: 'probe_remove',
      description: 'Deletes the probe of a stopped loop, so that only its schedule starts runs.',
      input: one,
      readOnly: false,
      async run(args) {
        await scope.loop(args.loopId);
        await client.request('DELETE', `/loops/${enc(args.loopId)}/probe`);
        return { probe: null };
      },
    }),
    define({
      name: 'schedule_preview',
      description: 'Reads a cron expression back as a sentence with its next five runs. Use it before loop_create to check a schedule.',
      input: z.strictObject({ cron: loopFields.cron, timezone: loopFields.timezone.optional() }),
      readOnly: true,
      run: (args) => client.request<z.input<typeof schedulePreviewDto>>('GET', '/schedule/preview', { query: { cron: args.cron, tz: args.timezone, lang: 'en' } }),
    }),
    define({
      name: 'executor_list',
      description: 'The executors of the console with the JSON Schema of their config.',
      input: none,
      readOnly: true,
      async run() {
        const { items } = await client.request<z.input<typeof executorListDto>>('GET', '/executors');
        return { executors: items.map((e) => ({ kind: e.kind, label: e.label, configSchema: e.configSchema })) };
      },
    }),
  ];
}

/** The text that a client shows its agent about the whole server. */
export const instructions = (repoPath: string): string =>
  [
    `Castraferrum is a local console that runs agent loops: a loop is a prompt plus a cron schedule, and each fire starts one fresh agent session in a repository. This server manages the loops of one repository only: ${repoPath}.`,
    'To make a loop: check the schedule with schedule_preview, then loop_create (start: true starts it at once). Follow it with loop_get, run_list and run_logs. Change it with loop_update and end it with loop_stop.',
    'A run works alone with full permissions and costs usage on each fire. Write a prompt that stands alone, pick the slowest schedule that does the job, and stop a loop whose work is done.',
  ].join('\n');
