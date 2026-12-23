// `startThenSkippedRun` gives exactly one skipped run at every position of the clock. A `* * * * *` loop fires once for each minute
// boundary that the clock passes, so a helper that only adds 61 s gives two skipped runs when the clock is near a boundary. Each test
// below puts the clock at such a position. It first waits for a tick: the next one is then one tick period away, and the result is certain.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loopBody, resetApi, startApi, startThenSkippedRun, type ApiServer } from '../support/api-kit';

const TICK_MS = 1000;
let server: ApiServer;
let base: string;
beforeAll(async () => {
  server = await startApi({ tickEveryMs: TICK_MS });
  base = await server.listen();
});
afterAll(async () => {
  await server?.shutdown();
});
beforeEach(async () => {
  await resetApi(server);
});

async function call(method: string, url: string, body?: unknown) {
  const res = await fetch(base + url, {
    method,
    ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  return (await res.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}
const nextTick = async (ticks = 1) => {
  const from = server.inspect.ticks();
  await vi.waitFor(() => expect(server.inspect.ticks()).toBeGreaterThanOrEqual(from + ticks), { timeout: 15_000, interval: 10 });
};
/** Puts the clock `ms` before a minute boundary that is at least one minute ahead. */
async function clockBeforeFireTime(ms: number): Promise<void> {
  const { now } = await call('POST', '/api/__test/clock', { advanceMs: 0 });
  const boundary = (Math.floor(Date.parse(now as string) / 60_000) + 3) * 60_000;
  await call('POST', '/api/__test/clock', { at: new Date(boundary - ms).toISOString() });
}
/** The statuses of the runs, newest first, after two more ticks: a second skipped run has had its chance to appear. */
async function statusesAfterTwoMoreTicks(loopId: string): Promise<string[]> {
  await nextTick(2);
  return ((await call('GET', `/api/loops/${loopId}/runs`)).items as { status: string }[]).map((r) => r.status);
}

describe('startThenSkippedRun', () => {
  it('a move of 61 s that ends 1.5 ticks before a fire time: one skipped run', async () => {
    const loop = await call('POST', '/api/loops', loopBody({ cron: '* * * * *' }));
    await nextTick();
    await clockBeforeFireTime(61_000 + 1.5 * TICK_MS);
    await startThenSkippedRun(server, base, loop.id as string);
    expect(await statusesAfterTwoMoreTicks(loop.id as string)).toEqual(['skipped', 'running']);
  });

  it('a fire time that is half a tick away at Start, while the first run starts up: one skipped run', async () => {
    const loop = await call('POST', '/api/loops', loopBody({ cron: '* * * * *' }));
    await nextTick();
    await clockBeforeFireTime(TICK_MS / 2);
    await startThenSkippedRun(server, base, loop.id as string, () => nextTick(2));
    expect(await statusesAfterTwoMoreTicks(loop.id as string)).toEqual(['skipped', 'running']);
  });
});
