import { test } from 'node:test';
import assert from 'node:assert/strict';
import { McpClient, JsonRpcError } from '../server/lib/mcpClient.js';
import { StreamableHttpMcpTransport } from '../server/lib/httpMcpClient.js';

// A scripted mock transport that answers requests deterministically.
class MockTransport {
  constructor(handler) {
    this.handler = handler;
    this.onMessage = null;
    this.onError = null;
    this.onExit = null;
    this.sent = [];
    this.started = false;
    this.closed = false;
  }
  start() {
    this.started = true;
  }
  send(payload) {
    this.sent.push(payload);
    const answer = this.handler(payload);
    if (answer == null) return; // handler chose not to reply
    const reply = { jsonrpc: '2.0', id: payload.id };
    if (answer.error) reply.error = answer.error;
    else reply.result = answer.result;
    // Deliver asynchronously to mimic real stdio.
    setImmediate(() => this.onMessage && this.onMessage(reply));
  }
  close() {
    this.closed = true;
  }
}

function makeServerHandler() {
  return req => {
    if (req.method === 'initialize') {
      return {
        result: { protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'mock', version: '1.0.0' } },
      };
    }
    if (req.method === 'tools/list') {
      return {
        result: {
          tools: [
            {
              name: 'mock_say',
              description: 'Say something',
              inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
            },
          ],
        },
      };
    }
    if (req.method === 'tools/call') {
      if (req.params.name === 'boom') {
        return { error: { code: -32602, message: 'Invalid params' } };
      }
      return { result: { content: [{ type: 'text', text: 'ok' }] } };
    }
    if (req.method === 'notifications/initialized') {
      return { result: {} };
    }
    return { result: {} };
  };
}

test('McpClient.connect performs initialize handshake', async () => {
  const transport = new MockTransport(makeServerHandler());
  const client = new McpClient({ id: 'mock', command: 'mock', transport });
  await client.connect();
  assert.equal(client.connected, true);
  assert.ok(transport.sent.some(s => s.method === 'initialize'));
  assert.ok(transport.sent.some(s => s.method === 'notifications/initialized'));
  await client.close();
});

test('McpClient.listTools returns server-declared tools', async () => {
  const transport = new MockTransport(makeServerHandler());
  const client = new McpClient({ id: 'mock', command: 'mock', transport });
  await client.connect();
  const tools = await client.listTools();
  assert.equal(tools.length, 1);
  assert.equal(tools[0].name, 'mock_say');
  await client.close();
});

test('McpClient.callTool passes name and arguments', async () => {
  const transport = new MockTransport(makeServerHandler());
  const client = new McpClient({ id: 'mock', command: 'mock', transport });
  await client.connect();
  const content = await client.callTool('mock_say', { text: 'hi' });
  assert.equal(content[0].text, 'ok');
  await client.close();
});

test('McpClient.callTool rejects with JsonRpcError on server error', async () => {
  const transport = new MockTransport(makeServerHandler());
  const client = new McpClient({ id: 'mock', command: 'mock', transport });
  await client.connect();
  await assert.rejects(
    () => client.callTool('boom'),
    err => {
      assert.equal(err instanceof JsonRpcError, true);
      assert.equal(err.code, -32602);
      return true;
    },
  );
  await client.close();
});

test('McpClient.close rejects pending requests', async () => {
  // Answer initialize (so connect succeeds) but leave tools/list unanswered.
  const transport = new MockTransport(req => {
    if (req.method === 'initialize' || req.method === 'notifications/initialized') {
      return { result: {} };
    }
    return null; // no reply for tools/list or anything else
  });
  const client = new McpClient({ id: 'mock', command: 'mock', transport });
  await client.connect();
  const pending = client.request('tools/list');
  await new Promise(r => setTimeout(r, 10)); // let it stay pending
  await client.close();
  await assert.rejects(pending, /closed/);
});

// ---------------------------------------------------------------------------
// Streamable HTTP transport
// ---------------------------------------------------------------------------

// A scripted fake `fetch` that mimics an MCP Streamable HTTP server: returns
// a session-id header on initialize, JSON-RPC results for id-bearing requests,
// and 202 for notifications (no id).
function makeFakeFetch({ sessionId = 'sess-42' } = {}) {
  const calls = [];
  const fn = async (_url, opts) => {
    const payload = JSON.parse(opts.body);
    const isRequest = payload.id !== undefined;
    calls.push({ method: payload.method, id: payload.id, headers: opts.headers, body: payload });
    const headers = new Map([['content-type', 'application/json']]);
    if (payload.method === 'initialize') headers.set('mcp-session-id', sessionId);

    let result;
    if (payload.method === 'initialize') {
      result = { protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'remote', version: '1.0.0' } };
    } else if (payload.method === 'tools/list') {
      result = { tools: [{ name: 'remote_tool', description: 'x', inputSchema: { type: 'object' } }] };
    } else if (payload.method === 'tools/call') {
      result = { content: [{ type: 'text', text: 'hello' }] };
    } else {
      result = {};
    }

    const status = isRequest ? 200 : 202;
    const body = isRequest ? JSON.stringify({ jsonrpc: '2.0', id: payload.id, result }) : '';
    return {
      ok: status < 300,
      status,
      statusText: 'OK',
      headers: { get: k => headers.get(String(k).toLowerCase()) },
      text: async () => body,
    };
  };
  return { fn, calls };
}

test('StreamableHttpMcpTransport: authenticate, handshake, and preserve session id', async () => {
  const { fn, calls } = makeFakeFetch();
  const transport = new StreamableHttpMcpTransport({
    url: 'https://example.test/mcp',
    auth: { kind: 'bearer', token: 'tok' },
    fetchFn: fn,
  });
  const client = new McpClient({
    id: 'remote',
    url: 'https://example.test/mcp',
    auth: { kind: 'bearer', token: 'tok' },
    transport,
  });

  await client.connect();
  assert.equal(client.connected, true);

  const tools = await client.listTools();
  assert.equal(tools.length, 1);
  assert.equal(tools[0].name, 'remote_tool');

  const content = await client.callTool('remote_tool', {});
  assert.equal(content[0].text, 'hello');

  const call = calls.find(c => c.method === 'tools/call');
  assert.equal(call.headers.Authorization, 'Bearer tok');
  assert.equal(call.headers['Mcp-Session-Id'], 'sess-42');

  await client.close();
});

test('StreamableHttpMcpTransport: sends notifications without an id', async () => {
  const { fn, calls } = makeFakeFetch();
  const transport = new StreamableHttpMcpTransport({
    url: 'https://example.test/mcp',
    auth: { kind: 'bearer', token: 'tok' },
    fetchFn: fn,
  });
  const client = new McpClient({
    id: 'remote',
    url: 'https://example.test/mcp',
    auth: { kind: 'bearer', token: 'tok' },
    transport,
  });
  await client.connect();
  const notif = calls.find(c => c.method === 'notifications/initialized');
  assert.ok(notif, 'notification should be sent');
  assert.equal(notif.id, undefined);
  await client.close();
});

test('StreamableHttpMcpTransport: surfaces HTTP errors via onError', async () => {
  let rejectOnce = true;
  const fn = async () => {
    if (rejectOnce) {
      rejectOnce = false;
      return { ok: false, status: 401, statusText: 'Unauthorized', headers: { get: () => null }, text: async () => '' };
    }
    // Second attempt (tools/list) succeeds; initialize already failed => won't be reached.
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => '{}' };
  };
  const transport = new StreamableHttpMcpTransport({
    url: 'https://example.test/mcp',
    auth: { kind: 'bearer', token: 'bad' },
    fetchFn: fn,
  });
  const client = new McpClient({
    id: 'remote',
    url: 'https://example.test/mcp',
    auth: { kind: 'bearer', token: 'bad' },
    transport,
  });
  await assert.rejects(() => client.connect(), /401/);
});
