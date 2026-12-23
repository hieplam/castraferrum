// The toast of an Open in terminal that failed (open-in-terminal spec D10; SYSTEM.md "Toast"): the reason and the fix, with the
// app and the computer that the server names. Every other refusal follows the rule of the app: `toast.failed` with the text of
// the code, or of NETWORK for a code with no text.
import { isApiError } from '../../api/loops-api';
import { MESSAGES, type MessageKey, type Params } from '../../prefs/messages';

type Details = { reason?: string; app?: string; host?: string };

const known = (key: string): key is MessageKey => key in MESSAGES.en;

export function openTerminalFailure(t: (key: MessageKey, params?: Params) => string, err: unknown): string {
  const code = isApiError(err) ? err.code : 'NETWORK';
  const d = ((isApiError(err) ? err.details : null) ?? {}) as Details;
  // TERMINAL_NOT_AVAILABLE has two cases: an app that is gone, and Custom with no launcher (`noLauncher`).
  const notAvailable = d.reason === 'noLauncher' ? 'noLauncher' : 'notAvailable';
  const kind = code === 'TERMINAL_FAILED' ? d.reason : code === 'TERMINAL_NOT_AVAILABLE' ? notAvailable : code === 'REPO_DIR_MISSING' ? 'repoMissing' : undefined;
  const failed = `toast.openTerminalFailed.${kind}`;
  if (known(failed)) return t(failed, { app: d.app ?? '', host: d.host ?? '' });
  const error = `error.${code}`;
  return t('toast.failed', { msg: t(known(error) ? error : 'error.NETWORK') });
}
