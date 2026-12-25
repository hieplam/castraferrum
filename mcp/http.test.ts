// The HTTP transport on a real listener, with a server whose tool lives in the test.
import { request as httpRequest } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_BODY_BYTES, startMcpHttp, type McpHttp } from './http';
import { McpServer, textResult } from './protocol';

const asked: string[] = [];
let http: McpHttp;
beforeAll(async () => {
  http = await startMcpHttp({
    port: 0,
    serverFor: async (repo) => {
      asked.push(repo);
      if (repo === '/broken') throw new Error('no such folder');
      return new McpServer({ name: 'castraferrum', version: '0', instructions: repo, tools: [{ name: 'where', description: 'd', inputSchema: { type: 'object' }, readOnly: true, call: async () => textResult(repo) }] });
    },
  });
});
afterAll(() => http.close());

type Res = { status: number; headers: Record<string, string | string[] | undefined>; body: string; json: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
/** A raw request, so that a test can write the Host header itself. */
function send(opts: { method?: string; path?: string; headers?: Record<string, string>; body?: string }): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port: http.port, method: opts.method ?? 'POST', path: opts.path ?? '/mcp?repo=/work/eden', headers: { 'content-type': 'application/json', ...opts.headers } },
      (res) => {
        let body = '';
        res.on('data', (c: Buffer) => (body += c.toString()));
        res.on('end', () => {
          let json: unknown = null;
          try {
            json = JSON.parse(body);
          } catch {
            // an empty body
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body, json });
        });
      },
    );
    req.on('error', reject);
    req.end(opts.body);
  });
}
/** `id: null` writes a notification. */
const rpc = (method: string, params?: unknown, id: number | null = 1) => JSON.stringify({ jsonrpc: '2.0', ...(id === null ? {} : { id }), method, ...(params === undefined ? {} : { params }) });

describe('the MCP HTTP transport', () => {
  it('listens on 127.0.0.1 and names its address', () => {
    expect(http.url).toBe(`http://127.0.0.1:${http.port}/mcp`);
    expect(http.port).toBeGreaterThan(0);
  });

  it('a request gets one JSON answer with status 200, from the server of the repository in the address', async () => {
    const init = await send({ body: rpc('initialize', { protocolVersion: '2025-06-18' }) });
    expect(init.status).toBe(200);
    expect(init.headers['content-type']).toBe('application/json');
    expect(init.headers['mcp-session-id']).toBeUndefined();
    expect(init.json.result).toMatchObject({ protocolVersion: '2025-06-18', instructions: '/work/eden' });
    const call = await send({ path: '/mcp?repo=%2Fwork%2Fbooks%20visualize', body: rpc('tools/call', { name: 'where' }, 7), headers: { 'mcp-protocol-version': '2025-06-18' } });
    expect(call.json).toEqual({ jsonrpc: '2.0', id: 7, result: { content: [{ type: 'text', text: '/work/books visualize' }] } });
    expect(asked).toContain('/work/books visualize');
  });

  it('a notification is accepted with 202 and no body', async () => {
    const res = await send({ body: rpc('notifications/initialized', undefined, null) });
    expect(res.status).toBe(202);
    expect(res.body).toBe('');
  });

  it('GET and DELETE answer 405 with Allow: POST, because there is no stream and no session', async () => {
    for (const method of ['GET', 'DELETE']) {
      const res = await send({ method });
      expect(res.status).toBe(405);
      expect(res.headers.allow).toBe('POST');
    }
  });

  it('an address with no repository, or with a relative one, answers 400 and says what to add', async () => {
    for (const path of ['/mcp', '/mcp?repo=', '/mcp?repo=eden', '/mcp?repo=..%2Feden']) {
      const res = await send({ path, body: rpc('ping') });
      expect(res.status, path).toBe(400);
      expect(res.json.error.message).toContain('/mcp?repo=<absolute path of the repository>');
    }
  });

  it('a Host that is not a loopback name answers 403: a web page cannot reach the listener through a name that points at 127.0.0.1', async () => {
    for (const host of ['evil.example.com', `evil.example.com:${http.port}`, '192.168.1.50:7075']) {
      const res = await send({ body: rpc('tools/call', { name: 'where' }), headers: { host } });
      expect(res.status, host).toBe(403);
      expect(res.json.result).toBeUndefined();
    }
    for (const host of [`127.0.0.1:${http.port}`, `localhost:${http.port}`, `[::1]:${http.port}`]) {
      expect((await send({ body: rpc('ping'), headers: { host } })).status, host).toBe(200);
    }
  });

  it('an Origin that is not a loopback origin answers 403, and a loopback one passes', async () => {
    for (const origin of ['https://evil.example.com', 'null', 'http://127.0.0.1.evil.example.com']) {
      expect((await send({ body: rpc('ping'), headers: { origin } })).status, origin).toBe(403);
    }
    expect((await send({ body: rpc('ping'), headers: { origin: 'http://localhost:5180' } })).status).toBe(200);
  });

  it('another path answers 404, another content type 415, an unknown protocol version 400', async () => {
    expect((await send({ path: '/api/loops', body: rpc('ping') })).status).toBe(404);
    expect((await send({ path: '/?repo=/work/eden', body: rpc('ping') })).status).toBe(404);
    expect((await send({ body: rpc('ping'), headers: { 'content-type': 'text/plain' } })).status).toBe(415);
    expect((await send({ body: rpc('ping'), headers: { 'mcp-protocol-version': '1999-01-01' } })).status).toBe(400);
  });

  it('a body that is not JSON-RPC answers 400 with the protocol error, and an unknown method stays a 200 with its error', async () => {
    const bad = await send({ body: '{not json' });
    expect(bad.status).toBe(400);
    expect(bad.json.error.code).toBe(-32700);
    const unknown = await send({ body: rpc('resources/list') });
    expect(unknown.status).toBe(200);
    expect(unknown.json).toMatchObject({ id: 1, error: { code: -32601 } });
  });

  it('a body over the limit answers 413', async () => {
    const res = await send({ body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(MAX_BODY_BYTES) } }) });
    expect(res.status).toBe(413);
  });

  it('a repository that cannot be opened answers 500 with the reason, and the listener goes on', async () => {
    const res = await send({ path: '/mcp?repo=/broken', body: rpc('ping') });
    expect(res.status).toBe(500);
    expect(res.json.error.message).toBe('no such folder');
    expect((await send({ body: rpc('ping') })).status).toBe(200);
  });
});
