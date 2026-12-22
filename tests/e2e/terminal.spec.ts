/// <reference lib="dom" />
// E2E of the Terminal group of Settings (open-in-terminal plan OT5; goals G2 and G4; spec D3, D7, D13): the real build, a real
// server that the test stops and starts again, and the real `GET` / `PUT /api/settings/terminal`. The server detects the apps of
// its own platform, so the test picks one app of that platform and puts fake programs for the detection on the server's `PATH`.
// No test opens a terminal: nothing here presses Open in terminal.
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { ServerProcess } from '../support/server-process';
import { t } from '../support/ui-text';

/** The sample session id of the preview (design/ds/preview/data.js, `terminal.sampleId`). */
const SAMPLE_ID = '55418851-0c1d-4b7e-9f2a-3e6d0b1c89d3';
const DEFAULT_COMMAND = 'claude --resume {sessionId}';
const VERBOSE = 'claude --resume {sessionId} --verbose';

/** Per platform: an app that is not the first of the list, and the programs that make the detection find it (spec D6). */
const PLATFORM = {
  win32: { pick: 'pwsh', programs: ['wt.exe', 'pwsh.exe'] },
  linux: { pick: 'konsole', programs: ['gnome-terminal', 'konsole'] },
  darwin: { pick: 'terminal', programs: [] as string[] },
}[process.platform === 'win32' || process.platform === 'darwin' ? process.platform : 'linux'];

type Settings = { app: string; command: string; launcher: string; host: string; apps: { id: string; label: string; found: boolean }[] };

let sp: ServerProcess;
let bin: string;

test.beforeAll(async () => {
  bin = mkdtempSync(join(tmpdir(), 'lc-fake-terminals-'));
  for (const name of PLATFORM.programs) {
    writeFileSync(join(bin, name), '');
    chmodSync(join(bin, name), 0o755);
  }
  sp = await ServerProcess.launch({ env: { PATH: `${bin}${delimiter}${process.env.PATH ?? ''}` } });
});
test.afterAll(async () => {
  await sp?.stop();
  if (bin) rmSync(bin, { recursive: true, force: true });
});
test.beforeEach(async () => {
  expect((await sp.api('POST', '/api/__test/reset')).status).toBe(204);
});

const stored = async () => (await sp.api<Settings>('GET', '/api/settings/terminal')).body;
const open = async (page: Page) => {
  await page.goto(`${sp.baseUrl}/settings`);
  await expect(page.getByTestId('settings-terminal-app')).toBeVisible();
};
/** Counts the PUT requests of the page, so that "Save does nothing" is checked at the wire. */
function puts(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'PUT' && r.url().endsWith('/api/settings/terminal')) seen.push(r.postData() ?? '');
  });
  return seen;
}

test('settings: the Terminal group saves the app and the command, and both survive a server restart', async ({ page }) => {
  test.setTimeout(90_000);
  await open(page);
  const sent = puts(page);
  const before = await stored();
  const app = page.getByTestId('settings-terminal-app');
  const command = page.getByTestId('settings-terminal-command');
  const line = page.getByTestId('settings-terminal-preview');
  const save = page.getByTestId('settings-terminal-save');

  await expect(app).toHaveValue(before.app);
  // The list is the apps that the server found on this machine, then Custom.
  await expect(app.locator('option')).toHaveText(before.apps.filter((a) => a.found).map((a) => (a.id === 'custom' ? t('settings.terminal.custom') : a.label)));
  await expect(command).toHaveValue(DEFAULT_COMMAND);
  await expect(line).toHaveText(`claude --resume ${SAMPLE_ID}`);
  await expect(page.getByTestId('settings-terminal-host')).toHaveText(t('settings.terminal.where', { host: before.host }));
  await expect(page.getByTestId('settings-terminal-launcher')).toHaveCount(0);

  expect(before.app).not.toBe(PLATFORM.pick);
  await app.selectOption(PLATFORM.pick);
  await command.fill(VERBOSE);
  await expect(line).toHaveText(`claude --resume ${SAMPLE_ID} --verbose`);
  expect(sent).toEqual([]); // nothing is saved before Save
  await save.click();
  await expect(page.locator('.toast')).toHaveText(t('toast.terminalSaved'));

  await sp.shutdown();
  await sp.start();
  await page.reload();
  await expect(app).toHaveValue(PLATFORM.pick);
  await expect(command).toHaveValue(VERBOSE);

  // G4: a command without {sessionId} is refused under its field, and Save does nothing.
  sent.length = 0;
  await command.fill('claude --continue');
  await expect(page.getByTestId('error-settings-terminal-command')).toHaveText(t('settings.terminal.err.missingSessionId'));
  await expect(command).toHaveAttribute('aria-invalid', 'true');
  await expect(line).toHaveCount(0);
  await expect(save).toBeDisabled();
  await save.click({ force: true });
  expect(sent).toEqual([]);
  expect((await stored()).command).toBe(VERBOSE);
});

test('settings: Custom shows the Launcher field, checks it and saves it', async ({ page }) => {
  await open(page);
  const sent = puts(page);
  const app = page.getByTestId('settings-terminal-app');
  const launcher = page.getByTestId('settings-terminal-launcher');
  const error = page.getByTestId('error-settings-terminal-launcher');
  const save = page.getByTestId('settings-terminal-save');

  await app.selectOption('custom');
  // An empty field that nobody has used yet keeps its explanation; Save names what is missing and sends nothing.
  await expect(launcher).toHaveValue('');
  await expect(page.getByText(t('settings.terminal.launcherHint'))).toBeVisible();
  await expect(error).toHaveCount(0);
  await save.click();
  await expect(error).toHaveText(t('settings.terminal.err.required'));
  await expect(save).toBeDisabled();
  expect(sent).toEqual([]);

  await launcher.fill('wezterm start "{command}');
  await expect(error).toHaveText(t('settings.terminal.err.unclosedQuote'));
  await launcher.fill('wezterm start --cwd "{cwd}"');
  await expect(error).toHaveText(t('settings.terminal.err.missingCommand'));
  await expect(save).toBeDisabled();

  // A bad launcher of a hidden field is not sent with another app.
  await app.selectOption(PLATFORM.pick);
  await expect(launcher).toHaveCount(0);
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.locator('.toast')).toHaveText(t('toast.terminalSaved'));
  expect(await stored()).toMatchObject({ app: PLATFORM.pick, launcher: '' });

  await app.selectOption('custom');
  await launcher.fill('wezterm start --cwd "{cwd}" -- {command}');
  await expect(error).toHaveCount(0);
  await save.click();
  await expect.poll(stored).toMatchObject({ app: 'custom', launcher: 'wezterm start --cwd "{cwd}" -- {command}' });
  await page.reload();
  await expect(app).toHaveValue('custom');
  await expect(launcher).toHaveValue('wezterm start --cwd "{cwd}" -- {command}');
});

test('settings: a refusal of the server shows under its field until the field changes', async ({ page }) => {
  await open(page);
  // The page checks a field with the same rules as the server, so only a forged answer can reach this path.
  await page.route('**/api/settings/terminal', (route) =>
    route.request().method() === 'PUT'
      ? route.fulfill({ status: 400, json: { error: { code: 'VALIDATION_FAILED', message: 'Invalid terminal settings', details: { issues: [{ field: 'command', code: 'tooLong', message: 'Bad resume command: tooLong' }] } } } })
      : route.continue(),
  );
  const save = page.getByTestId('settings-terminal-save');
  await save.click();
  await expect(page.getByTestId('error-settings-terminal-command')).toHaveText(t('settings.terminal.err.tooLong'));
  await expect(save).toBeDisabled();
  await page.getByTestId('settings-terminal-command').fill(VERBOSE);
  await expect(page.getByTestId('error-settings-terminal-command')).toHaveCount(0);
  await expect(save).toBeEnabled();
});

test('settings: only the apps found are listed, and a saved app that is gone is named', async ({ page }) => {
  // The detection of a real machine cannot lose an app in a test, so the answer is forged: the saved app and one other are not found.
  const real = await stored();
  const [saved, missing] = real.apps.filter((a) => a.id !== 'custom');
  const apps = real.apps.map((a) => ({ ...a, found: a.id !== saved!.id && a.id !== missing!.id }));
  await page.route('**/api/settings/terminal', (route) => route.fulfill({ json: { ...real, apps, app: saved!.id, defaults: { app: 'custom', command: DEFAULT_COMMAND } } }));
  await open(page);
  const app = page.getByTestId('settings-terminal-app');
  await expect(app).toHaveValue(saved!.id);
  await expect(app.locator('option')).toHaveText(apps.filter((a) => a.found || a.id === saved!.id).map((a) => (a.id === 'custom' ? t('settings.terminal.custom') : a.label)));
  const warning = page.getByText(t('settings.terminal.appGone', { app: saved!.label }));
  await expect(warning).toBeVisible();
  await app.selectOption('custom');
  await expect(warning).toHaveCount(0);
});
