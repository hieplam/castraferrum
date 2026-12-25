// The HTTP transport of the MCP server (ADR 0008, decision 6): the "Streamable HTTP" transport of MCP, in its plainest form.
// A client posts one JSON-RPC message to `/mcp?repo=<absolute path>` and gets one JSON answer. The server sends no message of its own,
// so there is no stream (GET answers 405) and no session.
//
// The listener is for this machine only: it binds 127.0.0.1, and it refuses a request whose Host or Origin is not a loopback name,
// so a web page in a browser cannot reach it through a name that points at 127.0.0.1 (DNS rebinding).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { isAbsolute } from 'node:path';
import { PROTOCOL_VERSIONS, RPC, type McpServer } from './protocol';

export const MCP_PATH = '/mcp';
export const MAX_BODY_BYTES = 1024 * 1024;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

export type McpHttpOptions = {
  /** 0 lets the system pick the port. */
  port: number;
  /** The server for the repository that a request names (`repo` is the absolute path as the client wrote it). */
  serverFor(repo: string): Promise<McpServer>;
};
export type McpHttp = { port: number; /** The address with no `repo`. */ url: string; close(): Promise<void> };

type Answer = { status: number; body?: string; headers?: Record<string, string> };

const refusal = (status: number, code: number, message: string, headers?: Record<string, string>): Answer => ({
  status,
  body: JSON.stringify({ jsonrpc: '2.0', id: null, error: { code, message } }),
  ...(headers ? { headers } : {}),
});

function isLoopbackName(value: string | undefined, base?: string): boolean {
  if (value === undefined) return false;
  try {
    return LOOPBACK.has(new URL(base ? base + value : value).hostname);
  } catch {
    return false;
  }
}

/** The body as text, or `null` when it is over the limit. */
async function readBody(req: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function answer(req: IncomingMessage, opts: McpHttpOptions): Promise<Answer> {
  if (!isLoopbackName(req.headers.host, 'http://')) return refusal(403, RPC.invalidRequest, 'This MCP server answers only on a loopback address of this machine');
  const origin = req.headers.origin;
  if (origin !== undefined && !isLoopbackName(origin)) return refusal(403, RPC.invalidRequest, 'This MCP server takes no request from a web page of another origin');
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (url.pathname !== MCP_PATH) return refusal(404, RPC.invalidRequest, `No such path. The MCP endpoint is ${MCP_PATH}?repo=<absolute path of the repository>`);
  // No stream and no session: the transport lets a server answer 405 to GET and DELETE.
  if (req.method !== 'POST') return refusal(405, RPC.invalidRequest, 'This MCP endpoint takes POST only', { allow: 'POST' });
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return refusal(415, RPC.invalidRequest, 'The body must be application/json');
  const version = req.headers['mcp-protocol-version'];
  if (version !== undefined && !(PROTOCOL_VERSIONS as readonly unknown[]).includes(version)) {
    return refusal(400, RPC.invalidRequest, `Unsupported MCP-Protocol-Version. This server speaks ${PROTOCOL_VERSIONS.join(', ')}`);
  }
  const repo = url.searchParams.get('repo') ?? '';
  if (!isAbsolute(repo)) {
    return refusal(400, RPC.invalidParams, `The address needs the repository: ${MCP_PATH}?repo=<absolute path of the repository>. Over HTTP the server cannot see the working folder of the session.`);
  }
  const body = await readBody(req);
  if (body === null) return refusal(413, RPC.invalidRequest, `The body is over ${MAX_BODY_BYTES} bytes`);
  const server = await opts.serverFor(repo);
  const reply = await server.handleLine(body);
  // A notification, or a response of the client: accepted, with no body.
  if (reply === null) return { status: 202 };
  // A message that is not JSON-RPC at all (a parse error, an invalid request) carries a null id.
  const malformed = (JSON.parse(reply) as { id: unknown; error?: unknown }).id === null;
  return { status: malformed ? 400 : 200, body: reply };
}

/** Starts the listener on 127.0.0.1. */
export async function startMcpHttp(opts: McpHttpOptions): Promise<McpHttp> {
  const server: Server = createServer((req, res: ServerResponse) => {
    answer(req, opts)
      .catch((err: unknown) => refusal(500, -32603, err instanceof Error ? err.message : String(err)))
      .then((a) => {
        res.writeHead(a.status, { ...(a.body === undefined ? {} : { 'content-type': 'application/json' }), ...a.headers });
        res.end(a.body);
      });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const { port } = server.address() as AddressInfo;
  return {
    port,
    url: `http://127.0.0.1:${port}${MCP_PATH}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
