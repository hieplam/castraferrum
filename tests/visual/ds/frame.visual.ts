// The new frame, Settings and Not found (UI uplift, task U14) next to the approved new preview (design/ds/preview/shots/):
// 12 states, light and dark = 24 pairs. Every state is rebuilt on the real app: a real server, a really killed server, a
// really cut Postgres, a held request. The DB carries the world of the new preview (tests/support/preview-world.ts with
// DS_DATA_JS), the server and browser clocks stand at PREVIEW_NOW, and the only masks are `settings-address` and
// `settings-version` (the machine's address and the build's version). The regions are the ones the task owns: the whole
// page for Settings and Not found, the top bar and the banner (desktop) or the banner and the tab bar (phone) for the
// frame states; the page of the Loops states is compared by the Loops task.
import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { en } from '../../../shared/i18n/en';
import { DS_DATA_JS, PREVIEW_NOW, previewData, previewDirs, previewTerminal, seedPreviewWorld } from '../../support/preview-world';
import { liveDbUrl, ServerProcess } from '../../support/server-process';
import { PHONE_VIEW, PREVIEW_VIEW, regions, setLang, snap, writeReport } from './kit';

/** The English text of a key of shared/i18n/en.ts with `{x}` filled in, like the app does. */
const tEn = (key: keyof typeof en, params: Record<string, string | number> = {}) =>
  en[key].replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));

test.afterAll(() => writeReport('frame'));

/** Settings with the Terminal group drawn: its values arrive after the page. */
async function openSettings(page: Page, baseUrl: string) {
  await page.goto(`${baseUrl}/settings`);
  await settled(page);
  await expect(page.getByTestId('settings-terminal-app')).toBeVisible();
}

/** Leaves the field that was typed in, as the preview draws the state: no focus ring. */
const blur = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

const settingsRegions = () => [regions.topbar(), regions.page(['settings-address', 'settings-version'])];
const phoneSettings = () => [regions.page(['settings-address', 'settings-version']), regions.tabbar()];

/** Settings with the read of the terminal settings held (`loading`) or refused (`failed`: the page asks once more, then says so). */
async function terminalUnread(page: Page, baseUrl: string, how: 'loading' | 'failed') {
  await page.route('**/api/settings/terminal', (route) => (how === 'loading' ? undefined : route.fulfill({ status: 500, json: { error: { code: 'INTERNAL', message: 'x' } } })));
  await page.goto(`${baseUrl}/settings`);
  await settled(page);
  await expect(page.getByTestId(`settings-terminal-${how}`)).toBeVisible();
}

/** One server for a describe block; `world()` = a clean DB with the new preview's world and the clocks at PREVIEW_NOW. */
function useServer() {
  const ctx = {} as { sp: ServerProcess; db: pg.Pool; world(page: Page): Promise<void> };
  test.beforeAll(async () => {
    ctx.sp = await ServerProcess.launch();
    ctx.db = new pg.Pool({ connectionString: liveDbUrl(), max: 2 });
    ctx.world = async (page) => {
      expect((await ctx.sp.api('POST', '/api/__test/reset')).status).toBe(204);
      // The server clock BEFORE seeding, or the ticker would run the runs that are already overdue.
      expect((await ctx.sp.api('POST', '/api/__test/clock', { at: PREVIEW_NOW.toISOString() })).status).toBe(200);
      expect((await ctx.sp.api('POST', '/api/__test/dirs', { paths: previewDirs(DS_DATA_JS) })).status).toBe(204);
      await seedPreviewWorld(ctx.db, {}, DS_DATA_JS);
      await page.clock.setFixedTime(PREVIEW_NOW);
      await previewTerminal(page, DS_DATA_JS);
    };
  });
  test.afterAll(async () => {
    await ctx.sp?.stop();
    await ctx.db?.end();
  });
  return ctx;
}

/**
 * The frame is settled: the nav counts are in, the connection shows the server and the database answering, and every font face the
 * pages use is loaded. A face is fetched the first time text needs it, so one that is still unfetched when the server is killed
 * would fail to load and the text would be drawn in the fallback font.
 */
async function settled(page: Page) {
  await expect(page.getByTestId('conn')).toHaveAttribute('data-server', 'ok');
  await expect(page.getByTestId('conn')).toHaveAttribute('data-db', 'ok');
  await expect(page.getByTestId('nav-repos-count')).toHaveText('4');
  await page.evaluate(() =>
    Promise.all(['400', '500', '600', '700'].map((w) => document.fonts.load(`${w} 14px "Be Vietnam Pro"`)).concat(document.fonts.load('400 14px "JetBrains Mono"'))),
  );
}

test.describe('desktop frame, Settings and Not found against the preview', () => {
  test.describe.configure({ mode: 'serial' });
  test.use(PREVIEW_VIEW);
  const ctx = useServer();

  test('settings and not found', async ({ page }) => {
    test.setTimeout(120_000);
    await ctx.world(page);
    await openSettings(page, ctx.sp.baseUrl);
    await expect(page.getByTestId('settings-theme-auto')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('settings-db')).toContainText(tEn('settings.answering'));
    await snap(page, 'settings', 'Settings, everything connected', [regions.topbar(), regions.page(['settings-address', 'settings-version'])]);

    await page.goto(`${ctx.sp.baseUrl}/no/such/page`);
    await settled(page);
    await expect(page.getByText(tEn('missing.title'))).toBeVisible();
    await snap(page, 'not-found', 'Unknown URL: empty state with a link to Loops', [regions.topbar(), regions.page()]);
  });

  test('the Terminal group: the app found, Custom, a refused command', async ({ page }) => {
    test.setTimeout(120_000);
    await ctx.world(page);
    const w = previewData(DS_DATA_JS).terminal;
    await openSettings(page, ctx.sp.baseUrl);
    await snap(page, 'settings-terminal', 'The Terminal group of Settings', settingsRegions());

    await page.getByTestId('settings-terminal-app').selectOption(w.custom.app);
    await page.getByTestId('settings-terminal-launcher').fill(w.custom.launcher);
    await blur(page);
    await snap(page, 'settings-terminal-custom', 'The app is Custom: the Launcher field', settingsRegions());

    await openSettings(page, ctx.sp.baseUrl);
    await page.getByTestId('settings-terminal-command').fill(w.bad.command);
    await blur(page);
    await expect(page.getByTestId('settings-terminal-save')).toBeDisabled();
    await snap(page, 'settings-terminal-err', 'A command without {sessionId}: the error, Save disabled', settingsRegions());
  });

  test('the Terminal group while its values are read, and when they cannot be read', async ({ page }) => {
    test.setTimeout(120_000);
    await ctx.world(page);
    await terminalUnread(page, ctx.sp.baseUrl, 'loading');
    await snap(page, 'settings-terminal-loading', 'The Terminal group while its values are read', settingsRegions());
    await terminalUnread(page, ctx.sp.baseUrl, 'failed');
    await snap(page, 'settings-terminal-failed', 'The values of the Terminal group cannot be read: Retry', settingsRegions());
  });

  test('loading', async ({ page }) => {
    test.setTimeout(120_000);
    await ctx.world(page);
    // The figures have not arrived (stats held); the repo list, the live stream and the health check answer, as in the preview.
    await page.route('**/api/stats**', () => undefined);
    await page.goto(`${ctx.sp.baseUrl}/`);
    await settled(page);
    await expect(page.getByTestId('nav-loops')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('nav-loops')).toHaveText(tEn('nav.loops'));
    await snap(page, 'frame-loading', 'First load: the top bar without the Loops count', [regions.topbar()], 'frame-bar-loading');
  });

  test('lost connection, then reconnected', async ({ page }) => {
    test.setTimeout(120_000);
    await ctx.world(page);
    await page.goto(`${ctx.sp.baseUrl}/`);
    await settled(page);
    await expect(page.getByTestId('nav-loops')).toContainText('7');
    await ctx.sp.kill();
    // attempt 1 (wait 1 second), attempt 2 (2 seconds), attempt 3 (4 seconds): exactly the text of the preview
    await expect(page.getByTestId('banner-disconnected')).toContainText(tEn('banner.lostRetry', { n: 3, s: 4 }), { timeout: 10_000 });
    await expect(page.getByTestId('conn')).toHaveAttribute('data-server', 'down');
    await snap(page, 'frame-disconnected', 'Lost connection: red banner with the attempt and the retry time', [regions.topbar(), regions.banner()], 'frame-bar-disconnected');

    // Restart: recovery stops every loop (UC-15), so seed the world again BEFORE the browser reconnects.
    await page.route('**/api/events**', (r) => r.abort());
    await ctx.sp.start();
    await ctx.world(page);
    await page.unroute('**/api/events**');
    await expect(page.getByTestId('banner-reconnected')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('banner-reconnected')).toContainText(tEn('banner.back'));
    await snap(page, 'frame-reconnected', 'Info banner: reconnected, data refreshed', [regions.topbar(), regions.banner()]);
  });

  test('database down', async ({ page }) => {
    test.setTimeout(120_000);
    await ctx.world(page);
    // The state the preview draws: the console is open with the Loops list loaded when the database stops answering.
    await page.goto(`${ctx.sp.baseUrl}/`);
    await settled(page);
    await expect(page.getByTestId('loop-row')).toHaveCount(7);
    // Settings was opened once before: the Terminal group is on the server, so the page shows the values that it read then.
    await page.getByTestId('nav-settings').click();
    await expect(page.getByTestId('settings-terminal-app')).toBeVisible();
    await page.getByTestId('nav-loops').click();
    await expect(page.getByTestId('loop-row')).toHaveCount(7);
    await page.getByTestId('nav-settings').click();
    await expect(page.getByTestId('nav-settings')).toHaveAttribute('aria-current', 'page');
    await ctx.sp.cutDb();
    try {
      await expect(page.getByTestId('banner-db-down')).toContainText(tEn('banner.db'), { timeout: 15_000 });
      await expect(page.getByTestId('conn')).toHaveAttribute('data-db', 'down');
      await expect(page.getByTestId('settings-db')).toContainText(tEn('settings.notAnswering'));
      // The pointer stands on the link that was clicked, and its hover colour is near the bar's.
      await page.mouse.move(1430, 890);
      await snap(page, 'settings-db-down', 'Settings with the database not answering', [regions.topbar(), regions.page(['settings-address', 'settings-version'])]);
      // The same state on the Loops path, where the preview draws it: the Loops link is the active one. Coming back a
      // minute later reloads the list (it is stale; the browser clock is frozen, so it is moved on for the reload and back
      // for the shot); the reload and its one retry fail with the database down.
      const failed: string[] = [];
      page.on('response', (r) => {
        if (/\/api\/loops(\?|$)/.test(r.url()) && r.status() >= 500) failed.push(r.url());
      });
      await page.clock.setFixedTime(new Date(PREVIEW_NOW.getTime() + 60_000));
      await page.getByTestId('nav-loops').click();
      await expect(page.getByTestId('nav-loops')).toHaveAttribute('aria-current', 'page');
      await expect(page.getByTestId('banner-db-down')).toBeVisible();
      await expect.poll(() => failed.length, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
      await page.clock.setFixedTime(PREVIEW_NOW);
      // castraferrum#196: the list loaded before stays, like the figures: no skeleton, no error, the seven rows, the counts.
      await expect(page.getByTestId('list-loading')).toBeHidden();
      await expect(page.getByTestId('list-error')).toBeHidden();
      await expect(page.getByTestId('loop-row')).toHaveCount(7);
      await expect(page.getByTestId('tab-all')).toHaveText(`${tEn('list.filter.all')} 7`);
      await page.mouse.move(1430, 890);
      await snap(page, 'frame-db-down', 'Server up, database not answering: warning banner, "Database not answering", the last list', [regions.topbar(), regions.banner(), regions.page()]);
      // With no list loaded yet (a reload), the database down shows the error state at once, never a waiting skeleton.
      await page.reload();
      await expect(page.getByTestId('banner-db-down')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId('list-error')).toBeVisible({ timeout: 500 });
      await expect(page.getByTestId('list-loading')).toBeHidden();
    } finally {
      await ctx.sp.restoreDb();
    }
  });
});

test.describe('phone frame, Settings and Not found against the preview', () => {
  test.describe.configure({ mode: 'serial' });
  test.use(PHONE_VIEW);
  const ctx = useServer();

  test('settings, Vietnamese settings and not found', async ({ page }) => {
    test.setTimeout(120_000);
    await ctx.world(page);
    await openSettings(page, ctx.sp.baseUrl);
    await expect(page.getByTestId('tab-settings')).toHaveAttribute('aria-current', 'page');
    await snap(page, 'phone-settings', 'Settings on the phone', [regions.page(['settings-address', 'settings-version']), regions.tabbar()]);
    await snap(page, 'phone-settings-terminal', 'The Terminal group on the phone', [regions.page(['settings-address', 'settings-version']), regions.tabbar()]);

    await setLang(page, 'vi');
    await expect(page.getByTestId('settings-lang-vi')).toHaveAttribute('aria-checked', 'true');
    await settled(page);
    await snap(page, 'phone-vi-settings', 'Settings in Vietnamese on the phone', [regions.page(['settings-address', 'settings-version']), regions.tabbar()]);
    await setLang(page, 'en');

    await page.goto(`${ctx.sp.baseUrl}/no/such/page`);
    await settled(page);
    await expect(page.getByText(tEn('missing.title'))).toBeVisible();
    await snap(page, 'phone-not-found', 'Unknown URL on the phone', [regions.page(), regions.tabbar()]);
  });

  test('the Terminal group while its values are read, and when they cannot be read', async ({ page }) => {
    test.setTimeout(120_000);
    await ctx.world(page);
    await terminalUnread(page, ctx.sp.baseUrl, 'loading');
    await snap(page, 'phone-settings-terminal-loading', 'The Terminal group on the phone while its values are read', phoneSettings());
    await terminalUnread(page, ctx.sp.baseUrl, 'failed');
    await snap(page, 'phone-settings-terminal-failed', 'The values of the Terminal group cannot be read: Retry, on the phone', phoneSettings());
  });

  test('loading', async ({ page }) => {
    test.setTimeout(120_000);
    await ctx.world(page);
    // The figures and the list have not arrived (both held), as in the preview: the page is as tall as the preview's, so
    // the tab bar sits at the same bottom (castraferrum#198).
    await page.route('**/api/stats**', () => undefined);
    await page.route(/\/api\/loops(\?|$)/, () => undefined);
    await page.goto(`${ctx.sp.baseUrl}/`);
    await settled(page);
    await expect(page.getByTestId('list-loading')).toBeVisible();
    await expect(page.getByTestId('tab-loops')).toHaveAttribute('aria-current', 'page');
    await snap(page, 'phone-frame-loading', 'First load on the phone: the tab bar, Loops active', [regions.tabbar()], 'phone-frame-bar-loading');
  });

  test('lost connection', async ({ page }) => {
    test.setTimeout(120_000);
    await ctx.world(page);
    await page.goto(`${ctx.sp.baseUrl}/`);
    await settled(page);
    await ctx.sp.kill();
    await expect(page.getByTestId('banner-disconnected')).toContainText(tEn('banner.lostRetry', { n: 3, s: 4 }), { timeout: 10_000 });
    await snap(page, 'phone-frame-disconnected', 'Lost connection on the phone: banner and tab bar', [regions.banner(), regions.tabbar()], 'phone-frame-bar-disconnected');
    await ctx.sp.start();
  });
});

test.describe('Settings on the narrowest phone (320 px) against the preview', () => {
  test.describe.configure({ mode: 'serial' });
  test.use({ ...PHONE_VIEW, viewport: { width: 320, height: 844 } });
  const ctx = useServer();

  test('a long terminal app, in English and Vietnamese', async ({ page }) => {
    test.setTimeout(120_000);
    await ctx.world(page);
    await openSettings(page, ctx.sp.baseUrl);
    for (const [lang, id] of [['en', 'narrow-settings-terminal'], ['vi', 'narrow-vi-settings-terminal']] as const) {
      await setLang(page, lang);
      await settled(page);
      await page.getByTestId('settings-terminal-app').selectOption('powershell');
      await blur(page);
      await snap(page, id, 'The chosen terminal app under its label (320 px)', phoneSettings());
    }
  });
});
