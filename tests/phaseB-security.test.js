import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { AgentEngine } from '../server/agentEngine.js';
import { REDACTED_SECRET } from '../server/config.js';
import { ToolRegistry } from '../server/tools/index.js';

function startHttpServer(app) {
  return new Promise(resolve => {
    const srv = app.listen(0, '127.0.0.1', () => {
      resolve({ server: srv, baseUrl: `http://127.0.0.1:${srv.address().port}` });
    });
  });
}

function parseCookies(res) {
  const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie') || ''];
  const map = {};
  for (const sc of raw) {
    const pair = String(sc).split(';')[0];
    const eq = pair.indexOf('=');
    if (eq > 0) map[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
  }
  return map;
}

test('Phase B security hardening: auth gating, CSRF, CORS, secret redaction, SSRF, clone validation', async t => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-phaseB-'));
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  const toolRegistry = new ToolRegistry(tmpRoot);
  const app = createApp({
    rootDir: tmpRoot,
    userDataDir: path.join(tmpRoot, '.harness-data'),
    activeWorkspace: tmpRoot,
    toolRegistry,
    terminalSession: { resizeCwd() {} },
    automationsScheduler: { list: () => [] },
    agentEngine: { activeRun: null, cancel() {} },
  });

  const { server, baseUrl } = await startHttpServer(app);
  t.after(() => {
    server.closeAllConnections?.();
    server.close();
  });

  // 1. Unauthenticated requests to previously open routes now return 401
  for (const [method, url] of [
    ['POST', '/api/tools/execute'],
    ['GET', '/api/files'],
    ['GET', '/api/mcp/servers'],
    ['GET', '/api/backup/chat'],
    ['POST', '/api/git/clone'],
  ]) {
    const unauth = await fetch(`${baseUrl}${url}`, { method });
    assert.equal(unauth.status, 401, `${method} ${url} should require auth`);
  }

  // 2. Register sets both wh_auth and XSRF-TOKEN cookies
  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'sec_user', password: 'password123' }),
  });
  assert.equal(regRes.status, 200);
  const cookies = parseCookies(regRes);
  assert.ok(cookies.wh_auth, 'wh_auth cookie must be set');
  assert.ok(cookies['XSRF-TOKEN'], 'XSRF-TOKEN cookie must be set');
  const cookieHeader = `wh_auth=${cookies.wh_auth}; XSRF-TOKEN=${cookies['XSRF-TOKEN']}`;
  const xsrf = decodeURIComponent(cookies['XSRF-TOKEN']);

  // 3. CSRF blocks mutating request without X-XSRF-TOKEN header
  const noCsrf = await fetch(`${baseUrl}/api/settings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
    body: JSON.stringify({ agentMode: 'CODE' }),
  });
  assert.equal(noCsrf.status, 403);
  assert.equal((await noCsrf.json()).error, 'csrf_token_missing_or_mismatch');

  // 4. Settings redaction on GET, POST, and PUT + preservation of empty keyless fields
  const saveRes = await fetch(`${baseUrl}/api/settings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieHeader, 'X-XSRF-TOKEN': xsrf },
    body: JSON.stringify({
      providers: {
        openai: { id: 'openai', type: 'OPENAI_COMPAT', apiKey: 'sk-super-secret-plaintext-1234' },
        ollama: { id: 'ollama', type: 'OPENAI_COMPAT', baseUrl: 'http://localhost:11434', apiKey: '' },
      },
    }),
  });
  assert.equal(saveRes.status, 200);
  const savedJson = await saveRes.json();
  assert.equal(savedJson.providers.openai.apiKey, REDACTED_SECRET);
  assert.equal(savedJson.providers.openai.hasApiKey, true);
  assert.equal(savedJson.providers.ollama.apiKey, '');

  const putRes = await fetch(`${baseUrl}/api/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookieHeader, 'X-XSRF-TOKEN': xsrf },
    body: JSON.stringify({ agentMode: 'ARCHITECT' }),
  });
  assert.equal(putRes.status, 200);
  const putJson = await putRes.json();
  assert.equal(putJson.agentMode, 'ARCHITECT');
  assert.equal(putJson.providers.openai.apiKey, REDACTED_SECRET);

  const getRes = await fetch(`${baseUrl}/api/settings`, {
    headers: { Cookie: cookieHeader },
  });
  assert.equal(getRes.status, 200);
  assert.equal((await getRes.json()).providers.openai.apiKey, REDACTED_SECRET);

  // 5. Git clone rejects unsafe schemes / private IPs; browser proxy & navigate enforce SSRF
  const badClone = await fetch(`${baseUrl}/api/git/clone`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieHeader, 'X-XSRF-TOKEN': xsrf },
    body: JSON.stringify({ url: 'file:///C:/Windows/System32' }),
  });
  assert.equal(badClone.status, 400);

  const badProxy = await fetch(
    `${baseUrl}/api/browser/proxy?url=${encodeURIComponent('http://169.254.169.254/latest/meta-data/')}`,
    {
      headers: { Cookie: cookieHeader },
    },
  );
  assert.equal(badProxy.status, 403);

  const badNav = await fetch(`${baseUrl}/api/browser/navigate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieHeader, 'X-XSRF-TOKEN': xsrf },
    body: JSON.stringify({ url: 'http://10.0.0.1/admin' }),
  });
  assert.equal(badNav.status, 403);

  // 6. CORS blocks remote web origin while allowing loopback
  const evilCors = await fetch(`${baseUrl}/healthz`, {
    headers: { Origin: 'https://evil.example' },
  });
  assert.equal(evilCors.headers.get('access-control-allow-origin'), null);

  const localCors = await fetch(`${baseUrl}/healthz`, {
    headers: { Origin: 'http://127.0.0.1:5173' },
  });
  assert.equal(localCors.headers.get('access-control-allow-origin'), 'http://127.0.0.1:5173');
});

test('Phase B localPrivacyLock blocks adaptive cloud failover from local/custom endpoint', async () => {
  const registry = new ToolRegistry(process.cwd());
  const mockConfig = {
    getSettings: () => ({
      permissionMode: 'FULL_AUTO',
      agentMode: 'CODE',
      maxRunIterations: 1,
      adaptiveMediaRouting: {
        adaptiveFallback: true,
        localPrivacyLock: true,
        fallbackProvider: 'harness',
        maxRetries: 0,
      },
      providers: {
        ollama: {
          id: 'ollama',
          name: 'Ollama Local',
          type: 'OPENAI_COMPAT',
          baseUrl: 'http://127.0.0.1:11434/v1',
          defaultModel: 'llama3',
          apiKey: '',
        },
        harness: {
          id: 'harness',
          name: 'Windows Harness Cloud',
          type: 'HARNESS_KEYLESS',
          defaultModel: 'kilo-auto/free',
        },
      },
    }),
    getActiveProviderConfig() {
      return this.getSettings().providers.ollama;
    },
  };

  const engine = new AgentEngine(registry, mockConfig);
  const thinkingEvents = [];
  engine.on('thinking_delta', e => thinkingEvents.push(e.delta));

  const origFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    // Ensure it never reaches external harness gateway on failover
    assert.ok(!String(url).includes('kilo.ai'), 'localPrivacyLock must prevent contacting cloud fallback URL');
    throw new Error('ECONNREFUSED local ollama offline');
  };

  try {
    await assert.rejects(
      engine.run({
        sessionId: 'privacy_lock_test',
        workspaceRoot: process.cwd(),
        prompt: 'hello',
        providerConfig: mockConfig.getSettings().providers.ollama,
        activeModel: 'llama3',
      }),
      /local ollama offline/,
    );
    assert.ok(
      thinkingEvents.some(d => d.includes('Local Privacy Lock')),
      'Should emit Local Privacy Lock notice',
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});
