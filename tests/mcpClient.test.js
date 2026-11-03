import { test } from 'node:test';
import assert from 'node:assert/strict';
import { McpClient, JsonRpcError } from '../server/lib/mcpClient.js';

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
