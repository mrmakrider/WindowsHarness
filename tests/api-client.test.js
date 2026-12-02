import test from 'node:test';
import assert from 'node:assert/strict';

import { createApiClient, ApiError } from '../public/src/shared/apiClient.js';

function okResponse(data, status = 200) {
  return { ok: true, status, json: async () => data };
}
function errResponse(status, data) {
  return { ok: false, status, json: async () => data };
}
function recordFetch() {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    return okResponse({ echo: true });
  };
  return { calls, impl };
}

test('GET sends bearer token from provider', async () => {
  let tokenCalls = 0;
  const { calls, impl } = recordFetch();
  const api = createApiClient({
    getToken: async () => {
      tokenCalls += 1;
      return 'secret-token';
    },
    fetchImpl: impl,
  });
  await api.identity();
  assert.equal(tokenCalls, 1);
  assert.equal(calls[0].init.headers.Authorization, 'Bearer secret-token');
  assert.equal(calls[0].url, '/api/identity');
});

test('GET appends query string', async () => {
  const { calls, impl } = recordFetch();
  const api = createApiClient({ fetchImpl: impl });
  await api.get('/api/files', { query: { path: 'src', depth: 2 } });
  assert.equal(calls[0].url, '/api/files?path=src&depth=2');
});

test('POST serializes JSON body and sets content-type', async () => {
  const { calls, impl } = recordFetch();
  const api = createApiClient({ fetchImpl: impl });
  await api.post('/api/sessions', { id: 's1' });
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json');
  assert.equal(calls[0].init.body, JSON.stringify({ id: 's1' }));
});

test('401 triggers one refresh retry with new token', async () => {
  let tokenCalls = 0;
  let first = true;
  const impl = async () => {
    if (first) {
      first = false;
      return errResponse(401, { error: 'unauthorized' });
    }
    return okResponse({ ok: true });
  };
  const api = createApiClient({
    getToken: async force => {
      tokenCalls += 1;
      return force ? 'refreshed' : 'stale';
    },
    fetchImpl: impl,
  });
  const data = await api.settings();
  assert.equal(tokenCalls, 2);
  assert.deepEqual(data, { ok: true });
});

test('non-OK throws ApiError with status and body', async () => {
  const api = createApiClient({ fetchImpl: async () => errResponse(500, { error: 'boom' }) });
  await assert.rejects(
    () => api.history(),
    err => {
      assert.ok(err instanceof ApiError);
      assert.equal(err.status, 500);
      assert.deepEqual(err.body, { error: 'boom' });
      return true;
    },
  );
});

test('204 returns undefined', async () => {
  const api = createApiClient({ fetchImpl: async () => okResponse(undefined, 204) });
  const out = await api.del('/api/sessions/s1');
  assert.equal(out, undefined);
});

test('typed conveniences hit the right endpoints', async () => {
  const paths = [];
  const impl = async url => {
    paths.push(url);
    return okResponse({});
  };
  const api = createApiClient({ fetchImpl: impl });
  await api.identity();
  await api.settings();
  await api.saveSettings({ providers: {} });
  await api.sessions();
  await api.history();
  await api.cost();
  await api.skills();
  assert.deepEqual(paths, [
    '/api/identity',
    '/api/settings',
    '/api/settings',
    '/api/sessions',
    '/api/history',
    '/api/cost',
    '/api/skills',
  ]);
});
