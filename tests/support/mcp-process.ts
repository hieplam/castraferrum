// A real MCP server process (scripts/mcp.mjs) for the API tests: the test plays the MCP client over stdin and stdout.
import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../../scripts/mcp.mjs', import.meta.url));

export type ToolAnswer = { isError: boolean; text: string; /** The text as JSON, or `null` for an error text. */ value: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
type Reply = { id: number; result?: any; error?: { code: number; message: string } }; // eslint-disable-line @typescript-eslint/no-explicit-any

export class McpProcess {
  readonly #child: ChildProcess;
  readonly #waiting = new Map<number, (reply: Reply) => void>();
  readonly #exited: Promise<void>;
  #nextId = 0;
  stderr = '';

  /** `cwd` is the folder of the "other repository"; `url` is the console. The sign-in variables are empty unless `env` sets them. */
  constructor(opts: { cwd: string; url: string; env?: Record<string, string> }) {
    this.#child = spawn(process.execPath, [SCRIPT], {
      cwd: opts.cwd,
      env: { ...process.env, CASTRAFERRUM_URL: opts.url, CASTRAFERRUM_REPO: '', LOOPS_USERNAME: '', LOOPS_PASSWORD: '', ...opts.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.#exited = new Promise((resolve) => this.#child.once('exit', () => resolve()));
    this.#child.stderr!.on('data', (chunk: Buffer) => (this.stderr += chunk.toString()));
    createInterface({ input: this.#child.stdout! }).on('line', (line) => {
      const reply = JSON.parse(line) as Reply;
      this.#waiting.get(reply.id)?.(reply);
      this.#waiting.delete(reply.id);
    });
  }

  request(method: string, params?: unknown): Promise<Reply> {
    const id = ++this.#nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no answer to ${method} in 20 s; stderr: ${this.stderr}`)), 20_000);
      this.#waiting.set(id, (reply) => {
        clearTimeout(timer);
        resolve(reply);
      });
      this.#child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) })}\n`);
    });
  }

  /** The handshake of a client: `initialize`, then the `initialized` notification. */
  async initialize(): Promise<Reply> {
    const reply = await this.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'vitest', version: '0' } });
    this.#child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    return reply;
  }

  async call(name: string, args: Record<string, unknown> = {}): Promise<ToolAnswer> {
    const reply = await this.request('tools/call', { name, arguments: args });
    if (!reply.result) throw new Error(`tools/call ${name} -> protocol error ${JSON.stringify(reply.error)}`);
    const text = reply.result.content[0].text as string;
    const isError = reply.result.isError === true;
    return { isError, text, value: isError ? null : JSON.parse(text) };
  }

  /** Closes stdin, as a client does, and gives the exit code of the process. */
  async close(): Promise<number | null> {
    this.#child.stdin!.end();
    await this.#exited;
    return this.#child.exitCode;
  }
}
