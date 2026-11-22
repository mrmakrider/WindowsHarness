import test from 'node:test';
import assert from 'node:assert/strict';
import * as oauth from '../server/lib/mcpOAuth.js';

test('startLoopbackReceiver returns a localhost /oauth URI and captures callback', async () => {
  const receiver = await oauth.startLoopbackReceiver();
  let got = null;
  receiver.onCallback(c => {
    got = c;
  });
  try {
    assert.match(receiver.redirectUri, /^http:\/\/127\.0\.0\.1:\d+\/oauth$/);
    const res = await fetch(`${receiver.redirectUri}?code=abc123&state=xyz`);
    assert.equal(res.status, 200);
    await new Promise(r => setTimeout(r, 60));
    assert.deepEqual(got, { code: 'abc123', state: 'xyz', error: null });
  } finally {
    receiver.close();
  }
});

test('authorizationUrl uses the provided redirect URI', () => {
  const ctx = {
    authorizationEndpoint: 'https://as.example/authorize',
    resource: 'res',
    clientId: 'cid',
    scopes: 'a b',
  };
  const url = oauth.authorizationUrl(ctx, 'st', 'ch', 'http://127.0.0.1:9/oauth');
  assert.ok(url.includes(`redirect_uri=${encodeURIComponent('http://127.0.0.1:9/oauth')}`));
});

test('registerClient sends the loopback redirect URI during dynamic registration', async () => {
  let sentBody = null;
  const fetchFn = async (_url, opts) => {
    sentBody = JSON.parse(opts.body);
    return { ok: true, status: 200, text: async () => JSON.stringify({ client_id: 'c1' }) };
  };
  const out = await oauth.registerClient({
    fetchFn,
    ctx: { registrationEndpoint: 'https://as.example/register', resource: 'r' },
    redirectUri: 'http://127.0.0.1:7/oauth',
  });
  assert.deepEqual(sentBody.redirect_uris, ['http://127.0.0.1:7/oauth']);
  assert.equal(out.clientId, 'c1');
});
