// Draws one state of the design preview (design/ds/preview/app.html?state=<id>&theme=<t>) in a browser and shoots it. Two users, so that
// both see the same picture: `bun run design:shots` (the approved PNG files) and the visual tests (tests/visual/ds/kit.ts), which draw the
// approved preview in the browser that shoots the app (issue 546). The two generated files of the preview come from `generated`, so the
// page never reads a stale copy on the disk. The preview loads its fonts from node_modules, so it needs no network.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_DESIGN, GENERATED } from './design-states.mjs';

/** The visible fixed elements of a page taller than the viewport (a full-page shot paints them mid-page), as "tag.class". Runs in the page. */
export const midPageBars = () => {
  const tall = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
  if (tall <= window.innerHeight) return [];
  return [...document.querySelectorAll('body *')]
    .filter((el) => getComputedStyle(el).position === 'fixed' && el.getBoundingClientRect().height > 0)
    .map((el) => `${el.tagName.toLowerCase()}${[...el.classList].map((c) => `.${c}`).join('')} (page ${tall}px, viewport ${window.innerHeight}px)`);
};

/** Makes the viewport as tall as the page (a few rounds: a page may grow with its viewport), so fixed bars sit at its real bottom. */
async function growToPage(page, width) {
  for (let i = 0; i < 3; i++) {
    const { tall, inner } = await page.evaluate(() => ({ tall: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight), inner: window.innerHeight }));
    if (tall <= inner) return;
    await page.setViewportSize({ width, height: tall });
  }
}

/**
 * Opens a state (an entry of states.js) in `theme` in a new context of `browser`, ready for a shot. `problems` = what the page reports
 * (a missing text, a draw error, a script error, a fixed bar mid-page); a page with a problem is no reference. Call `close` at the end.
 * @param {import('@playwright/test').Browser} browser
 * @param {{ id: string, vp?: number[], fixed?: boolean }} state
 * @param {string} theme
 * @param {{ designDir?: string, generated: Record<string, string> }} opts
 */
export async function drawState(browser, state, theme, { designDir = DEFAULT_DESIGN, generated }) {
  const [width = 1440, height = 900] = state.vp ?? [];
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  /** @type {string[]} */
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  for (const name of GENERATED) {
    await page.route((url) => url.pathname.endsWith(`/preview/${name}`), (route) => route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: generated[name] }));
  }
  await page.goto(`${pathToFileURL(join(designDir, 'preview', 'app.html')).href}?state=${state.id}&theme=${theme}`, { waitUntil: 'load' });
  // The page draws while it loads, so each font that a text needs is on its way now; `ready` resolves when all have arrived.
  await page.evaluate(() => document.fonts.ready);
  const pv = /** @type {{ problems: string[] } | undefined} */ (await page.evaluate(() => Reflect.get(window, '__PV')));
  const problems = [...errors, ...(pv?.problems ?? (pv ? [] : ['the page did not run preview.js']))];
  if (!state.fixed) {
    await growToPage(page, width);
    problems.push(...(await page.evaluate(midPageBars)).map((b) => `fixed bar mid-page: ${b}`));
  }
  return {
    page,
    problems,
    /** @param {string} path */
    shoot: (path) => page.screenshot({ path, fullPage: !state.fixed, animations: 'disabled', caret: 'hide' }),
    close: () => context.close(),
  };
}
