// The port of a test server stays taken for as long as the test needs it, also while no server process runs (issue 556).
// A port that is given back and taken again later belongs to nobody in between, so another process can get it.
//
// The server child binds the port in the normal way (its own host; LOOPS_PORT=0 gives a port that the system picks). Then it
// sends the listening socket to the test process, which keeps that second handle and does not accept on it. From then on:
// - the child runs: only the child accepts connections;
// - the child is gone (killed, shut down, crashed): the test process accepts and resets each connection, so a client fails at
//   once, as it does when no server runs, and nobody else can listen on the port;
// - a new child starts: it gets the same socket and listens on it, and the test process stops accepting again.
//
// Two sides in one file: the class `HeldPort` is for the parent; the same file, loaded into the child with
// `--import <this file>?child` (`childArgs`), wraps `listen` of the HTTP server. The child needs an IPC channel.
import { Server as HttpServer } from 'node:http';
import { createServer } from 'node:net';

const WANTED = 'held-port:wanted';
const TAKE = 'held-port:take';
const LISTENING = 'held-port:listening';

export class HeldPort {
  /** The handle that the child sent: it keeps the port taken, and nothing accepts on it. */
  #silent = null;
  /** Accepts and resets each connection while no child serves. */
  #keeper = null;

  /** The `node` arguments that the child needs before its script. */
  childArgs = ['--import', new URL('?child', import.meta.url).href];

  /** True when the current child listens and only the child accepts. */
  get serving() {
    return this.#silent !== null;
  }

  /** Call this for each child, right after `spawn`. */
  watch(child) {
    const gone = () => child.exitCode !== null || child.signalCode !== null;
    child.on('message', (msg, handle) => {
      if (msg?.type === WANTED) child.send({ type: TAKE }, this.#keeper?._handle);
      if (msg?.type === LISTENING) {
        this.close();
        this.#silent = handle;
        if (gone()) this.#reset();
      }
    });
    child.once('exit', () => this.#reset());
  }

  /** Gives the port back. */
  close() {
    this.#keeper?.close();
    this.#silent?.close();
    this.#keeper = null;
    this.#silent = null;
  }

  #reset() {
    if (this.#silent === null) return;
    this.#keeper = createServer((socket) => socket.resetAndDestroy());
    this.#keeper.listen(this.#silent);
    this.#keeper.unref();
    this.#silent = null;
  }
}

if (new URL(import.meta.url).searchParams.has('child')) {
  const listen = HttpServer.prototype.listen;
  HttpServer.prototype.listen = function (...args) {
    const done = typeof args.at(-1) === 'function' ? args.pop() : undefined;
    const onMessage = (msg, handle) => {
      if (msg?.type !== TAKE) return;
      process.off('message', onMessage);
      this.once('listening', () => process.send({ type: LISTENING }, this._handle));
      // With a handle: an earlier child listened on this socket. Without one: the first start binds it now.
      listen.apply(this, handle ? [handle, done] : [...args, done]);
    };
    process.on('message', onMessage);
    process.send({ type: WANTED });
    return this;
  };
}
