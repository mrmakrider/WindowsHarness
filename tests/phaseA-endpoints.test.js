import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { isVideoModel, isImageModel } from '../server/llm/catalog.js';
import { ToolRegistry } from '../server/tools/index.js';

function startHttpServer(app) {
  return new Promise(resolve => {
    const srv = app.listen(0, '127.0.0.1', () => {
      resolve({ server: srv, baseUrl: `http://127.0.0.1:${srv.address().port}` });
    });
  });
}

test('catalog boundary matching avoids false substring matches and preserves valid IDs', () => {
  assert.equal(isVideoModel('thinkingmachines/inkling:free'), false);
  assert.equal(isVideoModel('kwaivgi/kling_v1'), true);
  assert.equal(isVideoModel('google/veo2'), true);
  assert.equal(isImageModel('black-forest-labs/flux-schnell'), true);
  assert.equal(isImageModel('anthropic/claude-sonnet'), false);
});

test('Phase A endpoints suite', async t => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-phaseA-'));
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  const toolRegistry = new ToolRegistry(tmpRoot);
  const mockEngine = {
    activeRun: null,
    cancel() {},
    async askLive({ message }) {
      return { reply: `Live reply: ${message}`, handoff: null };
    },
  };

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
  t.after(() => {
    server.closeAllConnections?.();
    server.close();
  });

  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'phaseA_user', password: 'password123' }),
  });
  assert.equal(regRes.status, 200);
  const rawSetCookies = regRes.headers.getSetCookie
    ? regRes.headers.getSetCookie()
    : [regRes.headers.get('set-cookie') || ''];
  const cookieMap = {};
  for (const sc of rawSetCookies) {
    const pair = String(sc).split(';')[0];
    const eq = pair.indexOf('=');
    if (eq > 0) cookieMap[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
  }
  const cookie = Object.entries(cookieMap)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
  const authHeaders = {
    'Content-Type': 'application/json',
    Cookie: cookie,
    ...(cookieMap['XSRF-TOKEN'] ? { 'X-XSRF-TOKEN': decodeURIComponent(cookieMap['XSRF-TOKEN']) } : {}),
  };

  await t.test('autocompact GET and POST', async () => {
    const acGet = await fetch(`${baseUrl}/api/history/autocompact`, { headers: authHeaders });
    assert.equal(acGet.status, 200);
    const acInitial = await acGet.json();
    assert.equal(acInitial.maxTokens, 128000);
    assert.equal(acInitial.configured, 0);

    const acSet = await fetch(`${baseUrl}/api/history/autocompact`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ value: '64k' }),
    });
    assert.equal(acSet.status, 200);
    const acUpdated = await acSet.json();
    assert.equal(acUpdated.configured, 64000);
    assert.equal(acUpdated.effectiveThreshold, 64000);

    const acBad = await fetch(`${baseUrl}/api/history/autocompact`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ value: 'not-a-number' }),
    });
    assert.equal(acBad.status, 400);
  });

  await t.test('live/turn validation and reply', async () => {
    const liveEmpty = await fetch(`${baseUrl}/api/live/turn`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ message: '' }),
    });
    assert.equal(liveEmpty.status, 400);

    const liveRes = await fetch(`${baseUrl}/api/live/turn`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ message: 'Status check', conversation: [], accessLevel: 'READ' }),
    });
    assert.equal(liveRes.status, 200);
    const liveData = await liveRes.json();
    assert.equal(liveData.reply, 'Live reply: Status check');
  });

  await t.test('skills toggle', async () => {
    const t1 = await fetch(`${baseUrl}/api/skills/tdd-workflow/toggle`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(t1.status, 200);
    const t1Json = await t1.json();
    assert.equal(t1Json.success, true);
    assert.equal(t1Json.enabled, false);

    const t2 = await fetch(`${baseUrl}/api/skills/tdd-workflow/toggle`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(t2.status, 200);
    const t2Json = await t2.json();
    assert.equal(t2Json.enabled, true);
  });

  await t.test('storage inventory and clean validation', async () => {
    const invRes = await fetch(`${baseUrl}/api/storage/inventory`, { headers: authHeaders });
    assert.equal(invRes.status, 200);
    const invJson = await invRes.json();
    assert.equal(typeof invJson.totalBytes, 'number');
    assert.ok(invJson.categories);

    const cleanBad = await fetch(`${baseUrl}/api/storage/clean`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ candidateIds: [] }),
    });
    assert.equal(cleanBad.status, 400);
  });

  await t.test('link-preview SSRF guards', async () => {
    const lpPrivate = await fetch(`${baseUrl}/api/link-preview`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ url: 'http://10.0.0.5/secret' }),
    });
    assert.equal(lpPrivate.status, 403);

    const lpZero = await fetch(`${baseUrl}/api/link-preview`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ url: 'http://0.0.0.0:38888/' }),
    });
    assert.equal(lpZero.status, 403);

    const lpOctal = await fetch(`${baseUrl}/api/link-preview`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ url: 'http://0177.0.0.1/' }),
    });
    assert.equal(lpOctal.status, 403);
  });

  await t.test('keyless providers on /api/providers/test', async () => {
    const localGateway = http.createServer((req, res) => {
      if (req.url === '/v1/models') {
        assert.equal(req.headers.authorization, undefined);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'local-llama3' }] }));
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise(r => localGateway.listen(0, '127.0.0.1', r));
    t.after(() => {
      localGateway.closeAllConnections?.();
      localGateway.close();
    });
    const localPort = localGateway.address().port;

    const customKeyless = await fetch(`${baseUrl}/api/providers/test`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ provider: 'custom', baseUrl: `http://127.0.0.1:${localPort}/v1` }),
    });
    assert.equal(customKeyless.status, 200);
    const customJson = await customKeyless.json();
    assert.equal(customJson.ok, true);

    const pollinationsRes = await fetch(`${baseUrl}/api/providers/test`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ provider: 'pollinations' }),
    });
    assert.equal(pollinationsRes.status, 200);
    assert.equal((await pollinationsRes.json()).ok, true);
  });
});
