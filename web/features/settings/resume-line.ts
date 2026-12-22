// The line that a resume command gives, under its field in Settings and in the editor of a loop (open-in-terminal spec D13).
import { resolveResumeCommand } from '../../../shared/domain/resume-command';
import type { useT } from '../../prefs/prefs';
import type { Hint } from '../../ui/kit/Field';

/** The session id of the sample line, the one of the preview. */
const SAMPLE_SESSION_ID = '55418851-0c1d-4b7e-9f2a-3e6d0b1c89d3';

/** The two hints of a command that the rules accept (`checkResumeCommand`); `testId` names the line. */
export function resumeLineHints(t: ReturnType<typeof useT>, command: string, testId?: string): Hint[] {
  return [{ text: t('settings.terminal.preview') }, { text: resolveResumeCommand(command, SAMPLE_SESSION_ID), data: true, testId }];
}
