/// <reference lib="dom" />
// E2E of the Terminal group of Settings (open-in-terminal plan OT5; goals G2 and G4; spec D3, D7, D13), of the Resume command of
// a loop in the editor and the loop's settings (plan OT6; goal G3; spec D4) and of Open in terminal on the run page (plan OT7,
// UC-44; goals G1, G3 and G5; spec D9, D10): the real build, a real server that the test stops and starts again, and the real
// routes. The server detects the apps of its own platform, so the test picks one app of that platform and puts fake programs for
// the detection on the server's `PATH`.
// No test opens a terminal and no Claude runs: the server has the fake launcher (tests/support/fake-terminal.mjs, spec D11), and
// the runs of UC-44 come from the fake Claude (a repo folder named lc-fake-claude-*), which gives a real session id.
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { basename, delimiter, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { ServerProcess } from '../support/server-process';
import { ensureTestRepo } from '../support/test-repo';
import { rowFit, segmentFit, sideways } from '../support/text-fit';
import { t, tv } from '../support/ui-text';

/** The sample session id of the preview (design/ds/preview/data.js, `terminal.sampleId`). */
const SAMPLE_ID = '55418851-0c1d-4b7e-9f2a-3e6d0b1c89d3';
const DEFAULT_COMMAND = 'claude --resume {sessionId}';
const VERBOSE = 'claude --resume {sessionId} --verbose';
/** A default of Settings that is not the factory one, so a placeholder written into the editor would not pass. */
const OWN_DEFAULT = 'claude --resume {sessionId} --dangerously-skip-permissions';

/** Per platform: an app that is not the first of the list, and the programs that make the detection find it (spec D6). */
const PLATFORM = {
  win32: { pick: 'pwsh', programs: ['wt.exe', 'pwsh.exe'] },
  linux: { pick: 'konsole', programs: ['gnome-terminal', 'konsole'] },
  darwin: { pick: 'terminal', programs: [] as string[] },
}[process.platform === 'win32' || process.platform === 'darwin' ? process.platform : 'linux'];

type Settings = { app: string; command: string; launcher: string; host: string; apps: { id: string; label: string; found: boolean }[] };

let sp: ServerProcess;
let bin: string;
/** The repo folder of the runs of UC-44, and the file that the fake terminal writes to. */
let fakeRepo: string;
let terminalLog: string;

test.beforeAll(async () => {
  bin = mkdtempSync(join(tmpdir(), 'lc-fake-terminals-'));
  for (const name of PLATFORM.programs) {
    writeFileSync(join(bin, name), '');
    chmodSync(join(bin, name), 0o755);
  }
  fakeRepo = realpathSync.native(mkdtempSync(join(tmpdir(), 'lc-fake-claude-'))); // the console stores the real path
  terminalLog = join(bin, 'terminal.jsonl');
  sp = await ServerProcess.launch({
    env: { PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`, LOOPS_TERMINAL_LAUNCHER: 'tests/support/fake-terminal.mjs', FAKE_TERMINAL_LOG: terminalLog, FAKE_TERMINAL_FAIL: '' },
  });
});
test.afterAll(async () => {
  await sp?.stop();
  for (const dir of [bin, fakeRepo]) if (dir) rmSync(dir, { recursive: true, force: true });
});
test.beforeEach(async () => {
  expect((await sp.api('POST', '/api/__test/reset')).status).toBe(204);
  rmSync(terminalLog, { force: true });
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
  // On macOS Terminal can be the only app. The setting then starts at Custom, so that the choice below changes it.
  if ((await stored()).app === PLATFORM.pick) expect((await sp.api('PUT', '/api/settings/terminal', { ...CUSTOM, command: DEFAULT_COMMAND })).status).toBe(200);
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
  await expect(page.getByTestId('settings-terminal-launcher')).toHaveCount(before.app === 'custom' ? 1 : 0);

  expect(before.app).not.toBe(PLATFORM.pick);
  await app.selectOption(PLATFORM.pick);
  await expect(page.getByTestId('settings-terminal-launcher')).toHaveCount(0);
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

test('settings: a long host name breaks before it reaches Save, on the desktop and the phone', async ({ page }) => {
  const real = await stored();
  let host = '';
  await page.route('**/api/settings/terminal', (route) => route.fulfill({ json: { ...real, host } }));
  const past: Record<string, { underSave: number; pageScrollsSideways: number }> = {};
  // The name of issue 571 (a name that macOS makes), and the longest one label of a host name, with no hyphen and no dot.
  for (const name of ['Alexanders-MacBook-Pro-16-inch-2.local', 'h'.repeat(63)]) {
    host = name;
    for (const width of [1440, 390, 360, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page);
      const shown = page.getByTestId('settings-terminal-host').getByText(name, { exact: true });
      await expect(shown).toBeVisible();
      const save = (await page.getByTestId('settings-terminal-save').boundingBox())!;
      const end = await shown.evaluate((el) => Math.max(...[...el.getClientRects()].map((r) => r.right)));
      past[`${name.length} characters at ${width} px`] = {
        underSave: Math.max(0, Math.round(end - save.x)),
        pageScrollsSideways: await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
      };
    }
  }
  expect(past).toEqual(Object.fromEntries(Object.keys(past).map((k) => [k, { underSave: 0, pageScrollsSideways: 0 }])));
  expect(Object.keys(past)).toHaveLength(8);
});

/** Settings in one language, with the app list of a forged computer; `choose` picks the saved app. */
async function openForged(page: Page, lang: 'en' | 'vi', apps: Settings['apps'], choose: () => string) {
  const real = await stored();
  await page.route('**/api/settings/terminal', (route) => route.fulfill({ json: { ...real, apps, app: choose(), host: 'DESKTOP-1' } }));
  await page.addInitScript((l) => window.localStorage.setItem('loop-console.lang', l), lang);
}

for (const lang of ['en', 'vi'] as const) {
  test(`settings: the app list fits the chosen app on a narrow phone (${lang})`, async ({ page }) => {
    // The longest labels of the list (issue 576).
    const apps = [
      { id: 'gnome-terminal', label: 'GNOME Terminal', found: true },
      { id: 'x-terminal-emulator', label: 'x-terminal-emulator', found: true },
      { id: 'powershell', label: 'Windows PowerShell', found: true },
      { id: 'custom', label: 'Custom', found: true },
    ];
    let app = '';
    await openForged(page, lang, apps, () => app);
    const cut: Record<string, unknown> = {};
    for (const { id } of apps) {
      app = id;
      for (const width of [390, 360, 320]) {
        await page.setViewportSize({ width, height: 844 });
        await open(page);
        await expect(page.getByTestId('settings-terminal-app')).toHaveValue(id);
        await page.evaluate(() => document.fonts.ready);
        const [row] = await rowFit(page, ['settings-terminal-app']);
        cut[`${id} at ${width} px`] = { past: row!.past, labelPast: row!.labelPast, chevronOff: row!.chevronOff, sideways: await sideways(page) };
      }
    }
    expect(cut).toEqual(Object.fromEntries(Object.keys(cut).map((k) => [k, { past: 0, labelPast: 0, chevronOff: false, sideways: 0 }])));
    expect(Object.keys(cut)).toHaveLength(12);
  });

  test(`settings: the labels of Theme and Language stay inside their segments on a narrow phone (${lang})`, async ({ page }) => {
    await openForged(page, lang, (await stored()).apps, () => 'custom');
    for (const width of [390, 360, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await open(page);
      await page.evaluate(() => document.fonts.ready);
      const segments = await segmentFit(page);
      expect(segments.map((s) => s.text)).toEqual([
        ...(['auto', 'light', 'dark'] as const).map((x) => (lang === 'vi' ? tv : t)(`settings.theme.${x}`)),
        t('settings.lang.self'),
        tv('settings.lang.self'),
      ]);
      expect(segments.filter((s) => s.past > 0), `${width} px`).toEqual([]);
    }
  });
}

/** Holds or refuses the page's read of the terminal settings; `answer` changes what the next read gets. */
async function forgeRead(page: Page, first: 'hold' | 'refuse') {
  let mode: 'hold' | 'refuse' | 'pass' = first;
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/settings/terminal', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    if (mode === 'refuse') return route.fulfill({ status: 500, json: { error: { code: 'INTERNAL', message: 'x' } } });
    if (mode === 'hold') await held;
    return route.continue();
  });
  return { answer: (next: 'refuse' | 'pass') => { mode = next; release(); } };
}

test('settings: a skeleton while the terminal settings are read, one cell with Retry when they cannot be read', async ({ page }) => {
  const app = page.getByTestId('settings-terminal-app');
  const loading = page.getByTestId('settings-terminal-loading');
  const failed = page.getByTestId('settings-terminal-failed');
  const caption = page.getByText(t('settings.terminal'), { exact: true });
  const read = await forgeRead(page, 'hold');
  await page.goto(`${sp.baseUrl}/settings`);
  await expect(loading).toBeVisible();
  await expect(loading).toHaveAttribute('aria-busy', 'true');
  await expect(caption).toBeVisible();
  await expect(app).toHaveCount(0);
  await expect(failed).toHaveCount(0);
  read.answer('pass');
  await expect(app).toBeVisible();
  await expect(loading).toHaveCount(0);

  // The server refuses the read and its one retry: the group says so, and the rest of the page is there.
  read.answer('refuse');
  await page.reload();
  await expect(failed).toContainText(t('settings.terminal.loadFailed'));
  await expect(caption).toBeVisible();
  await expect(loading).toHaveCount(0);
  await expect(app).toHaveCount(0);
  await expect(page.getByTestId('settings-version')).toBeVisible();
  // Retry reads again: the values.
  read.answer('pass');
  await page.getByTestId('settings-terminal-retry').click();
  await expect(app).toHaveValue((await stored()).app);
  await expect(page.getByTestId('settings-terminal-command')).toHaveValue(DEFAULT_COMMAND);
  await expect(failed).toHaveCount(0);
});

// ── the Resume command of a loop (OT6, goal G3) ───────────────────

type Loop = { id: string; description: string; version: number; executor: { kind: string; config: { resumeCommand?: string | null } } };

/** A stopped Claude loop, made through the API: nothing starts it, so no Claude runs. */
async function claudeLoop(resumeCommand?: string): Promise<Loop> {
  const repoId = await ensureTestRepo((m, u, b) => sp.api(m, u, b));
  const created = await sp.api<Loop>('POST', '/api/loops', {
    repoId,
    name: 'Resume command loop',
    prompt: 'Read the log',
    cron: '*/30 * * * *',
    timezone: 'Asia/Ho_Chi_Minh',
    timeoutSec: null,
    executor: { kind: 'claude', config: { model: 'haiku', effort: 'low', ...(resumeCommand === undefined ? {} : { resumeCommand }) } },
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  return created.body;
}
const loopOf = async (id: string) => (await sp.api<Loop>('GET', `/api/loops/${id}`)).body;
const commandOf = async (id: string) => (await loopOf(id)).executor.config.resumeCommand;
const setDefault = async (command: string) => {
  const res = await sp.api('PUT', '/api/settings/terminal', { app: (await stored()).app, command, launcher: '' });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
};
const openEditor = async (page: Page, id: string) => {
  await page.goto(`${sp.baseUrl}/loops/${id}/edit`);
  await expect(page.getByTestId('f-model')).toBeVisible();
};
const openLoopSettings = async (page: Page, id: string) => {
  await page.goto(`${sp.baseUrl}/loops/${id}/settings`);
  await expect(page.getByTestId('config-repo')).toBeVisible();
};
/** Saves the editor and waits for the loop's page. */
const saveLoop = async (page: Page, id: string) => {
  await page.getByTestId('form-submit').click();
  await expect(page).toHaveURL(`${sp.baseUrl}/loops/${id}`);
};

test('editor: an empty Resume command shows the default of Settings; a typed one is saved and shown, clearing it removes it', async ({ page }) => {
  await setDefault(OWN_DEFAULT);
  const { id } = await claudeLoop();
  const field = page.getByTestId('loop-resume-command');
  const row = page.getByTestId('config-resume-command');
  const sample = page.getByText(`claude --resume ${SAMPLE_ID} --verbose`, { exact: true });

  await page.goto(`${sp.baseUrl}/loops/new`);
  await expect(field).toHaveAttribute('placeholder', OWN_DEFAULT);
  await openEditor(page, id);
  await expect(field).toHaveValue('');
  await expect(field).toHaveAttribute('placeholder', OWN_DEFAULT);
  await expect(page.getByText(t('editor.resumeCommandHint'))).toBeVisible();
  await openLoopSettings(page, id);
  await expect(row).toHaveCount(0);

  await openEditor(page, id);
  await field.fill(VERBOSE);
  await expect(sample).toBeVisible();
  await saveLoop(page, id);
  expect(await commandOf(id)).toBe(VERBOSE);
  // The side card of the loop page, then the settings page.
  await expect(row).toContainText(t('loopSettings.resumeCommand'));
  await expect(row).toContainText(VERBOSE);
  await openLoopSettings(page, id);
  await expect(row).toContainText(VERBOSE);
  await openEditor(page, id);
  await expect(field).toHaveValue(VERBOSE);

  await field.fill('');
  await expect(sample).toHaveCount(0);
  await saveLoop(page, id);
  expect(await commandOf(id)).toBeNull();
  await openLoopSettings(page, id);
  await expect(row).toHaveCount(0);
});

test('editor: a long resume command wraps inside the loop settings, on the desktop and the phone', async ({ page }) => {
  const long = `claude --resume {sessionId} --append-system-prompt=${'x'.repeat(200)}`;
  const { id } = await claudeLoop(long);
  const row = page.getByTestId('config-resume-command');
  /** How far the text of the command goes past the right edge of its row, in pixels. */
  const past = () =>
    row.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return Math.max(0, Math.round(Math.max(...[...range.getClientRects()].map((r) => r.right)) - el.getBoundingClientRect().right));
    });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await openLoopSettings(page, id);
    await expect(row).toContainText(long);
    expect(await past(), `settings page at ${width} px`).toBe(0);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${sp.baseUrl}/loops/${id}`);
  await expect(row).toContainText(long);
  expect(await past(), 'side card').toBe(0);
});

test('editor: saving another field keeps the resume command that was set through the API', async ({ page }) => {
  const { id } = await claudeLoop(VERBOSE);
  await openEditor(page, id);
  await page.getByTestId('f-description').fill('Changed in the browser');
  await saveLoop(page, id);
  expect((await loopOf(id)).description).toBe('Changed in the browser');
  expect(await commandOf(id)).toBe(VERBOSE);
});

test('editor: a command without {sessionId} shows the error and is not saved; a refusal of the server shows under the field', async ({ page }) => {
  const { id } = await claudeLoop();
  const sent: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'PUT' && r.url().endsWith(`/api/loops/${id}`)) sent.push(r.postData() ?? '');
  });
  await openEditor(page, id);
  const field = page.getByTestId('loop-resume-command');
  const error = page.getByTestId('error-loop-resume-command');
  const save = page.getByTestId('form-submit');

  await field.fill('claude --continue');
  await expect(error).toHaveText(t('settings.terminal.err.missingSessionId'));
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(save).toBeDisabled();
  await field.press('Enter');
  await save.click({ force: true });
  expect(sent).toEqual([]);
  expect(await commandOf(id)).toBeNull();

  await field.fill(VERBOSE);
  await expect(error).toHaveCount(0);
  await expect(save).toBeEnabled();
  // The editor checks the field with the rules of the server, so only a forged answer can reach this path.
  await page.route(`**/api/loops/${id}`, (route) =>
    route.request().method() === 'PUT'
      ? route.fulfill({ status: 400, json: { error: { code: 'VALIDATION_FAILED', message: 'Invalid loop', details: { issues: [{ field: 'executor.config.resumeCommand', code: 'tooLong', message: 'Bad resume command: tooLong' }] } } } })
      : route.continue(),
  );
  await save.click();
  await expect(error).toHaveText(t('settings.terminal.err.tooLong'));
  await field.fill(OWN_DEFAULT);
  await expect(error).toHaveCount(0);
});

test('editor: the Resume command field still works when the settings of the server cannot be read', async ({ page }) => {
  const { id } = await claudeLoop();
  await page.route('**/api/settings/terminal', (route) => route.fulfill({ status: 500, json: { error: { code: 'INTERNAL', message: 'x' } } }));
  await openEditor(page, id);
  const field = page.getByTestId('loop-resume-command');
  await expect(field).not.toHaveAttribute('placeholder');
  await field.fill(VERBOSE);
  await saveLoop(page, id);
  expect(await commandOf(id)).toBe(VERBOSE);
});

test('editor: a hint says that the command of Settings cannot be read, until a command is typed', async ({ page }) => {
  await forgeRead(page, 'refuse');
  await page.goto(`${sp.baseUrl}/loops/new`);
  const field = page.getByTestId('loop-resume-command');
  const unread = page.getByTestId('resume-command-unread');
  await expect(unread).toBeVisible();
  await expect(unread).toHaveText(t('editor.resumeCommandUnread'));
  await expect(page.getByText(t('editor.resumeCommandHint'))).toBeVisible();
  await expect(field).not.toHaveAttribute('placeholder');
  await field.fill(VERBOSE);
  await expect(unread).toHaveCount(0);
});

// ── Open in terminal on the run page (OT7, UC-44; goals G1, G3 and G5) ───────────────────

/** An app that the server can start on every machine (spec D5), with a launcher that names the folder and the command. */
const CUSTOM = { app: 'custom', launcher: 'mytty --cwd {cwd} -e {command}' };

/** What the fake terminal got, one entry for each window that would have opened. */
const windows = (): unknown[] => {
  try {
    return readFileSync(terminalLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as unknown);
  } catch {
    return [];
  }
};
/** The window of one command: the argv of the launcher above, started in the repo folder. */
const windowOf = (command: string) => ({ app: 'custom', argv: ['mytty', '--cwd', fakeRepo, '-e', command], cwd: fakeRepo });

type Run = { id: string; loopId: string; status: string; sessionId: string | null };

/** Starts a Claude loop in `fakeRepo` and gives its first run once it has a session, and has ended unless `running`. */
async function claudeRun(opts: { resumeCommand?: string; running?: boolean } = {}): Promise<Run> {
  const repos = (await sp.api<{ items: { id: string; path: string }[] }>('GET', '/api/repos')).body.items;
  const repoId = repos.find((r) => r.path === fakeRepo)?.id ?? (await sp.api<{ id: string }>('POST', '/api/repos', { path: fakeRepo, name: basename(fakeRepo) })).body.id;
  const loop = await sp.api<Loop>('POST', '/api/loops', {
    repoId,
    name: `Terminal loop ${opts.resumeCommand ? 'own' : opts.running ? 'running' : 'default'}`,
    prompt: opts.running ? '[soak:600]' : 'go',
    cron: '0 0 1 1 *',
    timezone: 'Asia/Ho_Chi_Minh',
    timeoutSec: null,
    executor: { kind: 'claude', config: { model: 'haiku', effort: 'low', ...(opts.resumeCommand ? { resumeCommand: opts.resumeCommand } : {}) } },
  });
  expect(loop.status, JSON.stringify(loop.body)).toBe(201);
  expect((await sp.api('POST', `/api/loops/${loop.body.id}/start`)).status).toBe(200);
  const first = async () => (await sp.api<{ items: Run[] }>('GET', `/api/loops/${loop.body.id}/runs`)).body.items[0];
  await expect.poll(async () => { const run = await first(); return !!run?.sessionId && run.status === (opts.running ? 'running' : 'succeeded'); }, { timeout: 20_000 }).toBe(true);
  return (await first())!;
}

test.describe('open a run in a terminal', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  for (const [size, viewport] of [['the desktop', { width: 1440, height: 900 }], ['the phone', { width: 390, height: 844 }]] as const) {
    test(`Open in terminal on ${size}: the loop's command or the default in the repo folder, no button while running, a failure is named and Copy command still copies`, { tag: '@UC-44' }, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize(viewport);
      expect((await sp.api('PUT', '/api/settings/terminal', { ...CUSTOM, command: OWN_DEFAULT })).status).toBe(200);
      const open = page.getByTestId('run-open-terminal');
      const command = page.getByTestId('run-resume-cmd');
      const toast = (text: string) => page.locator('.toast', { hasText: text });
      const clipboard = () => page.evaluate(() => navigator.clipboard.readText());

      // A running run has a session and no button: resuming a session that still works would tangle it (spec D9).
      const running = await claudeRun({ running: true });
      await page.goto(`${sp.baseUrl}/runs/${running.id}`);
      await expect(page.getByTestId('run-header')).toHaveAttribute('data-status', 'running');
      await expect(page.getByTestId('run-session')).toHaveAttribute('data-session-id', running.sessionId!);
      await expect(page.getByTestId('run-resume')).toHaveCount(0);
      await expect(open).toHaveCount(0);
      expect((await sp.api('POST', `/api/loops/${running.loopId}/stop`)).status).toBe(200);

      // A loop with its own command: the page shows it, and the window runs it in the repo folder.
      const own = await claudeRun({ resumeCommand: VERBOSE });
      const ownCommand = `claude --resume ${own.sessionId} --verbose`;
      await page.goto(`${sp.baseUrl}/runs/${own.id}`);
      await expect(open).toBeVisible();
      await expect(command).toHaveText(ownCommand);
      expect(windows()).toEqual([]);
      // The button is disabled while its request runs, so a second press opens no second window.
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route('**/api/runs/*/terminal', async (route) => {
        await held;
        await route.continue();
      });
      await open.click();
      await expect(open).toBeDisabled();
      release();
      await expect(toast(t('toast.openedTerminal', { app: 'Custom', host: hostname() }))).toBeVisible();
      await expect(open).toBeEnabled();
      await page.unroute('**/api/runs/*/terminal');
      expect(windows()).toEqual([windowOf(ownCommand)]);

      // A loop without one: the command of Settings.
      const plain = await claudeRun();
      const plainCommand = `claude --resume ${plain.sessionId} --dangerously-skip-permissions`;
      await page.goto(`${sp.baseUrl}/runs/${plain.id}`);
      await expect(command).toHaveText(plainCommand);
      await open.click();
      await expect.poll(windows).toEqual([windowOf(ownCommand), windowOf(plainCommand)]);

      // The terminal does not start: the toast names the reason and the fix, and Copy command still copies (G5).
      await sp.shutdown();
      sp.setEnv('FAKE_TERMINAL_FAIL', 'notFound');
      try {
        await sp.start();
        await page.reload();
        await open.click();
        await expect(page.locator('.toast.is-err')).toHaveText(t('toast.openTerminalFailed.notFound', { app: 'Custom', host: hostname() }));
        expect(windows()).toHaveLength(2);
        await page.evaluate(() => navigator.clipboard.writeText(''));
        await page.getByTestId('run-resume-copy').click();
        await expect(toast(t('run.copiedResume', { cmd: plainCommand }))).toBeVisible();
        expect(await clipboard()).toBe(plainCommand);
      } finally {
        await sp.shutdown();
        sp.setEnv('FAKE_TERMINAL_FAIL', '');
        await sp.start();
      }
    });
  }
});

test('run page: no command while the terminal settings are read; when they cannot be read, the standard command says that it is one', async ({ page }) => {
  test.setTimeout(90_000);
  await setDefault(OWN_DEFAULT);
  const plain = await claudeRun();
  const own = await claudeRun({ resumeCommand: VERBOSE });
  const command = page.getByTestId('run-resume-cmd');
  const loading = page.getByTestId('run-resume-loading');
  const unread = page.getByTestId('run-resume-unread');
  const copy = page.getByTestId('run-resume-copy');
  const read = await forgeRead(page, 'hold');

  await page.goto(`${sp.baseUrl}/runs/${plain.id}`);
  await expect(page.getByTestId('run-resume')).toBeVisible();
  await expect(loading).toBeVisible();
  await expect(command).toHaveCount(0);
  await expect(copy).toBeDisabled();
  // A loop with its own command needs nothing from Settings.
  await page.goto(`${sp.baseUrl}/runs/${own.id}`);
  await expect(command).toHaveText(`claude --resume ${own.sessionId} --verbose`);
  await expect(loading).toHaveCount(0);
  await expect(copy).toBeEnabled();

  read.answer('pass');
  await page.goto(`${sp.baseUrl}/runs/${plain.id}`);
  await expect(command).toHaveText(`claude --resume ${plain.sessionId} --dangerously-skip-permissions`);
  await expect(copy).toBeEnabled();
  await expect(unread).toHaveCount(0);

  read.answer('refuse');
  await page.reload();
  await expect(command).toHaveText(`claude --resume ${plain.sessionId}`);
  await expect(unread).toHaveText(t('run.commandUnread'));
  await expect(copy).toBeEnabled();
});

/** An app that is not there is named; Custom with no launcher was never there (issue 569). */
test('Open in terminal with no launcher: the toast says that none is set and names Settings; an app that is gone keeps its text', async ({ page }) => {
  // Windows always has Command Prompt and macOS always has Terminal, so only Linux can have no known app.
  test.skip(process.platform !== 'linux', 'every other platform has a terminal app that is always there');
  test.setTimeout(90_000);
  const run = await claudeRun();
  const empty = mkdtempSync(join(tmpdir(), 'lc-no-terminals-'));
  const path = `${bin}${delimiter}${process.env.PATH ?? ''}`;
  const toast = page.locator('.toast.is-err');
  await sp.shutdown();
  sp.setEnv('PATH', empty);
  try {
    await sp.start();
    // An untouched database on a machine with no known app: the app is Custom and its launcher is empty.
    expect(await stored()).toMatchObject({ app: 'custom', launcher: '' });
    await page.goto(`${sp.baseUrl}/runs/${run.id}`);
    await page.getByTestId('run-open-terminal').click();
    await expect(toast).toBeVisible();
    await expect(toast).not.toContainText('no longer');
    await expect(toast).not.toContainText('another terminal app');
    await expect(toast).toContainText(t('settings.terminal.launcher'));
    await expect(toast).toContainText(t('nav.settings'));
    await expect(toast).toHaveText(t('toast.openTerminalFailed.noLauncher', { host: hostname() }));

    // An app of the list that this machine no longer has.
    expect((await sp.api('PUT', '/api/settings/terminal', { app: PLATFORM.pick, command: DEFAULT_COMMAND, launcher: '' })).status).toBe(200);
    await page.reload();
    await page.getByTestId('run-open-terminal').click();
    const label = (await stored()).apps.find((a) => a.id === PLATFORM.pick)!.label;
    await expect(toast).toHaveText(t('toast.openTerminalFailed.notAvailable', { app: label, host: hostname() }));
    expect(windows()).toEqual([]);
  } finally {
    await sp.shutdown();
    sp.setEnv('PATH', path);
    await sp.start();
    rmSync(empty, { recursive: true, force: true });
  }
});

test.describe('the toast of the copied command', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  test('the copied toast keeps a long command inside itself and on the screen, on the desktop and the phone', async ({ page }) => {
    test.setTimeout(90_000);
    // 180 characters with no break point (issue 570).
    const own = `claude --resume {sessionId} --append-system-prompt=${'x'.repeat(180)} --model opus`;
    const run = await claudeRun({ resumeCommand: own });
    const copied = t('run.copiedResume', { cmd: own.replace('{sessionId}', run.sessionId!) });
    const past: Record<number, { textPastToast: number; offLeft: number; offRight: number }> = {};
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${sp.baseUrl}/runs/${run.id}`);
      await page.getByTestId('run-resume-copy').click();
      const toast = page.locator('.toast');
      await expect(toast).toHaveText(copied);
      past[width] = await toast.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return {
          textPastToast: el.scrollWidth - el.clientWidth,
          offLeft: Math.max(0, Math.round(-box.left)),
          offRight: Math.max(0, Math.round(box.right - document.documentElement.clientWidth)),
        };
      });
    }
    const inside = { textPastToast: 0, offLeft: 0, offRight: 0 };
    expect(past).toEqual({ 1440: inside, 390: inside });
  });
});
