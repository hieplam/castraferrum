import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net';

/**
 * A TCP proxy in front of Postgres to fake "Postgres dies midway" without stopping the shared container:
 * `cut()` cuts every open connection abruptly (RST - the client gets ECONNRESET as when Postgres is stopped) and resets each new
 * one; `restore()` lets connections through again. The proxy listens all the time, so no other process can take its port in
 * between (issue 556). `stop()` ends the proxy. `start(0, '0.0.0.0')` listens on every interface: the acceptance journey
 * (tests/e2e/acceptance.journey.spec.ts) reaches the test server through the machine's LAN address that way.
 * `pointTo()` gives it another target port: a test server gets a new port at each start, and its clients keep the port of the proxy.
 */
export class TcpProxy {
  #target: { host: string; port: number };
  readonly #sockets = new Set<Socket>();
  #server: Server | undefined;
  #cut = false;

  constructor(target: { host: string; port: number }) {
    this.#target = target;
  }

  async start(port = 0, host = '127.0.0.1'): Promise<number> {
    const server = createServer((client) => {
      if (this.#cut) {
        client.resetAndDestroy();
        return;
      }
      const upstream = connect(this.#target.port, this.#target.host);
      const kill = () => {
        client.destroy();
        upstream.destroy();
      };
      for (const s of [client, upstream]) {
        this.#sockets.add(s);
        s.on('error', kill);
        s.on('close', () => {
          this.#sockets.delete(s);
          kill();
        });
      }
      client.pipe(upstream).pipe(client);
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, resolve);
    });
    this.#server = server;
    return (server.address() as AddressInfo).port;
  }

  /** The port that new connections go to from now on. */
  pointTo(port: number): void {
    this.#target = { ...this.#target, port };
  }

  cut(): void {
    this.#cut = true;
    this.#resetAll();
  }

  restore(): void {
    this.#cut = false;
  }

  #resetAll(): void {
    for (const s of this.#sockets) s.resetAndDestroy();
    this.#sockets.clear();
  }

  async stop(): Promise<void> {
    this.#resetAll();
    const server = this.#server;
    this.#server = undefined;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
