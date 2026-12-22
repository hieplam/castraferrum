// The Terminal group of Settings (open-in-terminal spec D13; SYSTEM.md "Terminal"): the app (those found on the computer of the
// console, then Custom), the command with its line for a sample session id, the launcher of Custom, the computer that the
// terminal opens on, and Save. The server keeps the values for every device, so nothing changes before Save. The fields are
// checked with the rules of the server (shared/domain/resume-command), and a refusal of the server shows under its field too.
import { useState } from 'react';
import type { TerminalSettingsDto } from '../../../shared/contracts/settings';
import { checkLauncher, checkResumeCommand, resolveResumeCommand, type LauncherIssue, type ResumeCommandIssue } from '../../../shared/domain/resume-command';
import { isApiError } from '../../api/loops-api';
import { useSaveTerminalSettings, useTerminalSettings } from '../../data/settings';
import type { MessageKey } from '../../prefs/messages';
import { useT } from '../../prefs/prefs';
import { Button } from '../../ui/kit/Button';
import { FieldCell, Input, Select } from '../../ui/kit/Field';
import { Group, RowCell } from '../../ui/kit/Group';
import { useToast } from '../../ui/toast';

/** The session id of the sample line, the one of the preview. */
const SAMPLE_SESSION_ID = '55418851-0c1d-4b7e-9f2a-3e6d0b1c89d3';

type Draft = { app?: string; command?: string; launcher?: string };
/** What the server refused in the last save, until that field changes. */
type Refused = { command?: ResumeCommandIssue; launcher?: LauncherIssue };

function TerminalFields({ saved }: { saved: TerminalSettingsDto }) {
  const t = useT();
  const toast = useToast();
  const save = useSaveTerminalSettings();
  const [draft, setDraft] = useState<Draft>({});
  const [refused, setRefused] = useState<Refused>({});
  const [pressed, setPressed] = useState(false);

  const app = draft.app ?? saved.app;
  const command = draft.command ?? saved.command;
  const launcher = draft.launcher ?? saved.launcher;

  const commandIssue = checkResumeCommand(command) ?? refused.command;
  const launcherIssue = app === 'custom' ? (checkLauncher(launcher) ?? refused.launcher) : undefined;
  // An empty Launcher that nobody has used yet keeps its explanation; Save then names what is missing.
  const launcherError = launcherIssue === 'required' && draft.launcher === undefined && !pressed ? undefined : launcherIssue;

  const appGone = app === saved.app && saved.apps.some((a) => a.id === app && !a.found);
  // The apps found, then Custom; the saved app stays in the list when it is gone from the computer.
  const options = saved.apps
    .filter((a) => a.found || a.id === 'custom' || a.id === saved.app)
    .map((a) => ({ value: a.id, label: a.id === 'custom' ? t('settings.terminal.custom') : a.label }));

  const edit = (field: keyof Draft, value: string) => {
    setDraft((d) => ({ ...d, [field]: value }));
    setRefused((r) => ({ ...r, [field]: undefined }));
  };
  const errorText = (issue: ResumeCommandIssue | LauncherIssue | undefined) => (issue ? t(`settings.terminal.err.${issue}`) : undefined);

  const onSave = () => {
    if (launcherIssue) {
      setPressed(true);
      return;
    }
    // The other apps need no launcher: a bad text in the hidden field is not sent, the saved one stays.
    const body = { app, command, launcher: app === 'custom' || launcher === '' || !checkLauncher(launcher) ? launcher : saved.launcher };
    save.mutate(body, {
      onSuccess: () => {
        // What was typed while the save ran stays in its field.
        setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k, v]) => v !== body[k as keyof Draft])));
        toast.show(t('toast.terminalSaved'));
      },
      onError: (err) => {
        const issues = isApiError(err) ? err.issues : [];
        const next: Refused = {
          command: issues.find((i) => i.field === 'command')?.code as ResumeCommandIssue | undefined,
          launcher: issues.find((i) => i.field === 'launcher')?.code as LauncherIssue | undefined,
        };
        if (next.command || next.launcher) setRefused(next);
        else toast.show(t('toast.failed', { msg: t(`error.${isApiError(err) ? err.code : 'NETWORK'}` as MessageKey) }), 'err');
      },
    });
  };

  return (
    <>
      <FieldCell row label={t('settings.terminal.app')} htmlFor="settings-terminal-app" hints={appGone ? [{ text: t('settings.terminal.appGone', { app: saved.apps.find((a) => a.id === app)!.label }), tone: 'warn' }] : []}>
        <Select id="settings-terminal-app" value={app} options={options} onChange={(v) => edit('app', v)} />
      </FieldCell>
      <FieldCell
        label={t('settings.terminal.command')}
        htmlFor="settings-terminal-command"
        error={errorText(commandIssue)}
        hints={commandIssue ? [] : [{ text: t('settings.terminal.preview') }, { text: resolveResumeCommand(command, SAMPLE_SESSION_ID), data: true, testId: 'settings-terminal-preview' }]}
      >
        <Input id="settings-terminal-command" data invalid={!!commandIssue} value={command} onChange={(v) => edit('command', v)} />
      </FieldCell>
      {app === 'custom' ? (
        <FieldCell label={t('settings.terminal.launcher')} htmlFor="settings-terminal-launcher" error={errorText(launcherError)} hints={[{ text: t('settings.terminal.launcherHint') }]}>
          <Input id="settings-terminal-launcher" data invalid={!!launcherError} value={launcher} onChange={(v) => edit('launcher', v)} />
        </FieldCell>
      ) : null}
      <RowCell>
        <span className="cell-main">
          <span className="cell-meta" data-testid="settings-terminal-host">
            {t.node('settings.terminal.where', { host: <span className="data">{saved.host}</span> })}
          </span>
        </span>
        <Button variant="primary" data-testid="settings-terminal-save" disabled={save.isPending || !!commandIssue || !!launcherError} onClick={onSave}>
          {t('settings.terminal.save')}
        </Button>
      </RowCell>
    </>
  );
}

/** Nothing until the server has answered once: the values are on the server, and the system draws no waiting state for them. */
export function TerminalGroup() {
  const t = useT();
  const { data } = useTerminalSettings();
  return data ? (
    <Group caption={t('settings.terminal')}>
      <TerminalFields saved={data} />
    </Group>
  ) : null;
}
