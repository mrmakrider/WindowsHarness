import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import * as oauth from '../server/lib/mcpOAuth.js';

function startMockAuthServer() {
  return new Promise(resolve => {
    let registeredUris = [];
    const server = http.createServer(async (req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      const base = `http://127.0.0.1:${server.address().port}`;
      const json = obj => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      const readBody = async () => {
        let body = '';
        for await (const chunk of req) body += chunk;
        return body;
      };

      if (u.pathname === '/.well-known/oauth-protected-resource') {
        return json({
          authorization_servers: [base],
          resource: 'mock-resource',
          scopes_supported: ['read'],
        });
      }
      if (u.pathname === '/.well-known/oauth-authorization-server') {
        return json({
          authorization_endpoint: `${base}/authorize`,
          token_endpoint: `${base}/token`,
          registration_endpoint: `${base}/register`,
        });
      }
      if (u.pathname === '/register') {
        const parsed = JSON.parse(await readBody());
        registeredUris = parsed.redirect_uris || [];
        return json({ client_id: 'mock-client' });
      }
      if (u.pathname === '/authorize') {
        if (u.searchParams.get('code_challenge_method') !== 'S256') {
          res.writeHead(400);
          return res.end('bad pkce method');
        }
        if (!u.searchParams.get('resource')) {
          res.writeHead(400);
          return res.end('missing resource');
        }
        const redirect = new URL(u.searchParams.get('redirect_uri'));
        redirect.searchParams.set('code', 'mock-code');
        redirect.searchParams.set('state', u.searchParams.get('state'));
        res.writeHead(302, { Location: redirect.toString() });
        return res.end();
      }
      if (u.pathname === '/token') {
        const sp = new URLSearchParams(await readBody());
        if (sp.get('grant_type') === 'authorization_code') {
          if (sp.get('redirect_uri') !== (registeredUris[0] || '')) {
            res.writeHead(400);
            return res.end('redirect_uri mismatch');
          }
          if (!sp.get('code_verifier')) {
            res.writeHead(400);
            return res.end('missing code_verifier');
          }
        }
        return json({ access_token: 'mock-access', refresh_token: 'mock-refresh', expires_in: 3600 });
      }
      res.writeHead(404);
      res.end();
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function waitFor(fn, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const tick = () => {
      try {
        if (fn()) return resolve();
      } catch {
        /* retry */
      }
      if (Date.now() - t0 > timeoutMs) return reject(new Error('timeout waiting for condition'));
      setTimeout(tick, 25);
    };
    tick();
  });
}

test('e2e: 401-challenge -> discovery -> dynamic registration -> loopback browser round-trip -> token exchange', async () => {
  const as = await startMockAuthServer();
  const asBase = `http://127.0.0.1:${as.address().port}`;
  const receiver = await oauth.startLoopbackReceiver();

  try {
    // 1. Discovery seeded from the WWW-Authenticate resource_metadata challenge.
    const ctx = await oauth.discover({
      fetchFn: fetch,
      challengeMetadataUrl: `${asBase}/.well-known/oauth-protected-resource`,
      serverUrl: asBase,
    });
    assert.ok(ctx);
    assert.equal(ctx.resource, 'mock-resource');
    assert.ok(ctx.authorizationEndpoint.includes('/authorize'));
    assert.equal(ctx.registrationEndpoint.includes('/register'), true);

    // 2. Dynamic client registration using the loopback redirect URI.
    const registered = await oauth.registerClient({ fetchFn: fetch, ctx, redirectUri: receiver.redirectUri });
    assert.equal(registered.clientId, 'mock-client');

    // 3. Browser round-trip: hit the authorize URL; AS redirects to loopback.
    const state = oauth.createState();
    const verifier = oauth.createVerifier();
    let caught = null;
    receiver.onCallback(c => {
      caught = c;
    });
    const authorizeUrl = oauth.authorizationUrl(registered, state, oauth.codeChallenge(verifier), receiver.redirectUri);
    const res = await fetch(authorizeUrl, { redirect: 'follow' });
    assert.equal(res.status, 200);

    await waitFor(() => caught !== null);
    assert.equal(caught.state, state);
    assert.equal(caught.code, 'mock-code');

    // 4. Exchange code for tokens with the loopback redirect URI.
    const tokens = await oauth.exchangeCode({
      fetchFn: fetch,
      ctx: registered,
      code: caught.code,
      verifier,
      redirectUri: receiver.redirectUri,
    });
    assert.equal(tokens.accessToken, 'mock-access');
    assert.equal(tokens.refreshToken, 'mock-refresh');
    assert.ok(tokens.expiresAtMs > Date.now());
  } finally {
    receiver.close();
    // Drop keep-alive connections so no lingering socket handles survive into
    // process teardown (avoids a libuv UV_HANDLE_CLOSING abort under
    // --test-force-exit on Windows).
    try {
      if (typeof as.closeAllConnections === 'function') as.closeAllConnections();
    } catch {
      /* ignore */
    }
    as.close();
  }
});
