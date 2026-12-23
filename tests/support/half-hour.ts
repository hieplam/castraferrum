// For the e2e tests that count the runs of a half-hour loop started on the wall time (castraferrum#602 did the same for minute loops).
import { expect, type APIRequestContext, type Page } from '@playwright/test';

const HALF_HOUR_MS = 30 * 60_000;
/** Longer than the time limit of any test that calls the helper. */
const CLEAR_MS = 2 * 60_000;

/**
 * Call it before Start and before the page opens. When the next half-hour mark of the server clock is near, moves that clock forward to
 * 5 s past the mark, so no run of a half-hour schedule is added while the test runs, and gives the browser the same time, because the
 * page computes its durations from its own clock. Returns by how many ms the server clock is ahead of this machine: a test that
 * compares a time of the server with a time it took itself adds it.
 */
export async function clockClearOfAHalfHourMark(request: APIRequestContext, page: Page): Promise<number> {
  const clock = async (advanceMs: number) => {
    const res = await request.post('/api/__test/clock', { data: { advanceMs } });
    expect(res.status()).toBe(200);
    return Date.parse((await res.json()).now as string);
  };
  let now = await clock(0);
  const left = HALF_HOUR_MS - (now % HALF_HOUR_MS);
  if (left < CLEAR_MS) now = await clock(left + 5_000);
  const ahead = now - Date.now();
  if (ahead > 1_000) await page.clock.setSystemTime(now);
  return ahead;
}
