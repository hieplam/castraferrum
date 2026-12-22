// Settings and prompt of one loop (spec 5.3, `/loops/:id/settings`): repo with its path, schedule with its time zone, agent, runs
// at the same time, time limit, the loop's own resume command (if it has one) and the full prompt; Edit settings is the page's main action (the action bar on the phone, the
// head from 640px). The loop page's side card shows the same settings compactly with the prompt cut after five lines.
import { Link, useNavigate } from 'react-router';
import type { LoopDetailDto } from '../../../shared/contracts/loops';
import type { ProbeDto } from '../../../shared/contracts/goal-loop';
import { PROBE_EVERY_SEC } from '../../../shared/domain/goal-loop';
import { useLoop } from '../../data/loops';
import { useProbe } from '../../data/probe';
import type { MessageKey } from '../../prefs/messages';
import { useT } from '../../prefs/prefs';
import { Button } from '../../ui/kit/Button';
import { Cell, RowCell } from '../../ui/kit/Group';
import { ActionBar, PageHead, useLayout } from '../../ui/kit/Layout';
import { executorSummary, fmtSpan, scheduleSentence } from './format';
import { errorTitle, PageNotFound, PageSkeleton, PushedPage } from './PushedPage';

/** One setting. Each text is one string, so it is drawn as one run of text. `data` = a command, in the data font. */
type Row = { testId?: string; label: MessageKey; value: string; meta?: string; data?: boolean };

/** The resume command of the loop's own, or nothing: a loop without one takes the default of Settings and has no row. */
function ownResumeCommand({ kind, config }: LoopDetailDto['executor']): string | null {
  const own = kind === 'claude' ? (config as { resumeCommand?: unknown } | null)?.resumeCommand : null;
  return typeof own === 'string' ? own : null;
}

/** `probe` = the loop's probe, if it has one: the schedule row then names the probe period, with no cron and no time zone. */
function useRows(loop: LoopDetailDto, probe: ProbeDto | null): Row[] {
  const t = useT();
  const resume = ownResumeCommand(loop.executor);
  return [
    { testId: 'config-repo', label: 'loopSettings.repo', value: loop.repo.name, meta: loop.repo.path },
    probe
      ? { label: 'loopSettings.schedule', value: t('goalLoop.probe.every', { s: PROBE_EVERY_SEC }) }
      : { label: 'loopSettings.schedule', value: scheduleSentence(loop.cron, t.lang), meta: loop.timezone },
    { testId: 'config-executor', label: 'loopSettings.agent', value: executorSummary(t, loop.executor.kind, loop.executor.config) },
    { testId: 'config-concurrent', label: 'loopSettings.parallel', value: t('loopSettings.atMost', { n: loop.maxConcurrent }) },
    { testId: 'config-timeout', label: 'loopSettings.limit', value: loop.timeoutSec === null ? t('loopSettings.noLimit') : fmtSpan(t, loop.timeoutSec) },
    ...(resume === null ? [] : [{ testId: 'config-resume-command', label: 'loopSettings.resumeCommand' as const, value: resume, data: true }]),
  ];
}

/** The side card of the loop page (from 1024px): compact definitions, the prompt cut after five lines, Edit settings. */
export function SettingsCard({ loop, probe }: { loop: LoopDetailDto; probe: ProbeDto | null }) {
  const t = useT();
  const navigate = useNavigate();
  const rows = useRows(loop, probe);
  return (
    <div className="card is-pad">
      <div className="section-head">
        <h2>{t('loopSettings.title')}</h2>
      </div>
      {rows.map((r) => (
        <div className="def is-compact" data-testid={r.testId} key={r.label}>
          <b>{t(r.label)}</b>
          {r.testId === 'config-repo' ? (
            <>
              <strong data-raw="">{r.value}</strong>
              {r.meta ? (
                <span className="data" data-raw="">
                  {r.meta}
                </span>
              ) : null}
            </>
          ) : r.data ? (
            <span className="data" data-raw="">
              {r.value}
            </span>
          ) : (
            <span>{r.meta ? `${r.value} · ${r.meta}` : r.value}</span>
          )}
        </div>
      ))}
      <div className="def is-compact">
        <b>{t('loopSettings.prompt')}</b>
        <pre className="code is-clamped" data-raw="" data-testid="loop-prompt">
          {loop.prompt}
        </pre>
      </div>
      <Link className="link" to={`/loops/${loop.id}/settings`} data-testid="loop-prompt-full">
        {t('loopSettings.fullPrompt')}
      </Link>
      <Button block onClick={() => navigate(`/loops/${loop.id}/edit`)}>
        {t('loopSettings.edit')}
      </Button>
    </div>
  );
}

function SettingsBody({ loop, probe }: { loop: LoopDetailDto; probe: ProbeDto | null }) {
  const t = useT();
  const navigate = useNavigate();
  const phone = useLayout() === 'phone';
  const rows = useRows(loop, probe);
  const edit = (
    <Button variant="primary" size={phone ? 'lg' : undefined} block={phone} onClick={() => navigate(`/loops/${loop.id}/edit`)} data-testid="loop-edit">
      {t('loopSettings.edit')}
    </Button>
  );
  return (
    <PushedPage back={{ to: `/loops/${loop.id}`, label: <span data-raw="">{loop.name}</span> }} narrow testId="loop-settings-page">
      <PageHead title={t('loopSettings.title')}>{phone ? null : edit}</PageHead>
      <div className="group">
        {rows.map((r) =>
          // A command is long: it goes on the line under its title, not at the trailing edge.
          r.data ? (
            // Not `Cell meta={<span>}`: the system keeps a span in a meta line on one line, and a long command must wrap.
            <RowCell key={r.label} testId={r.testId}>
              <span className="cell-main">
                <span className="cell-title is-plain">{t(r.label)}</span>
                <span className="cell-meta is-data" data-raw="">
                  {r.value}
                </span>
              </span>
            </RowCell>
          ) : (
            <Cell key={r.label} testId={r.testId} title={t(r.label)} plain meta={r.meta} value={r.testId === 'config-repo' ? <span data-raw="">{r.value}</span> : r.value} />
          ),
        )}
      </div>
      <p className="group-cap">{t('loopSettings.prompt')}</p>
      <pre className="code" data-raw="" data-testid="loop-prompt">
        {loop.prompt}
      </pre>
      {phone ? <ActionBar>{edit}</ActionBar> : null}
    </PushedPage>
  );
}

export function LoopSettingsView({ id }: { id: string }) {
  const t = useT();
  const q = useLoop(id);
  const probe = useProbe(id);
  if (q.isPending || probe.isPending) return <PageSkeleton />;
  if (q.isError) return <PageNotFound title={errorTitle(t, q.error, 'error.LOOP_NOT_FOUND')} />;
  return <SettingsBody loop={q.data} probe={probe.data ?? null} />;
}
