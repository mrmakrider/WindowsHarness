import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { ToolRegistry } from '../server/tools/index.js';

function startHttpServer(app) {
  return new Promise(resolve => {
    const srv = app.listen(0, '127.0.0.1', () => {
      resolve({ server: srv, baseUrl: `http://127.0.0.1:${srv.address().port}` });
    });
  });
}

async function registerAndAuth(baseUrl, username) {
  const reg = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'password123' }),
  });
  assert.equal(reg.status, 200);
  const rawSetCookies = reg.headers.getSetCookie ? reg.headers.getSetCookie() : [];
  const cookieMap = {};
  for (const sc of rawSetCookies) {
    const pair = String(sc).split(';')[0];
    const eq = pair.indexOf('=');
    if (eq > 0) cookieMap[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
  }
  const cookie = Object.entries(cookieMap)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
  return {
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookie,
      ...(cookieMap['XSRF-TOKEN'] ? { 'X-XSRF-TOKEN': decodeURIComponent(cookieMap['XSRF-TOKEN']) } : {}),
    },
  };
}

test('session persistence: POST then GET round-trips across a user dataDir', async t => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-sess-'));
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  const toolRegistry = new ToolRegistry(tmpRoot);
  const mockEngine = { activeRun: null, cancel() {}, async askLive({ message }) { return { reply: `r:${message}` }; } };
  const app = createApp({
    rootDir: tmpRoot,
    userDataDir: path.join(tmpRoot, '.harness-data'),
    activeWorkspace: tmpRoot,
    toolRegistry,
    terminalSession: { resizeCwd() {} },
    automationsScheduler: { list: () => [] },
    agentEngine: mockEngine,
  });

  const { server, baseUrl } = await startHttpServer(app);
  t.after(() => { server.closeAllConnections?.(); server.close(); });

  const { headers } = await registerAndAuth(baseUrl, 'sess_user');

  // Start empty.
  const empty = await fetch(`${baseUrl}/api/sessions`, { headers });
  const emptySessions = await empty.json();
  assert.equal(emptySessions.length, 0);

  // POST a fresh session (as the client autosave would).
  const sessionId = `session_${Date.now()}`;
  const postRes = await fetch(`${baseUrl}/api/sessions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      id: sessionId,
      title: 'Hello world',
      workspace: tmpRoot,
      messages: [
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: 'partial streaming text' },
      ],
    }),
  });
  assert.equal(postRes.status, 200);
  const postData = await postRes.json();
  assert.equal(postData.success, true);

  // GET again — session must now be listed.
  const listRes = await fetch(`${baseUrl}/api/sessions`, { headers });
  const listSessions = await listRes.json();
  const found = listSessions.find(s => s.id === sessionId);
  assert.ok(found, 'session should appear in history list');
  assert.equal(found.title, 'Hello world');
  assert.equal(found.messages.length, 2);

  // GET by id must return full messages (used by the client restore path).
  const oneRes = await fetch(`${baseUrl}/api/sessions/${encodeURIComponent(sessionId)}`, { headers });
  assert.equal(oneRes.status, 200);
  const one = await oneRes.json();
  assert.equal(one.id, sessionId);
  assert.equal(one.messages[1].content, 'partial streaming text');
});
