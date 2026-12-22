// The test server comes back on the port that it had: after a kill or a shutdown, and the database proxy after a cut (issue 556).
// A port that is given back in between belongs to nobody, so another process can take it and the way back fails with
// EADDRINUSE. Here that other process is certain: it asks for the port while the server, or the database, is down.
import { createServer, type Server } from 'node:net';
import { describe, expect, it } from 'vitest';
import { ServerProcess } from '../support/server-process';

/** Another process that wants `port`: its listener when it gets the number, else the error code. It drops each connection. */
function take(port: number): Promise<{ server?: Server; code?: string }> {
  const server = createServer((socket) => socket.destroy());
  return new Promise((resolve) => {
    server.once('error', (e: NodeJS.ErrnoException) => resolve({ code: e.code }));
    server.listen(port, '127.0.0.1', () => resolve({ server }));
  });
}

/** What a client gets from the console: the status, or the name of the error. A request that hangs gives `TimeoutError`. */
function answer(sp: ServerProcess): Promise<number | string> {
  return fetch(`${sp.baseUrl}/api/health`, { signal: AbortSignal.timeout(5_000) }).then(
    (res) => res.status,
    (e: Error) => e.name,
  );
}

/** The port of the database proxy: the startup line of the server names the database URL that it uses. */
function dbProxyPort(sp: ServerProcess): number {
  const found = /\(DB postgres:\/\/[^@]*@127\.0\.0\.1:(\d+)\//.exec(sp.logs.join(''));
  if (!found) throw new Error('the server did not print its database URL');
  return Number(found[1]);
}

describe('ServerProcess while another process wants a port of a stopped part', () => {
  it.each(['kill', 'shutdown'] as const)(
    'after %s: a request fails at once, and the server comes back on its port',
    async (how) => {
      const sp = await ServerProcess.launch();
      const port = sp.port;
      let other: Awaited<ReturnType<typeof take>> | undefined;
      try {
        await sp[how]();
        expect(await answer(sp)).toBe('TypeError');
        other = await take(port);
        await sp.start();
        expect(other.code).toBe('EADDRINUSE');
        expect(sp.port).toBe(port);
        expect(await answer(sp)).toBe(200);
      } finally {
        other?.server?.close();
        await sp.stop();
      }
    },
    90_000,
  );

  it('after cutDb: the database is down, and restoreDb brings it back on the same port', async () => {
    const sp = await ServerProcess.launch();
    let other: Awaited<ReturnType<typeof take>> | undefined;
    try {
      const port = dbProxyPort(sp);
      await sp.cutDb();
      await expect.poll(() => answer(sp), { timeout: 15_000 }).toBe(503);
      other = await take(port);
      await sp.restoreDb();
      expect(other.code).toBe('EADDRINUSE');
      await expect.poll(() => answer(sp), { timeout: 15_000 }).toBe(200);
    } finally {
      other?.server?.close();
      await sp.stop();
    }
  }, 90_000);
});
