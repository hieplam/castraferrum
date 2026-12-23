// The Agent section of the editor (spec 5.6): the executor choice (only when the server offers more than one: Mock exists in
// test mode only), then for Claude the model and the effort, for Mock its duration and failure rate, for Command the command
// (one argument per line) and its own limit in seconds; the runs at the same time
// (a stepper) and the time limit (a row, empty = no limit); last, for Claude, the optional resume command. Effort has five values: the segmented control from 640px, and on the
// phone a row whose value opens the list of the five (a sheet).
import type { ExecutorDto as ExecutorDescriptorDto } from '../../../shared/contracts/loops';
import { useTerminalSettings } from '../../data/settings';
import { fmtDuration } from '../../prefs/format';
import { useT } from '../../prefs/prefs';
import { FieldCell, Input, Segmented, StepperCell, Textarea, type Hint } from '../../ui/kit/Field';
import { Icon } from '../../ui/kit/Icon';
import { useLayout } from '../../ui/kit/Layout';
import { Menu } from '../../ui/kit/Overlay';
import { resumeLineHints } from '../settings/resume-line';
import { EFFORTS, resumeCommandIssue, type FormField, type FormValues } from './form-model';

/** The models in the order the editor shows them. */
const MODEL_ORDER = ['haiku', 'sonnet', 'opus'] as const;

/**
 * The resume command of a Claude loop (open-in-terminal spec D4, D13; SYSTEM.md "Terminal"): optional, with the default of
 * Settings as its placeholder (none until the server has answered; when it cannot be read, a warning says so). A typed text shows its
 * sample line, or its error.
 */
function ResumeCommandField({ values, refused, onChange, formId }: { values: FormValues; refused?: string; onChange: (value: string) => void; formId: string }) {
  const t = useT();
  const { data, isError } = useTerminalSettings();
  const issue = resumeCommandIssue(values);
  const error = issue ? t(`settings.terminal.err.${issue}`) : refused;
  const typed = values.resumeCommand;
  const empty: Hint[] = [{ text: t('editor.resumeCommandHint') }];
  if (!data && isError) empty.push({ text: t('editor.resumeCommandUnread'), tone: 'warn', testId: 'resume-command-unread' });
  return (
    <FieldCell
      label={t('editor.resumeCommand')}
      htmlFor="loop-resume-command"
      error={error}
      hints={error ? [] : typed.trim() === '' ? empty : resumeLineHints(t, typed)}
    >
      <Input id="loop-resume-command" form={formId} data invalid={!!error} value={typed} placeholder={data?.command} onChange={onChange} />
    </FieldCell>
  );
}

export function AgentFields({
  values,
  executors,
  err,
  set,
  formId,
}: {
  values: FormValues;
  executors: ExecutorDescriptorDto[];
  /** The translated error of a field, if it has one. */
  err: (f: FormField) => string | undefined;
  set: <K extends keyof FormValues>(key: K, value: FormValues[K], field?: FormField) => void;
  formId: string;
}) {
  const t = useT();
  const phone = useLayout() === 'phone';
  const mock = values.executorKind === 'mock';
  const timeout = values.timeoutSec.trim();
  const timeoutNum = /^\d+$/.test(timeout) ? Number(timeout) : Number.NaN;

  const executor =
    executors.length > 1 ? (
      <FieldCell label={t('form.executor')} error={err('executor')} errorFor="f-executor">
        <Segmented
          label={t('form.executor')}
          testId="f-executor"
          value={values.executorKind}
          options={executors.map((e) => ({
            value: e.kind,
            testId: `f-executor-${e.kind}`,
            label: e.kind === 'claude' ? t('form.executor.claude') : e.kind === 'mock' ? t('form.executor.mock') : e.kind === 'command' ? t('form.executor.command') : e.label,
          }))}
          onChange={(k) => set('executorKind', k, 'executor')}
        />
      </FieldCell>
    ) : null;

  const model = (
    <FieldCell label={t('editor.model')}>
      <Segmented
        label={t('editor.model')}
        testId="f-model"
        value={values.model}
        options={MODEL_ORDER.map((m) => ({ value: m, label: m, testId: `f-model-${m}` }))}
        onChange={(m) => set('model', m, 'executor')}
      />
    </FieldCell>
  );

  const effort = phone ? (
    <div className="fcell is-row">
      <span className="label" id="l-f-effort">
        {t('editor.effort')}
      </span>
      <Menu
        label={t('editor.effort')}
        items={EFFORTS.map((e) => ({ id: e, label: e, testId: `f-effort-${e}`, on: e === values.effort, onSelect: () => set('effort', e, 'executor') }))}
        trigger={(p) => (
          <button {...p} className="select" type="button" id="f-effort" data-testid="f-effort" data-value={values.effort} aria-labelledby="l-f-effort f-effort">
            {values.effort}
          </button>
        )}
      />
      <Icon name="chev" className="chev" />
    </div>
  ) : (
    <FieldCell label={t('editor.effort')}>
      <Segmented
        label={t('editor.effort')}
        testId="f-effort"
        value={values.effort}
        options={EFFORTS.map((e) => ({ value: e, label: e, testId: `f-effort-${e}` }))}
        onChange={(e) => set('effort', e, 'executor')}
      />
    </FieldCell>
  );

  const parallel = (
    <StepperCell
      title={t('editor.parallel')}
      meta={t('editor.atMost')}
      id="f-max-concurrent"
      form={formId}
      value={values.maxConcurrent}
      onChange={(v) => set('maxConcurrent', v)}
      label={t('editor.parallel')}
      fewer={t('editor.fewer')}
      more={t('editor.more')}
      min={1}
      max={10}
      invalid={!!err('maxConcurrent')}
      error={err('maxConcurrent')}
      errorTestId="error-f-max-concurrent"
    />
  );

  const limit = (
    <FieldCell
      row
      label={t('editor.limit')}
      htmlFor="f-timeout"
      error={err('timeoutSec')}
      hints={[{ text: t('editor.limitHint') }, ...(Number.isFinite(timeoutNum) ? [{ text: fmtDuration(t, timeoutNum), testId: 'hint-f-timeout' }] : [])]}
    >
      <Input id="f-timeout" form={formId} type="number" value={values.timeoutSec} placeholder={t('editor.noLimit')} invalid={!!err('timeoutSec')} onChange={(v) => set('timeoutSec', v)} />
    </FieldCell>
  );

  if (values.executorKind === 'command') {
    return (
      <>
        {executor}
        <FieldCell label={t('editor.command')} htmlFor="f-command" error={err('command')} hints={[{ text: t('editor.commandHint') }]}>
          <Textarea id="f-command" form={formId} value={values.command} invalid={!!err('command')} onChange={(v) => set('command', v)} />
        </FieldCell>
        <FieldCell row label={t('editor.commandTimeout')} htmlFor="f-command-timeout" error={err('commandTimeoutSec')} hints={[{ text: t('editor.commandTimeoutHint') }]}>
          <Input
            id="f-command-timeout"
            form={formId}
            type="number"
            value={values.commandTimeoutSec}
            placeholder={t('editor.noLimit')}
            invalid={!!err('commandTimeoutSec')}
            onChange={(v) => set('commandTimeoutSec', v)}
          />
        </FieldCell>
        {parallel}
        {limit}
      </>
    );
  }
  if (mock) {
    return (
      <>
        {executor}
        {parallel}
        {limit}
        <FieldCell row label={t('editor.mockDur')} htmlFor="f-duration" error={err('durationSec')} hints={[{ text: t('editor.mockDurHint') }]}>
          <Input id="f-duration" form={formId} type="number" value={values.durationSec} invalid={!!err('durationSec')} onChange={(v) => set('durationSec', v)} />
        </FieldCell>
        <FieldCell row label={t('editor.mockFail')} htmlFor="f-fail" error={err('failRate')} hints={[{ text: t('editor.mockFailHint') }]}>
          <Input id="f-fail" form={formId} type="number" value={values.failRate} invalid={!!err('failRate')} onChange={(v) => set('failRate', v)} />
        </FieldCell>
      </>
    );
  }
  return (
    <>
      {executor}
      {model}
      {effort}
      {parallel}
      {limit}
      <ResumeCommandField values={values} refused={err('resumeCommand')} onChange={(v) => set('resumeCommand', v)} formId={formId} />
    </>
  );
}
