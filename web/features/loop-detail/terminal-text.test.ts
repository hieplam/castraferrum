import { describe, expect, it } from 'vitest';
import { ApiError, type UiErrorCode } from '../../api/loops-api';
import { translate, type MessageKey, type Params } from '../../prefs/messages';
import { openTerminalFailure } from './terminal-text';

const t = (key: MessageKey, params?: Params) => translate('en', key, params);
const names = { app: 'Windows Terminal', host: 'DESKTOP-1' };
const refused = (code: UiErrorCode, details?: unknown) => openTerminalFailure(t, new ApiError(code, 409, 'the server message', details));

describe('openTerminalFailure (open-in-terminal spec D10)', () => {
  // source of the four reasons and the two codes: spec D10 and docs/API.md
  it.each(['notFound', 'automationDenied', 'exited', 'timeout'] as const)('TERMINAL_FAILED %s names the reason, the app and the computer', (reason) => {
    expect(refused('TERMINAL_FAILED', { reason, ...names })).toBe(t(`toast.openTerminalFailed.${reason}`, names));
  });

  it('TERMINAL_NOT_AVAILABLE and REPO_DIR_MISSING have their own texts', () => {
    expect(refused('TERMINAL_NOT_AVAILABLE', names)).toBe(t('toast.openTerminalFailed.notAvailable', names));
    expect(refused('REPO_DIR_MISSING', names)).toBe(t('toast.openTerminalFailed.repoMissing', names));
  });

  // source: issue 569; an app that is gone keeps its text (design/APPROVED.md, the six failure toasts)
  it('TERMINAL_NOT_AVAILABLE with reason noLauncher says that no launcher is set', () => {
    expect(refused('TERMINAL_NOT_AVAILABLE', { reason: 'noLauncher', ...names })).toBe(t('toast.openTerminalFailed.noLauncher', names));
  });

  // source: the toast of every other refused action of the app (toast.failed with error.<code>)
  it.each(['RUN_NOT_ENDED', 'RUN_HAS_NO_SESSION', 'RUN_NOT_FOUND', 'NETWORK'] as const)('%s reads as any other refused action', (code) => {
    expect(refused(code)).toBe(t('toast.failed', { msg: t(`error.${code}`) }));
  });

  it('a code or a reason with no text, and an error that is no answer of the server, fall back to NETWORK', () => {
    const network = t('toast.failed', { msg: t('error.NETWORK') });
    expect(refused('INTERNAL_ERROR')).toBe(network); // assumed: the fallback of the sign-in page (SignInView)
    expect(openTerminalFailure(t, new TypeError('x'))).toBe(network); // assumed: the same
    expect(refused('A_CODE_OF_A_NEWER_SERVER' as UiErrorCode)).toBe(network); // assumed: the same
  });
});
