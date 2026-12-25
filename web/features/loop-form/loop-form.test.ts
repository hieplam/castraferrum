// Pure functions of the form: schedule builder <-> cron (round-trip, field errors, Advanced) and form <-> request body / server errors.
import { describe, expect, it } from 'vitest';
import { nextRuns } from '../../../shared/domain/schedule';
import { changedParts, cronOf, emptyValues, errorsFromIssues, toBody, valuesFromLoop } from './form-model';
import { draftFromCron, evaluateDraft, switchKind, toggleDay, type ScheduleDraft } from './schedule-draft';
import type { LoopDto } from '../../../shared/contracts/loops';
import { FAKE_REPO } from '../../api/fake-loops-api';

const NOW = new Date('2026-10-18T14:00:42+07:00');
const TZ = 'Asia/Ho_Chi_Minh';
const ok = (d: ScheduleDraft) => {
  const r = evaluateDraft(d, TZ, NOW, 'en');
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r;
};

describe('schedule builder (UC-02)', () => {
  it('Mon, Wed, Fri at 08:30 -> 30 8 * * 1,3,5 + the sentence + the next 5 runs of the domain', () => {
    let d = switchKind(draftFromCron('*/30 * * * *'), 'weekly');
    d = toggleDay(toggleDay(d, 5), 3); // Monday is on by default
    d = { ...d, time: '08:30' };
    const r = ok(d);
    expect(r.cron).toBe('30 8 * * 1,3,5');
    expect(r.description).toBe('At 08:30 on Monday, Wednesday, Friday');
    expect(r.nextRuns).toEqual(nextRuns('30 8 * * 1,3,5', TZ, NOW, 5));
  });

  it.each([
    ['*/30 * * * *', 'minutes'],
    ['*/7 * * * *', 'minutes'],
    ['5 */2 * * *', 'hours'],
    ['30 8 * * *', 'daily'],
    ['30 8 * * 1,3,5', 'weekly'],
    ['0 9 31 * *', 'monthly'],
    ['0 9-17/2 * * 1-5', 'advanced'],
  ] as const)('reopening %s -> kind %s, rebuilds exactly the cron (round-trip)', (cron, kind) => {
    const d = draftFromCron(cron);
    expect(d.kind).toBe(kind);
    expect(cronOf(d)).toBe(cron);
    expect(ok(d).autoAdvanced).toBe(kind === 'advanced');
  });

  it('keeps the text the user typed ("05") and switching kind does not lose the fields of another kind', () => {
    const d = draftFromCron('5 */2 * * *');
    expect([d.hours, d.atMinute]).toEqual(['2', '05']);
    const back = switchKind(switchKind(d, 'daily'), 'hours');
    expect(cronOf(back)).toBe('5 */2 * * *');
  });

  it('switching to Advanced carries the cron being built', () => {
    expect(switchKind(draftFromCron('30 8 * * *'), 'advanced').cron).toBe('30 8 * * *');
  });

  it('an error lands on exactly its field: minute out of range, malformed time, no weekday chosen, day 32, a mistyped cron, an unknown time zone', () => {
    const err = (d: ScheduleDraft, tz = TZ) => {
      const r = evaluateDraft(d, tz, NOW, 'en');
      return r.ok ? {} : r.errors;
    };
    const base = draftFromCron('*/30 * * * *');
    expect(Object.keys(err({ ...base, minutes: '0' }))).toEqual(['minutes']);
    expect(Object.keys(err({ ...base, kind: 'daily', time: 'eight' }))).toEqual(['time']);
    expect(Object.keys(err({ ...base, kind: 'hours', hours: '2', atMinute: '75' }))).toEqual(['atMinute']);
    expect(err({ ...base, kind: 'weekly', days: [] }).days).toBe('Pick at least one day of the week');
    expect(Object.keys(err({ ...base, kind: 'monthly', day: '32' }))).toEqual(['day']);
    expect(err({ ...base, kind: 'advanced', cron: '61 8 * * 1-5' }).cron).toBe('Invalid minute field: "61" (accepts 0–59)');
    expect(Object.keys(err(base, 'Mars/Olympus'))).toEqual(['timezone']);
  });

  it('domain warnings: */7, day 31', () => {
    expect(ok(draftFromCron('*/7 * * * *')).warnings.map((w) => w.code)).toEqual(['unevenMinuteStep']);
    expect(ok(draftFromCron('0 9 31 * *')).warnings.map((w) => w.code)).toEqual(['missingMonthDay']);
  });
});

const LOOP: LoopDto = {
  id: '4f0b2c6e-9a51-4d7e-8c3a-1e2f7b9d0a64',
  name: 'Game pilot backlog',
  description: 'description',
  prompt: 'prompt',
  repo: FAKE_REPO,
  cron: '30 8 * * 1,3,5',
  timezone: TZ,
  timeoutSec: 900,
  maxConcurrent: 1,
  restartPolicy: 'stop',
  executor: { kind: 'mock', config: { durationSec: 100, failRate: 5 } },
  status: 'stopped',
  nextRunAt: null,
  version: 3,
  createdAt: NOW,
  updatedAt: NOW,
  archivedAt: null,
  iterations: 0,
  executionCount: 0,
  currentExecution: null,
  activeRun: null,
  activeRuns: [],
  lastRun: null,
};

describe('form model (UC-01, UC-09)', () => {
  it('new form: the phase 2 spec defaults (every 30 minutes, Asia/Ho_Chi_Minh, no repo chosen, Claude opus / medium, empty timeout = no limit)', () => {
    expect(toBody({ ...emptyValues(), name: 'a', prompt: 'b' })).toEqual({
      name: 'a',
      description: '',
      prompt: 'b',
      cron: '*/30 * * * *',
      timezone: TZ,
      timeoutSec: null,
      maxConcurrent: 1,
      executor: { kind: 'claude', config: { model: 'opus', effort: 'medium' } },
    });
  });

  it('choose a repo + Claude haiku / low + timeout 600 -> the right request body; reopening a Claude loop gives the right fields', () => {
    const body = toBody({ ...emptyValues(), repoId: FAKE_REPO.id, name: 'a', prompt: 'b', model: 'haiku', effort: 'low', timeoutSec: '600' });
    expect(body).toMatchObject({ repoId: FAKE_REPO.id, timeoutSec: 600, executor: { kind: 'claude', config: { model: 'haiku', effort: 'low' } } });
    const v = valuesFromLoop({ ...LOOP, timeoutSec: null, executor: { kind: 'claude', config: { model: 'sonnet', effort: 'max' } } });
    expect([v.executorKind, v.model, v.effort, v.timeoutSec]).toEqual(['claude', 'sonnet', 'max', '']);
  });

  it('opening a saved loop and saving it unchanged -> every field the same', () => {
    const body = toBody(valuesFromLoop(LOOP));
    expect(body).toEqual({ repoId: FAKE_REPO.id, name: LOOP.name, description: LOOP.description, prompt: LOOP.prompt, cron: LOOP.cron, timezone: TZ, timeoutSec: 900, maxConcurrent: 1, executor: LOOP.executor });
  });

  it('maximum parallel runs: default 1; opening a loop with N = 3 gives field "3" and saves 3; empty -> 1; text -> 0 (the server reports out of range at the field); a server error -> field maxConcurrent; a different N is a different part on conflict', () => {
    expect(emptyValues().maxConcurrent).toBe('1');
    const v = valuesFromLoop({ ...LOOP, maxConcurrent: 3 });
    expect(v.maxConcurrent).toBe('3');
    expect(toBody(v).maxConcurrent).toBe(3);
    expect(toBody({ ...v, maxConcurrent: ' ' }).maxConcurrent).toBe(1);
    expect(toBody({ ...v, maxConcurrent: 'three' }).maxConcurrent).toBe(0);
    expect(errorsFromIssues([{ field: 'maxConcurrent', code: 'outOfRange', message: 'x' }]).errors).toEqual({ maxConcurrent: 'val.maxConcurrentRange' });
    expect(changedParts(LOOP, { ...LOOP, maxConcurrent: 2 })).toEqual(['maxConcurrent']);
  });

  it('empty timeout = no limit (null); text -> 0 so the server reports the error at the field; a Mock field with text -> NaN (never silently the default)', () => {
    expect(toBody({ ...emptyValues(), timeoutSec: '' }).timeoutSec).toBeNull();
    expect(toBody({ ...emptyValues(), timeoutSec: 'abc' }).timeoutSec).toBe(0);
    const body = toBody({ ...emptyValues(), executorKind: 'mock', failRate: 'abc' });
    expect((body.executor?.config as { failRate: number }).failRate).toBeNaN();
  });

  it('server error -> field + sentence translated by code; an odd field goes to `rest`', () => {
    const { errors, rest } = errorsFromIssues([
      { field: 'name', code: 'required', message: 'x' },
      { field: 'repoId', code: 'unknownRepo', message: 'x' },
      { field: 'prompt', code: 'tooLong', message: 'x' },
      { field: 'timeoutSec', code: 'outOfRange', message: 'x' },
      { field: 'executor.config.failRate', code: 'invalid', message: 'x' },
      { field: 'executor.config.durationSec', code: 'invalid', message: 'x' },
      { field: 'cron', code: 'invalid', message: 'x' },
      { field: 'version', code: 'required', message: 'x' },
    ]);
    expect(errors).toEqual({
      name: 'val.required',
      repo: 'val.repoRequired',
      prompt: 'val.promptTooLong',
      timeoutSec: 'val.timeoutRangeOptional',
      failRate: 'val.failRange',
      durationSec: 'val.durRange',
      schedule: 'error.INVALID_CRON',
    });
    expect(rest.map((i) => i.field)).toEqual(['version']);
  });

  it('UC-43 a command loop: one argument per line -> argv (a space stays in its argument, blank lines dropped); the limit only when typed; reopening gives the lines back; server errors land on the command fields', () => {
    const typed = { ...emptyValues(), repoId: FAKE_REPO.id, name: 'nightly', executorKind: 'command', command: 'node\nscripts/check.mjs\n\n--name=a b\n' };
    expect(toBody(typed)).toMatchObject({ prompt: '', executor: { kind: 'command', config: { argv: ['node', 'scripts/check.mjs', '--name=a b'] } } });
    expect((toBody(typed).executor?.config as object)).not.toHaveProperty('timeoutSec');
    expect(toBody({ ...typed, commandTimeoutSec: '150' }).executor).toEqual({ kind: 'command', config: { argv: ['node', 'scripts/check.mjs', '--name=a b'], timeoutSec: 150 } });
    // Text that is not a number goes to the server as NaN (JSON null), so the server reports the field: never silently no limit.
    expect((toBody({ ...typed, commandTimeoutSec: 'soon' }).executor?.config as { timeoutSec: number }).timeoutSec).toBeNaN();

    const v = valuesFromLoop({ ...LOOP, prompt: '', executor: { kind: 'command', config: { argv: ['npm', 'run', 'check'], timeoutSec: 90 } } });
    expect([v.executorKind, v.command, v.commandTimeoutSec]).toEqual(['command', 'npm\nrun\ncheck', '90']);
    expect(toBody(v).executor).toEqual({ kind: 'command', config: { argv: ['npm', 'run', 'check'], timeoutSec: 90 } });
    expect(valuesFromLoop(LOOP).command).toBe('');

    expect(
      errorsFromIssues([
        { field: 'executor.config.argv', code: 'invalid', message: 'x' },
        { field: 'executor.config.timeoutSec', code: 'invalid', message: 'x' },
      ]).errors,
    ).toEqual({ command: 'val.commandRequired', commandTimeoutSec: 'val.commandTimeoutRange' });
  });

  it('conflict: shows the part that differs between the two versions', () => {
    expect(changedParts(LOOP, { ...LOOP, prompt: 'other', cron: '*/15 * * * *' })).toEqual(['prompt', 'schedule']);
    expect(changedParts(LOOP, { ...LOOP, executor: { kind: 'mock', config: { durationSec: 100, failRate: 6 } } })).toEqual(['executor']);
  });

  it('conflict: a config saved before `resumeCommand` existed does not differ from the same config with `resumeCommand: null`', () => {
    const claude = (config: Record<string, unknown>) => ({ ...LOOP, executor: { kind: 'claude', config: { model: 'opus', effort: 'high', ...config } } });
    expect(changedParts(claude({}), claude({ resumeCommand: null }))).toEqual([]);
    expect(changedParts(claude({}), claude({ resumeCommand: 'claude --resume {sessionId} --verbose' }))).toEqual(['executor']);
  });
});

describe('the resume command of a Claude loop (open-in-terminal spec D4)', () => {
  const VERBOSE = 'claude --resume {sessionId} --verbose';
  const claude = (config: Record<string, unknown>) => ({ ...LOOP, executor: { kind: 'claude', config: { model: 'haiku', effort: 'low', ...config } } });
  const sentFor = (resumeCommand: string) => toBody({ ...emptyValues(), resumeCommand }).executor?.config;

  it('a typed command is sent; an empty field sends none, so the loop takes the default of Settings', () => {
    expect(sentFor(VERBOSE)).toEqual({ model: 'opus', effort: 'medium', resumeCommand: VERBOSE }); // source: spec D4
    expect(sentFor('')).toEqual({ model: 'opus', effort: 'medium' }); // source: spec D4
    expect(sentFor('   ')).toEqual({ model: 'opus', effort: 'medium' }); // assumed: only spaces is an empty field
    expect(sentFor(' x')).toEqual({ model: 'opus', effort: 'medium', resumeCommand: ' x' }); // assumed: any other text is sent as typed
    expect([emptyValues().resumeCommand, valuesFromLoop(claude({})).resumeCommand, valuesFromLoop(claude({ resumeCommand: null })).resumeCommand]).toEqual(['', '', '']); // source: spec D4
  });

  it('property: a saved command comes back from the editor as it was (any command that the server takes)', () => {
    // A fixed seed (mulberry32), so a failure repeats.
    let seed = 147;
    const random = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
    const pieces = ['claude', ' ', '--resume', '{sessionId}', '"', "'", '\\', ';', '&', '{', '}', '  ', '€', '🙂', '<b>', '--model'];
    for (let n = 0; n < 200; n++) {
      const around = () => Array.from({ length: Math.floor(random() * 6) }, () => pieces[Math.floor(random() * pieces.length)]).join('');
      const command = `${around()}{sessionId}${around()}`;
      const back = toBody(valuesFromLoop(claude({ resumeCommand: command }))).executor?.config as { resumeCommand?: string };
      expect(back.resumeCommand, JSON.stringify(command)).toBe(command); // source: spec D4
    }
  });

  it('a refusal of the server lands on the field, with the text of the Terminal settings', () => {
    const { errors, rest } = errorsFromIssues([{ field: 'executor.config.resumeCommand', code: 'missingSessionId', message: 'x' }]);
    expect(errors).toEqual({ resumeCommand: 'settings.terminal.err.missingSessionId' }); // source: spec D13
    expect(rest).toEqual([]);
  });
});

describe('time zone', () => {
  it('Asia/Ho_Chi_Minh has exactly one row even though the browser calls it Asia/Saigon; the label carries the UTC offset', async () => {
    const { tzOptions, tzLabel } = await import('./time-zones');
    const zones = tzOptions(TZ);
    expect(zones.filter((z) => z === TZ)).toHaveLength(1);
    expect(zones).not.toContain('Asia/Saigon');
    expect(zones).toContain('UTC');
    expect(tzLabel(TZ, NOW)).toBe('Asia/Ho_Chi_Minh (UTC+07:00)');
    expect(tzLabel('America/New_York', NOW)).toBe('America/New_York (UTC-04:00)');
  });

  // Safari and Bun give a zone back under the name that they were asked for, so only a table knows that two names are one zone.
  it('an old and a new name of one zone make one row, the one that the loop stored', async () => {
    const { tzOptions } = await import('./time-zones');
    for (const [old, now] of [['Asia/Calcutta', 'Asia/Kolkata'], ['Europe/Kiev', 'Europe/Kyiv'], ['Asia/Saigon', 'Asia/Ho_Chi_Minh']] as const) {
      for (const stored of [old, now]) expect(tzOptions(stored).filter((z) => z === old || z === now), stored).toContain(stored);
    }
    expect(tzOptions('Asia/Calcutta')).not.toContain('Asia/Kolkata');
    expect(tzOptions('Asia/Kolkata')).not.toContain('Asia/Calcutta');
    expect(tzOptions('Europe/Kiev')).not.toContain('Europe/Kyiv');
  });
});
