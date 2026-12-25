import { spawn, type ChildProcess } from 'node:child_process';
import { statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import type { ExecutionEvent, ExecutionInput, ExecutorDescriptor, LoopExecutor } from '../../../ports/executor';
import { killTree } from '../../process/node-command-runner';
import { spawnErrorText } from '../../process/spawn-error';

// The command executor (kind `command`): one run is one command, started with no shell in the repo of the loop. It starts no model
// session, so it never emits a `session` event. Each output line is a log line; the result carries the exit code and the last
// line of the output. Exit code 0 is a succeeded run, any other code is a failed run.

/** The longest argv the config takes, and the longest argument. */
const ARGV_MAX = 64;
const ARG_MAX = 4000;
/** The config timeout has the range of the loop timeout's upper end (one day), and starts at one second. */
const TIMEOUT_MAX = 86_400;

export const commandConfigSchema = z.object({
  /** The program and its arguments. There is no shell: a space stays inside its argument, and `&&` is only text. */
  argv: z.array(z.string().min(1).max(ARG_MAX)).min(1).max(ARGV_MAX),
  /** Seconds the command may run. Empty means only the time limit of the loop holds. */
  timeoutSec: z.number().int().min(1).max(TIMEOUT_MAX).optional(),
});
export type CommandConfig = z.infer<typeof commandConfigSchema>;

export type CommandExecutorOptions = {
  /** How long a command gets after SIGTERM before SIGKILL. Defaults to 1 000 ms; tests shorten it. */
  killGraceMs?: number;
  /** The most output lines one run writes to its log. The lines after it are counted, not stored. Defaults to 5 000. */
  maxLogLines?: number;
};

/** The longest log line; a longer line is cut. */
const LINE_MAX = 4000;

type Ended = { code: number | null; signal: NodeJS.Signals | null } | { spawnError: string };

export class CommandExecutor implements LoopExecutor {
  readonly kind = 'command';
  readonly #killGraceMs: number;
  readonly #maxLogLines: number;

  constructor(opts: CommandExecutorOptions = {}) {
    this.#killGraceMs = opts.killGraceMs ?? 1000;
    this.#maxLogLines = opts.maxLogLines ?? 5000;
  }

  describe(): ExecutorDescriptor {
    // SIGTERM, the grace time, SIGKILL, then the streams close.
    return { kind: this.kind, label: 'Command', configSchema: commandConfigSchema, cancelWithinMs: this.#killGraceMs + 2000, needsPrompt: false };
  }

  execute(input: ExecutionInput, signal: AbortSignal): AsyncIterable<ExecutionEvent> {
    // Do not throw synchronously: every error (including a bad config) surfaces during iteration.
    return this.#run(input, signal);
  }

  async *#run(input: ExecutionInput, signal: AbortSignal): AsyncGenerator<ExecutionEvent> {
    const cfg = commandConfigSchema.parse(input.config ?? {});
    if (signal.aborted) return;
    if (!isDirectory(input.cwd)) {
      const error = `Repo does not exist: ${input.cwd}`;
      yield { type: 'log', level: 'error', message: error };
      yield { type: 'result', outcome: 'failed', error };
      return;
    }
    const [program, ...args] = cfg.argv as [string, ...string[]];
    yield { type: 'log', level: 'info', message: `Start round #${input.iteration} · command ${cfg.argv.map(quoteArg).join(' ')}` };

    // A queue between the child process (which pushes) and this generator (which pulls).
    const queue: ExecutionEvent[] = [];
    let wake: (() => void) | null = null;
    const notify = () => {
      wake?.();
      wake = null;
    };
    // Written by the process callbacks, so it sits in an object that the compiler does not narrow.
    const state: { ended: Ended | null } = { ended: null };
    let lastLine: string | null = null;
    let lines = 0;
    let timedOut = false;

    // Its own process group, so a kill reaches the children of the command too.
    const child = spawn(program, args, { cwd: input.cwd, env: { ...process.env, ...input.env }, shell: false, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const kill = this.#killer(child);
    const onLine = (level: 'info' | 'warn') => (raw: string) => {
      const line = raw.length > LINE_MAX ? `${raw.slice(0, LINE_MAX)}…` : raw;
      if (line.trim() !== '') lastLine = line;
      lines++;
      if (lines <= this.#maxLogLines) queue.push({ type: 'log', level, message: line });
      notify();
    };
    const readers = [child.stdout, child.stderr].map((stream, i) => {
      const rl = createInterface({ input: stream!, crlfDelay: Infinity });
      rl.on('line', onLine(i === 0 ? 'info' : 'warn'));
      return new Promise<void>((resolve) => rl.once('close', () => resolve()));
    });
    child.once('error', (err) => {
      state.ended ??= { spawnError: spawnErrorText(err) };
      notify();
    });
    // The exit of the program, then the end of both streams: a child that still holds a pipe does not hold back the result for ever,
    // because a kill takes the whole process group, and a finished command with a living child gets the grace time.
    child.once('exit', (code, sig) => {
      const settle = setTimeout(() => kill.now(), this.#killGraceMs);
      void Promise.all(readers).then(() => {
        clearTimeout(settle);
        state.ended ??= { code, signal: sig };
        notify();
      });
    });

    const onAbort = () => {
      kill.gently();
      notify();
    };
    signal.addEventListener('abort', onAbort, { once: true });
    const limit =
      cfg.timeoutSec === undefined
        ? null
        : setTimeout(() => {
            timedOut = true;
            kill.gently();
          }, cfg.timeoutSec * 1000);

    try {
      for (;;) {
        while (queue.length > 0) {
          if (signal.aborted) return;
          yield queue.shift()!;
        }
        if (signal.aborted) return;
        if (state.ended) break;
        await new Promise<void>((resolve) => (wake = resolve));
      }
      const done = state.ended;
      if (lines > this.#maxLogLines) yield { type: 'log', level: 'warn', message: `${lines - this.#maxLogLines} more output lines are not in this log` };
      const summary = lastLine ?? undefined;
      if ('spawnError' in done) {
        const error = `Cannot start the command: ${done.spawnError}`;
        yield { type: 'log', level: 'error', message: error };
        yield { type: 'result', outcome: 'failed', error };
      } else if (timedOut) {
        const error = `Timed out (${cfg.timeoutSec} seconds) - the command was stopped`;
        yield { type: 'log', level: 'warn', message: error };
        yield { type: 'result', outcome: 'timed_out', error, ...(summary === undefined ? {} : { summary }) };
      } else if (done.code === 0) {
        yield { type: 'log', level: 'info', message: 'End · exit code 0' };
        yield { type: 'result', outcome: 'succeeded', exitCode: 0, ...(summary === undefined ? {} : { summary }) };
      } else if (done.code !== null) {
        const error = `Exit code ${done.code}`;
        yield { type: 'log', level: 'error', message: `End · exit code ${done.code}` };
        yield { type: 'result', outcome: 'failed', error, exitCode: done.code, ...(summary === undefined ? {} : { summary }) };
      } else {
        const error = `The command was stopped by ${done.signal ?? 'a signal'}`;
        yield { type: 'log', level: 'error', message: error };
        yield { type: 'result', outcome: 'failed', error, ...(summary === undefined ? {} : { summary }) };
      }
    } finally {
      // Every way out (the result, an abort, a caller that stops reading) leaves no process behind.
      signal.removeEventListener('abort', onAbort);
      if (limit) clearTimeout(limit);
      if (!state.ended) kill.gently();
      else kill.done();
    }
  }

  /**
   * SIGTERM to the process group, then SIGKILL after the grace time. A group that is gone already is not an error. Windows has no
   * process groups and no SIGTERM (issue 614): there the whole tree of the command is killed at once.
   */
  #killer(child: ChildProcess): { gently(): void; now(): void; done(): void } {
    let timer: NodeJS.Timeout | null = null;
    const send = (sig: NodeJS.Signals) => {
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, sig);
      } catch {
        // no such process group: it ended by itself
      }
    };
    return {
      gently: () => {
        if (timer) return;
        if (process.platform === 'win32') return this.#killOnWindows(child);
        send('SIGTERM');
        timer = setTimeout(() => send('SIGKILL'), this.#killGraceMs);
        timer.unref();
      },
      now: () => (process.platform === 'win32' ? this.#killOnWindows(child) : send('SIGKILL')),
      done: () => {
        if (timer) clearTimeout(timer);
        timer = null;
      },
    };
  }

  /** The id of a process that ended can belong to another one, so only a command that still runs is killed. */
  #killOnWindows(child: ChildProcess): void {
    if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) killTree(child.pid);
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** An argument as the log shows it: quoted when it holds a space or a quote, so the argv can be read back. */
function quoteArg(arg: string): string {
  return /^[\w@%+=:,./-]+$/.test(arg) ? arg : JSON.stringify(arg);
}
