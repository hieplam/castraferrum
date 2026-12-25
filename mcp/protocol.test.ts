// The wire protocol of the MCP server: what each kind of line gets back, with tools that live in the test.
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { errorResult, McpServer, PROTOCOL_VERSIONS, RPC, serveLines, textResult, type Tool } from './protocol';

const echo: Tool = {
  name: 'echo',
  description: 'Gives the arguments back',
  inputSchema: { type: 'object' },
  readOnly: true,
  call: async (args) => textResult(JSON.stringify(args)),
};
const refuse: Tool = { ...echo, name: 'refuse', readOnly: false, call: async () => errorResult('NOPE: refused') };
const crash: Tool = {
  ...echo,
  name: 'crash',
  call: async () => {
    throw new Error('boom');
  },
};

const server = () => new McpServer({ name: 'castraferrum', version: '1.2.3', instructions: 'how to use it', tools: [echo, refuse, crash] });
const send = async (message: unknown) => {
  const line = await server().handleLine(typeof message === 'string' ? message : JSON.stringify(message));
  return line === null ? null : (JSON.parse(line) as { id: unknown; result?: any; error?: { code: number; message: string } }); // eslint-disable-line @typescript-eslint/no-explicit-any
};
const request = (method: string, params?: unknown, id: string | number = 1) => ({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });

describe('McpServer', () => {
  it('initialize answers the version that the client asked for, the tools capability, the server name and the instructions', async () => {
    for (const version of PROTOCOL_VERSIONS) {
      const res = await send(request('initialize', { protocolVersion: version, capabilities: {}, clientInfo: { name: 'test', version: '0' } }));
      expect(res).toEqual({
        jsonrpc: '2.0',
        id: 1,
        result: { protocolVersion: version, capabilities: { tools: {} }, serverInfo: { name: 'castraferrum', version: '1.2.3' }, instructions: 'how to use it' },
      });
    }
  });

  it('initialize with a version that the server does not know answers its newest one', async () => {
    const res = await send(request('initialize', { protocolVersion: '1999-01-01' }));
    expect(res?.result.protocolVersion).toBe(PROTOCOL_VERSIONS[0]);
  });

  it('tools/list gives each tool with its schema and the read-only hint', async () => {
    const res = await send(request('tools/list'));
    expect(res?.result.tools).toEqual([
      { name: 'echo', description: 'Gives the arguments back', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
      { name: 'refuse', description: 'Gives the arguments back', inputSchema: { type: 'object' }, annotations: { readOnlyHint: false } },
      { name: 'crash', description: 'Gives the arguments back', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
    ]);
  });

  it('tools/call hands the arguments to the tool and keeps the id of the request, a string too', async () => {
    const res = await send(request('tools/call', { name: 'echo', arguments: { a: 1 } }, 'call-7'));
    expect(res).toEqual({ jsonrpc: '2.0', id: 'call-7', result: { content: [{ type: 'text', text: '{"a":1}' }] } });
    expect((await send(request('tools/call', { name: 'echo' })))?.result.content[0].text).toBe('{}');
  });

  it('a tool that refuses, or that throws, is a result with isError and never a protocol error', async () => {
    expect((await send(request('tools/call', { name: 'refuse' })))?.result).toEqual({ content: [{ type: 'text', text: 'NOPE: refused' }], isError: true });
    expect((await send(request('tools/call', { name: 'crash' })))?.result).toEqual({ content: [{ type: 'text', text: 'boom' }], isError: true });
  });

  it('an unknown tool, a call with no name and an unknown method are protocol errors', async () => {
    expect((await send(request('tools/call', { name: 'gate_ratify' })))?.error).toEqual({ code: RPC.invalidParams, message: 'Unknown tool: gate_ratify' });
    expect((await send(request('tools/call', {})))?.error?.code).toBe(RPC.invalidParams);
    expect((await send(request('resources/list')))?.error).toEqual({ code: RPC.methodNotFound, message: 'Method not found: resources/list' });
  });

  it('ping answers an empty result', async () => {
    expect(await send(request('ping', undefined, 9))).toEqual({ jsonrpc: '2.0', id: 9, result: {} });
  });

  it('a notification, a response of the client and an empty line get no answer', async () => {
    expect(await send({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
    expect(await send({ jsonrpc: '2.0', method: 'tools/call', params: { name: 'crash' } })).toBeNull();
    expect(await send({ jsonrpc: '2.0', id: 4, result: {} })).toBeNull();
    expect(await send('   ')).toBeNull();
  });

  it('a line that is not JSON is a parse error, and a message that is not JSON-RPC 2.0 is an invalid request, both with a null id', async () => {
    expect(await send('{not json')).toEqual({ jsonrpc: '2.0', id: null, error: { code: RPC.parseError, message: 'Parse error' } });
    for (const bad of [[request('ping')], { id: 1, method: 'ping' }, { jsonrpc: '2.0', id: 1 }, { jsonrpc: '2.0', id: {}, method: 'ping' }, 5]) {
      expect(await send(bad)).toEqual({ jsonrpc: '2.0', id: null, error: { code: RPC.invalidRequest, message: 'Invalid Request' } });
    }
  });
});

describe('serveLines', () => {
  it('answers each request on its own line, lets a ping pass a slow tool, and ends when the input ends and the last call is done', async () => {
    let release!: () => void;
    const slow: Tool = { ...echo, name: 'slow', call: () => new Promise((resolve) => (release = () => resolve(textResult('late')))) };
    const input = new PassThrough();
    const output = new PassThrough();
    const lines: { id: number }[] = [];
    let rest = '';
    output.on('data', (chunk: Buffer) => {
      rest += chunk.toString();
      const parts = rest.split('\n');
      rest = parts.pop()!;
      lines.push(...parts.map((p) => JSON.parse(p) as { id: number }));
    });
    const done = serveLines(new McpServer({ name: 'n', version: '0', instructions: '', tools: [slow] }), input, output);
    input.write(`${JSON.stringify(request('tools/call', { name: 'slow' }, 1))}\n`);
    input.write(`${JSON.stringify(request('ping', undefined, 2))}\r\n`);
    await expect.poll(() => lines.map((l) => l.id)).toEqual([2]);
    input.end();
    let ended = false;
    void done.then(() => (ended = true));
    await new Promise((r) => setTimeout(r, 30));
    expect(ended).toBe(false);
    release();
    await done;
    expect(lines.map((l) => l.id)).toEqual([2, 1]);
  });
});
