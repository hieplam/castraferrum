// A port number that is picked first and used later belongs to nobody in between (issue 555). The test support picked a free
// port, closed the listener, and only then started the server child on that number, so anyone on the machine could take it and
// the launch failed with EADDRINUSE. Here that other process is certain: each port that this process releases while a server is
// launched is taken again at once.
import { createServer, Server } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ServerProcess } from '../support/server-process';

/** From now on, a listener on 127.0.0.1 that this process closes has a new owner before the caller of `close` goes on. */
function takeReleasedPorts(): { ports: number[]; stop(): Promise<void> } {
  const realClose = Server.prototype.close;
  const owners: Server[] = [];
  const ports: number[] = [];
  const spy = vi.spyOn(Server.prototype, 'close').mockImplementation(function (this: Server, done?: (err?: Error) => void) {
    const addr = this.address();
    if (typeof addr !== 'object' || addr?.address !== '127.0.0.1' || owners.includes(this)) return realClose.call(this, done);
    return realClose.call(this, (err) => {
      const owner = createServer((socket) => socket.destroy());
      owners.push(owner);
      owner.listen(addr.port, '127.0.0.1', () => {
        ports.push(addr.port);
        done?.(err);
      });
    });
  });
  return {
    ports,
    stop: async () => {
      spy.mockRestore();
      await Promise.all(owners.map((o) => new Promise((r) => o.close(r))));
    },
  };
}

let taken: ReturnType<typeof takeReleasedPorts> | undefined;
afterEach(async () => {
  await taken?.stop();
});

describe('ServerProcess.launch while another process takes each released port', () => {
  it('the trap works: a port that is released is taken again', async () => {
    taken = takeReleasedPorts();
    const first = createServer();
    await new Promise<void>((r) => first.listen(0, '127.0.0.1', r));
    const { port } = first.address() as { port: number };
    await new Promise((r) => first.close(r));
    expect(taken.ports).toEqual([port]);
    const second = createServer();
    const code = await new Promise((r) => {
      second.once('error', (e: NodeJS.ErrnoException) => r(e.code));
      second.listen(port, '127.0.0.1', () => r('listening'));
    });
    expect(code).toBe('EADDRINUSE');
  });

  it('the server comes up and answers on its own port', async () => {
    taken = takeReleasedPorts();
    const sp = await ServerProcess.launch();
    try {
      expect(taken.ports).not.toContain(sp.port);
      expect(taken.ports).not.toContain(sp.serverPort);
      expect((await sp.api('GET', '/api/health')).status).toBe(200);
      expect(sp.logs.join('')).toContain(`Castraferrum: http://127.0.0.1:${sp.serverPort} `);
    } finally {
      await sp.stop();
    }
  }, 60_000);
});
