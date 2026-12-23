// The transcript on the run screen, compared with the session file.
import { expect, type Page } from '@playwright/test';
import type { FileEntry } from './claude-transcript';

/**
 * The last assistant entry on the screen IS `entry` of the file: the same line timestamp and the whole text, no more and no less.
 * An earlier entry in that place fails, also one with the same words.
 */
export async function expectFinalEntry(page: Page, entry: FileEntry): Promise<void> {
  const last = page.getByTestId('run-transcript').locator('[data-kind=assistant]').last();
  await expect(last).toHaveAttribute('data-at', entry.at as string, { timeout: 10_000 });
  // The first child is the head (time and label), the second the text.
  await expect(last.locator(':scope > :nth-child(2)')).toHaveText(entry.text, { timeout: 10_000 });
}
