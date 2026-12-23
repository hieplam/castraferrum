// E2E of the text of a refused action (issue 566): the server answers a save with an error code, and the toast names it
// with a text of the catalogue. The answer is made in the browser, because the real server gives an unknown failure only
// when something in it breaks.
import { expect, test } from '@playwright/test';
import { t } from '../support/ui-text';

for (const [status, code] of [
  [500, 'INTERNAL_ERROR'],
  [415, 'BAD_REQUEST'],
] as const) {
  test(`a save refused with ${code} shows a toast that a person can read`, async ({ page }) => {
    await page.route('**/api/settings/terminal', (route) =>
      route.request().method() === 'PUT' ? route.fulfill({ status, json: { error: { code, message: 'the server message' } } }) : route.continue(),
    );
    await page.goto('/settings');
    await page.getByTestId('settings-terminal-save').click();
    // source: issue 566 (a text of the catalogue) and issue 584 (the text of the code, not of an unreachable server)
    await expect(page.locator('.toast')).toHaveText(t('toast.failed', { msg: t(`error.${code}`) }));
    await expect(page.locator('.toast')).not.toContainText(t('error.NETWORK'));
  });
}
