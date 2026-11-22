/**
 * DIAGNOSTIC SUITE — Browser / Auth issues observed in the field.
 *
 * Two issues were reported from real browser sessions:
 *   (1) Windows Harness UI tabs show `401 (Unauthorized)` on
 *       /api/history, /api/sessions, /api/history/stats.
 *   (2) A third-party page (deepseek.com) shows
 *       "Application error: a client-side exception has occurred"
 *       caused by a Next.js `ChunkLoadError` (stale hashed chunk).
 *
 * This suite diagnoses the harness-side 401 (issue 1) end-to-end by
 * spawning the REAL server on an ephemeral port and driving the full
 * auth handshake over HTTP. It also ships a reusable browser-layer
 * detector for the client-side "Application error"/ChunkLoadError
 * signature (issue 2) that can be pointed at any URL.
 *
 * Run:  node --test tests/diagnose-browser-auth.test.js
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ENTRY = path.resolve(__dirname, '..', 'server', 'index.js');

// ── helpers ────────────────────────────────────────────────────────────────

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitForHealth(base, { timeoutMs = 20000, intervalMs = 300 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${base}/healthz`);
      if (res.ok) return true;
      lastErr = new Error(`healthz returned HTTP ${res.status}`);
    } catch (err) {
      lastErr = err;
    }
    await new Promise(r => setTimeout(r, intervalMs));
  }
  throw lastErr || new Error('server never became healthy');
}

function parseCookies(setCookieHeader) {
  const out = {};
  for (const part of String(setCookieHeader || '').split(',')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const name = part.slice(0, eq).trim();
    const value = part
      .slice(eq + 1)
      .split(';')[0]
      .trim();
    out[name] = value;
  }
  return out;
}

// ── real server lifecycle ──────────────────────────────────────────────────

let child = null;
let baseUrl = '';
let port = 0;

before(async () => {
  port = await getFreePort();
  baseUrl = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: __dirname,
    env: {
      ...process.env,
      PORT: String(port),
      DISABLE_LOCAL_TOOLS: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  await waitForHealth(baseUrl);
});

after(async () => {
  if (child && !child.killed) child.kill('SIGTERM');
  // give the graceful shutdown a moment, then hard-kill if needed
  await new Promise(r => setTimeout(r, 500));
  if (child && !child.killed) child.kill('SIGKILL');
});

// ── issue 1: harness 401 diagnosis ─────────────────────────────────────────

test('DIAG 1.1 healthz is reachable without auth', async () => {
  const res = await fetch(`${baseUrl}/healthz`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
});

test('DIAG 1.2 unauthenticated requests to protected endpoints return 401 login_required (observed symptom)', async () => {
  for (const p of ['/api/history', '/api/sessions', '/api/history/stats']) {
    const res = await fetch(`${baseUrl}${p}`);
    assert.equal(res.status, 401, `${p} should be 401 without auth cookie`);
    const body = await res.json();
    assert.equal(body.error, 'login_required', `${p} error field should be login_required`);
  }
});

test('DIAG 1.3 /api/auth/me reports no user before login', async () => {
  const res = await fetch(`${baseUrl}/api/auth/me`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.user, null);
});

test('DIAG 1.4 register sets wh_auth cookie and unlocks all protected endpoints', async () => {
  const username = `diag_${Date.now()}_${Math.floor(Math.random() * 1e4)}`;
  const reg = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'diag1234' }),
  });
  assert.equal(reg.status, 200, `register should succeed, got ${reg.status}`);
  const regBody = await reg.json();
  assert.equal(regBody.success, true);

  // cookie must be present
  const cookies = parseCookies(reg.headers.get('set-cookie'));
  assert.ok(cookies.wh_auth, 'Set-Cookie should include wh_auth token');
  const cookieHeader = `wh_auth=${cookies.wh_auth}`;

  // me endpoint now reports the user
  const me = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookieHeader } });
  const meBody = await me.json();
  assert.equal(meBody.user.username, username);

  // previously-401 endpoints must now respond 200
  for (const p of ['/api/history', '/api/sessions', '/api/history/stats']) {
    const res = await fetch(`${baseUrl}${p}`, { headers: { Cookie: cookieHeader } });
    assert.equal(res.status, 200, `${p} should be 200 when authenticated, got ${res.status}`);
  }
});

test('DIAG 1.5 session token survives one independent request (stateless verification)', async () => {
  // register a second user to prove token validity is not request-scoped
  const username = `diag2_${Date.now()}`;
  const reg = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'diag1234' }),
  });
  const cookies = parseCookies(reg.headers.get('set-cookie'));
  const cookieHeader = `wh_auth=${cookies.wh_auth}`;

  // a brand-new fetch with only the cookie must still authenticate
  const res = await fetch(`${baseUrl}/api/sessions`, { headers: { Cookie: cookieHeader } });
  assert.equal(res.status, 200);
});

test('DIAG 1.6 logout invalidates the session (cookie no longer works)', async () => {
  const username = `diag3_${Date.now()}`;
  const reg = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'diag1234' }),
  });
  const cookies = parseCookies(reg.headers.get('set-cookie'));
  const cookieHeader = `wh_auth=${cookies.wh_auth}`;

  const logout = await fetch(`${baseUrl}/api/auth/logout`, {
    method: 'POST',
    headers: { Cookie: cookieHeader },
  });
  assert.equal(logout.status, 200);

  // same token must now be rejected
  const res = await fetch(`${baseUrl}/api/history`, { headers: { Cookie: cookieHeader } });
  assert.equal(res.status, 401, 'after logout, the old token must be rejected');
});

test('DIAG 1.7 login (not just register) restores access for existing account', async () => {
  const username = `diag4_${Date.now()}`;
  await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'diag1234' }),
  });

  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'diag1234' }),
  });
  assert.equal(login.status, 200);
  const cookies = parseCookies(login.headers.get('set-cookie'));
  assert.ok(cookies.wh_auth, 'login should set wh_auth cookie');

  const res = await fetch(`${baseUrl}/api/history`, {
    headers: { Cookie: `wh_auth=${cookies.wh_auth}` },
  });
  assert.equal(res.status, 200, 'login cookie should grant access');
});

// ── issue 2: browser client-side "Application error" detector ──────────────
// Reusable detector: report whether a page's console shows the Next.js
// ChunkLoadError / "Application error" signature. This is what a browser tab
// would surface. The harness itself cannot fix a third-party site's stale
// chunk, but it must be able to detect and report it accurately.

function isChunkLoadSignature(text) {
  return (
    typeof text === 'string' &&
    (text.includes('ChunkLoadError') || text.includes('Loading chunk') || text.includes('Application error'))
  );
}

test('DIAG 2.1 chunk-load signature detector recognizes the observed failure strings', () => {
  assert.equal(isChunkLoadSignature('ChunkLoadError: Loading chunk 891 failed. (missing: ...xyz.js)'), true);
  assert.equal(isChunkLoadSignature('Application error: a client-side exception has occurred'), true);
  assert.equal(isChunkLoadSignature('Loading chunk 891 failed'), true);
  assert.equal(isChunkLoadSignature('normal log line'), false);
  assert.equal(isChunkLoadSignature(null), false);
});

test('DIAG 2.2 (live) deepseek.com reports the client-side error signature', async t => {
  // Live network test — skipped by default unless RUN_LIVE_BROWSER=1 to keep
  // the suite hermetic and offline-safe. Set the env var to probe reality.
  if (process.env.RUN_LIVE_BROWSER !== '1') {
    return t.skip('set RUN_LIVE_BROWSER=1 to probe live deepseek.com');
  }
  const { BrowserController } = await import('../server/browser/browserController.js');
  const ctrl = new BrowserController();
  try {
    await ctrl.navigate('https://deepseek.com/en/');
    await new Promise(r => setTimeout(r, 4000));
    const logs = await ctrl.getLogs({ level: 'ERROR' });
    const issues = (logs.logs || []).filter(l => isChunkLoadSignature(l.message));
    assert.ok(
      issues.length > 0,
      `expected to observe a chunk-load / application-error signature in errors, got: ${JSON.stringify(logs.logs)}`,
    );
  } finally {
    await ctrl.close();
  }
});
