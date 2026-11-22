import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'os';
import path from 'path';
import fs from 'fs';
import { McpClient } from '../server/lib/mcpClient.js';
import {
  SseLegacyMcpTransport,
  McpAuthRequiredError,
  StreamableHttpMcpTransport,
} from '../server/lib/httpMcpClient.js';
import * as oauth from '../server/lib/mcpOAuth.js';
import { McpReconnectPolicy } from '../server/lib/mcpReconnectPolicy.js';
import { sanitizeComponent, toolName } from '../server/lib/mcpNames.js';

// ---------------------------------------------------------------------------
// Handshake timeout (Task A/1)
// ---------------------------------------------------------------------------

class SilentTransport {
  constructor() {
    this.onMessage = null;
    this.onError = null;
    this.sent = [];
    this.started = false;
    this.closed = false;
  }
  start() {
    this.started = true;
  }
  send(payload) {
    this.sent.push(payload);
    // Never reply — simulates a silent/stuck MCP server.
  }
  close() {
    this.closed = true;
  }
  processAlive() {
    return !this.closed;
  }
}

test('McpClient handshake times out for a silent server', async () => {
  const client = new McpClient({
    id: 'silent',
    command: 'mock',
    transport: new SilentTransport(),
    handshakeTimeoutMs: 100,
  });
  await assert.rejects(() => client.connect(), /timed out/i);
});

// ---------------------------------------------------------------------------
// SSE legacy transport (Task A/4)
// ---------------------------------------------------------------------------

function makeSseTransport() {
  // A shared queue the GET stream reads from; the POST handler enqueues
  // responses that the client's requests are waiting for (mirrors real
  // MCP HTTP+SSE, where responses arrive on the SSE stream).
  const streamQueue = [];
  const waiters = [];
  const enqueue = chunk => {
    if (waiters.length) waiters.shift()({ done: false, value: chunk });
    else streamQueue.push(chunk);
  };
  const nextChunk = () => {
    if (streamQueue.length) return Promise.resolve({ done: false, value: streamQueue.shift() });
    return new Promise(resolve => waiters.push(resolve));
  };

  const encoder = new TextEncoder();
  const transport = new SseLegacyMcpTransport({
    url: 'https://example.test/sse',
    auth: { kind: 'bearer', token: 'tok' },
    fetchFn: async (url, opts) => {
      if (opts.method === 'GET') {
        // Announce the message endpoint first, then keep the stream open for
        // responses delivered via `enqueue`.
        enqueue(encoder.encode('event: endpoint\ndata: /message\n\n'));
        const body = {
          getReader() {
            return { read: nextChunk };
          },
        };
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'text/event-stream' },
          body,
        };
      }
      // POST to the message endpoint → enqueue the response on the SSE stream.
      const payload = JSON.parse(opts.body);
      if (payload.method === 'initialize') {
        enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ jsonrpc: '2.0', id: payload.id, result: { protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'sse', version: '1.0' } } })}\n\n`,
          ),
        );
      } else if (payload.method === 'tools/list') {
        enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ jsonrpc: '2.0', id: payload.id, result: { tools: [{ name: 'sse_tool', description: 'x', inputSchema: { type: 'object' } }] } })}\n\n`,
          ),
        );
      }
      return {
        ok: true,
        status: 202,
        headers: { get: () => 'application/json' },
        body: {
          getReader() {
            return { read: () => new Promise(r => setTimeout(() => r({ done: true }), 1)) };
          },
        },
        text: async () => '',
      };
    },
  });
  return { transport, streamQueue, enqueue };
}

test('SseLegacyMcpTransport performs handshake after endpoint announcement', async () => {
  const { transport } = makeSseTransport();
  const client = new McpClient({
    id: 'sse',
    url: 'https://example.test/sse',
    transport,
    handshakeTimeoutMs: 2000,
  });
  await client.connect();
  assert.equal(client.connected, true);
  const tools = await client.listTools();
  assert.equal(tools.length, 1);
  assert.equal(tools[0].name, 'sse_tool');
  await client.close();
});

test('SseLegacyMcpTransport surfaces 401 as McpAuthRequiredError', async () => {
  const transport = new SseLegacyMcpTransport({
    url: 'https://example.test/sse',
    auth: { kind: 'bearer', token: 'bad' },
    fetchFn: async () => ({
      ok: false,
      status: 401,
      headers: {
        get: k =>
          String(k).toLowerCase() === 'www-authenticate'
            ? 'Bearer resource_metadata="https://as/.well-known/oauth-protected-resource"'
            : null,
      },
      body: {
        getReader() {
          return { read: () => Promise.resolve({ done: true }) };
        },
      },
    }),
  });
  await assert.rejects(
    () => transport.start(),
    err =>
      err instanceof McpAuthRequiredError &&
      err.resourceMetadataUrl === 'https://as/.well-known/oauth-protected-resource',
  );
});

// Streamable HTTP 401 should also surface as McpAuthRequiredError.
test('StreamableHttpMcpTransport surfaces 401 as McpAuthRequiredError', async () => {
  const transport = new StreamableHttpMcpTransport({
    url: 'https://example.test/mcp',
    auth: { kind: 'bearer', token: 'bad' },
    fetchFn: async () => ({
      ok: false,
      status: 401,
      headers: { get: () => null },
      text: async () => '',
    }),
  });
  let err = null;
  transport.onError = e => (err = e);
  transport.send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
  await new Promise(r => setTimeout(r, 20));
  assert.ok(err instanceof McpAuthRequiredError, 'expected McpAuthRequiredError');
});

// ---------------------------------------------------------------------------
// OAuth (Task C)
// ---------------------------------------------------------------------------

function fakeOAuthFetch() {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url, opts });
    const u = String(url);
    if (u.includes('.well-known/oauth-protected-resource')) {
      return jsonRes({ authorization_servers: ['https://as.example'], resource: 'https://mcp.example' });
    }
    if (u.includes('.well-known/oauth-authorization-server')) {
      return jsonRes({
        authorization_endpoint: 'https://as.example/authorize',
        token_endpoint: 'https://as.example/token',
        registration_endpoint: 'https://as.example/register',
      });
    }
    if (u.endsWith('/register')) {
      return jsonRes({ client_id: 'client-1' });
    }
    if (u.endsWith('/token')) {
      const body = opts.body ? String(opts.body) : '';
      if (body.includes('grant_type=authorization_code')) {
        return jsonRes({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600 });
      }
      if (body.includes('grant_type=refresh_token')) {
        return jsonRes({ access_token: 'access-2', expires_in: 3600 });
      }
      return jsonRes({});
    }
    return jsonRes({});
  };
  return { fn, calls };
}

function jsonRes(obj) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => 'application/json' },
    text: async () => JSON.stringify(obj),
  };
}

test('OAuth discovery + dynamic registration + PKCE build a valid authorization URL', async () => {
  const { fn } = fakeOAuthFetch();
  const ctx = await oauth.discover({ fetchFn: fn, challengeMetadataUrl: null, serverUrl: 'https://mcp.example/mcp' });
  assert.ok(ctx, 'discovery should succeed');
  assert.equal(ctx.authorizationEndpoint, 'https://as.example/authorize');
  assert.equal(ctx.registrationEndpoint, 'https://as.example/register');

  const registered = await oauth.registerClient({ fetchFn: fn, ctx });
  assert.equal(registered.clientId, 'client-1');

  const verifier = oauth.createVerifier();
  const challenge = oauth.codeChallenge(verifier);
  const state = oauth.createState();
  const url = oauth.authorizationUrl(registered, state, challenge);
  assert.ok(url.startsWith('https://as.example/authorize?'), 'auth url should start with authorize endpoint');
  assert.ok(url.includes('client_id=client-1'));
  assert.ok(url.includes('code_challenge_method=S256'));
  assert.ok(url.includes(`resource=${encodeURIComponent('https://mcp.example')}`));
});

test('OAuth code exchange returns tokens; refresh returns renewed token', async () => {
  const { fn } = fakeOAuthFetch();
  const ctx = {
    resource: 'https://mcp.example',
    authorizationEndpoint: 'https://as.example/authorize',
    tokenEndpoint: 'https://as.example/token',
    clientId: 'client-1',
    scopes: null,
  };
  const tokens = await oauth.exchangeCode({ fetchFn: fn, ctx, code: 'abc', verifier: 'v' });
  assert.equal(tokens.accessToken, 'access-1');
  assert.equal(tokens.refreshToken, 'refresh-1');
  assert.ok(tokens.expiresAtMs > Date.now());

  const refreshed = await oauth.refreshTokens({ fetchFn: fn, ctx, refreshToken: 'refresh-1' });
  assert.equal(refreshed.accessToken, 'access-2');
});

// ---------------------------------------------------------------------------
// Reconnect policy (Task B)
// ---------------------------------------------------------------------------

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-rec-'));
}

test('McpReconnectPolicy persists and selects only previously-connected enabled servers', () => {
  const dir = tmpDir();
  const statusFile = path.join(dir, 'mcp-status.json');
  const policy = new McpReconnectPolicy({ statusFile });

  const servers = [
    { id: 'a', enabled: true },
    { id: 'b', enabled: true },
    { id: 'c', enabled: false },
  ];

  policy.recordConnected('a', 5);
  const candidates = policy.candidates(servers);
  assert.deepEqual(
    candidates.map(c => c.id),
    ['a'],
  );
  assert.equal(policy.load()['a'].toolCount, 5);

  policy.remove('a');
  assert.deepEqual(
    policy.candidates(servers).map(c => c.id),
    [],
  );
});

// ---------------------------------------------------------------------------
// Tool namespace (Task B/8)
// ---------------------------------------------------------------------------

test('toolName produces mcp__<server>__<tool> sanitized names', () => {
  assert.equal(toolName('GitHub Server', 'create_issue'), 'mcp__github_server__create_issue');
  assert.equal(toolName('Media.io', 'text-to-image'), 'mcp__media_io__text_to_image');
  assert.equal(toolName('X', ''), 'mcp__x__x');
  assert.equal(sanitizeComponent('  Hello World!  '), 'hello_world');
});
