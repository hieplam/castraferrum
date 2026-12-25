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
  /** Every line of stdout: in the HTTP mode there must be none. */
  readonly stdout: string[] = [];

  /** `cwd` is the folder of the "other repository"; `url` is the console. The sign-in variables are empty unless `env` sets them. */
  constructor(opts: { cwd: string; url: string; env?: Record<string, string>; args?: string[] }) {
    this.#child = spawn(process.execPath, ['--no-env-file', SCRIPT, ...(opts.args ?? [])], {
      cwd: opts.cwd,
      env: { ...process.env, CASTRAFERRUM_URL: opts.url, CASTRAFERRUM_REPO: '', LOOPS_USERNAME: '', LOOPS_PASSWORD: '', LOOPS_MCP_PORT: '', ...opts.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.#exited = new Promise((resolve) => this.#child.once('exit', () => resolve()));
    this.#child.stderr!.on('data', (chunk: Buffer) => (this.stderr += chunk.toString()));
    createInterface({ input: this.#child.stdout! }).on('line', (line) => {
      this.stdout.push(line);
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

  /** The first match of `pattern` in stderr, such as the address line of the HTTP mode. */
  async waitForStderr(pattern: RegExp, timeoutMs = 20_000): Promise<RegExpExecArray> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const hit = pattern.exec(this.stderr);
      if (hit) return hit;
      if (Date.now() > deadline) throw new Error(`stderr never matched ${pattern}: ${this.stderr}`);
      await new Promise((r) => setTimeout(r, 25));
    }
  }

  /** Ends the process with SIGTERM (the HTTP mode has no input to close) and gives its exit code. */
  async terminate(): Promise<number | null> {
    this.#child.kill('SIGTERM');
    await this.#exited;
    return this.#child.exitCode;
  }

  /** Closes stdin, as a client does, and gives the exit code of the process. */
  async close(): Promise<number | null> {
    this.#child.stdin!.end();
    await this.#exited;
    return this.#child.exitCode;
  }
}

/** An MCP client over the HTTP transport: `endpoint` is the address with no `repo`, such as `http://127.0.0.1:7075/mcp`. */
export class McpHttpClient {
  readonly #url: string;
  #nextId = 0;

  constructor(endpoint: string, repo: string) {
    this.#url = `${endpoint}?repo=${encodeURIComponent(repo)}`;
  }

  async request(method: string, params?: unknown): Promise<Reply> {
    const res = await fetch(this.#url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++this.#nextId, method, ...(params === undefined ? {} : { params }) }),
    });
    if (res.status !== 200) throw new Error(`${method} -> HTTP ${res.status} ${await res.text()}`);
    return (await res.json()) as Reply;
  }

  async call(name: string, args: Record<string, unknown> = {}): Promise<ToolAnswer> {
    const reply = await this.request('tools/call', { name, arguments: args });
    if (!reply.result) throw new Error(`tools/call ${name} -> protocol error ${JSON.stringify(reply.error)}`);
    const text = reply.result.content[0].text as string;
    const isError = reply.result.isError === true;
    return { isError, text, value: isError ? null : JSON.parse(text) };
  }
}
