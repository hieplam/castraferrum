// The MCP wire protocol of the loop tools (ADR 0008): JSON-RPC 2.0 over the stdio transport, one message for each line.
// Only what a server with tools needs: `initialize`, `ping`, `tools/list` and `tools/call`. The folder imports no MCP library.
import { createInterface } from 'node:readline';

export type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

export type Tool = {
  name: string;
  description: string;
  /** JSON Schema of the arguments (an object). */
  inputSchema: Record<string, unknown>;
  /** True for a tool that changes nothing in the console. */
  readOnly: boolean;
  /** A failure that the agent can act on is a result with `isError`; a throw becomes one too. */
  call(args: unknown): Promise<ToolResult>;
};

/** The protocol versions that this server speaks, newest first. The tools part is the same in each. */
export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const;

export const RPC = { parseError: -32700, invalidRequest: -32600, methodNotFound: -32601, invalidParams: -32602 } as const;

export type McpServerOptions = { name: string; version: string; instructions: string; tools: Tool[] };

type Id = string | number;
type Reply = { jsonrpc: '2.0'; id: Id | null; result: unknown } | { jsonrpc: '2.0'; id: Id | null; error: { code: number; message: string } };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export const textResult = (text: string): ToolResult => ({ content: [{ type: 'text', text }] });
export const errorResult = (text: string): ToolResult => ({ content: [{ type: 'text', text }], isError: true });

export class McpServer {
  readonly #opts: McpServerOptions;

  constructor(opts: McpServerOptions) {
    this.#opts = opts;
  }

  /** One line in, one line out. `null` for a notification, a response of the client, or an empty line: they get no answer. */
  async handleLine(line: string): Promise<string | null> {
    if (line.trim() === '') return null;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return JSON.stringify(failure(null, RPC.parseError, 'Parse error'));
    }
    const reply = await this.handle(message);
    return reply === null ? null : JSON.stringify(reply);
  }

  async handle(message: unknown): Promise<Reply | null> {
    if (!isObject(message) || message.jsonrpc !== '2.0') return failure(null, RPC.invalidRequest, 'Invalid Request');
    const { id, method, params } = message;
    if (typeof method !== 'string') {
      // A response to a request of the server. This server sends none.
      return 'result' in message || 'error' in message ? null : failure(null, RPC.invalidRequest, 'Invalid Request');
    }
    if (id === undefined) return null; // a notification, such as notifications/initialized
    if (typeof id !== 'string' && typeof id !== 'number') return failure(null, RPC.invalidRequest, 'Invalid Request');
    switch (method) {
      case 'initialize':
        return success(id, this.#initialize(params));
      case 'ping':
        return success(id, {});
      case 'tools/list':
        return success(id, { tools: this.#opts.tools.map(listed) });
      case 'tools/call':
        return this.#call(id, params);
      default:
        return failure(id, RPC.methodNotFound, `Method not found: ${method}`);
    }
  }

  #initialize(params: unknown) {
    const asked = isObject(params) ? params.protocolVersion : undefined;
    const known = (PROTOCOL_VERSIONS as readonly unknown[]).includes(asked);
    return {
      protocolVersion: known ? asked : PROTOCOL_VERSIONS[0],
      capabilities: { tools: {} },
      serverInfo: { name: this.#opts.name, version: this.#opts.version },
      instructions: this.#opts.instructions,
    };
  }

  async #call(id: Id, params: unknown): Promise<Reply> {
    if (!isObject(params) || typeof params.name !== 'string') return failure(id, RPC.invalidParams, 'tools/call needs a tool name');
    const name = params.name;
    const tool = this.#opts.tools.find((t) => t.name === name);
    if (!tool) return failure(id, RPC.invalidParams, `Unknown tool: ${name}`);
    try {
      return success(id, await tool.call(params.arguments ?? {}));
    } catch (err) {
      return success(id, errorResult(err instanceof Error ? err.message : String(err)));
    }
  }
}

function listed(tool: Tool) {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    annotations: { readOnlyHint: tool.readOnly },
  };
}

const success = (id: Id, result: unknown): Reply => ({ jsonrpc: '2.0', id, result });
const failure = (id: Id | null, code: number, message: string): Reply => ({ jsonrpc: '2.0', id, error: { code, message } });

/**
 * Serves the lines of `input` until it ends, then waits for the calls that still run. The calls run side by side, so a slow tool does
 * not hold a `ping`. Nothing but protocol lines goes to `output`.
 */
export async function serveLines(server: McpServer, input: NodeJS.ReadableStream, output: NodeJS.WritableStream): Promise<void> {
  const pending = new Set<Promise<void>>();
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    const work = server.handleLine(line).then((reply) => {
      if (reply !== null) output.write(`${reply}\n`);
    });
    pending.add(work);
    void work.finally(() => pending.delete(work));
  }
  await Promise.all(pending);
}
