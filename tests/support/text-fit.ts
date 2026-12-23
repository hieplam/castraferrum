/// <reference lib="dom" />
// Measures the text of the controls of a page in a real browser: a label that runs over its segment, a value that is wider than its
// field, a phrase that breaks in two (castraferrum#572, castraferrum#576). Each function gives one entry per control that it measured,
// so a test can also see that the controls were on the page. Pixels, rounded up: 0 = the whole text is inside.
import type { Page } from '@playwright/test';

export type Fit = { name: string; text: string; past: number };

/** Every visible segment of the segmented controls (radio groups) of the page: how far its text runs over the edge of the segment, at the start or at the end. */
export const segmentFit = (page: Page): Promise<Fit[]> =>
  page.getByRole('radio').evaluateAll((els) =>
    els
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => {
        const box = el.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(el);
        const rects = [...range.getClientRects()].filter((r) => r.width > 0);
        const past = Math.max(...rects.map((r) => Math.max(box.left - r.left, r.right - box.right)));
        return { name: el.getAttribute('data-testid') ?? '', text: (el.textContent ?? '').trim(), past: Math.max(0, Math.ceil(past - 0.5)) };
      }),
  );

/**
 * The rows of a group (label, control, chevron) whose controls have these test ids: how much wider the value (the chosen option, the typed
 * text or the placeholder) is than the room of its control, how far the label runs over the row, and whether the chevron is off the line of its value.
 */
export const rowFit = (page: Page, testIds: string[]): Promise<(Fit & { labelPast: number; chevronOff: boolean })[]> =>
  Promise.all(
    testIds.map((id) =>
      page.getByTestId(id).evaluate((control: HTMLElement) => {
        const row = control.parentElement!;
        const text =
          control instanceof HTMLSelectElement
            ? (control.selectedOptions[0]?.textContent ?? '')
            : control instanceof HTMLInputElement
              ? control.value || control.placeholder
              : (control.textContent ?? '');
        const cs = getComputedStyle(control);
        const probe = document.createElement('span');
        Object.assign(probe.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre', font: cs.font, letterSpacing: cs.letterSpacing });
        probe.textContent = text;
        document.body.append(probe);
        const room = control.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        const past = probe.getBoundingClientRect().width - room;
        probe.remove();
        const range = document.createRange();
        range.selectNodeContents(row.firstElementChild!);
        const labelPast = Math.max(...[...range.getClientRects()].map((r) => r.right)) - row.getBoundingClientRect().right;
        const box = control.getBoundingClientRect();
        const chevron = control.nextElementSibling!;
        if (!(chevron instanceof SVGElement)) throw new Error(`${control.id}: no chevron after the control`);
        const line = chevron.getBoundingClientRect();
        const middle = line.top + line.height / 2;
        return {
          name: control.id,
          text,
          past: Math.max(0, Math.ceil(past - 0.5)),
          labelPast: Math.max(0, Math.ceil(labelPast)),
          chevronOff: middle < box.top || middle > box.bottom,
        };
      }),
    ),
  );

/** The number of lines that the text of each visible match of `selector` takes. */
export const lineCounts = (page: Page, selector: string): Promise<{ text: string; lines: number }[]> =>
  page.locator(selector).evaluateAll((els) =>
    els
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const tops = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)));
        return { text: (el.textContent ?? '').trim(), lines: tops.size };
      }),
  );

/** How far the page scrolls sideways. */
export const sideways = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
