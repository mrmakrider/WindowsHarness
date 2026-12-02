import test from 'node:test';
import assert from 'node:assert/strict';

import { createApiClient, ApiError } from '../public/src/shared/apiClient.js';
import { createIndexedDbBackend } from '../public/src/worker/backend/indexeddb.js';

// Builds a fake fetch that records init and returns a configurable response.
function fakeFetch({ status = 200, body = {}, record } = {}) {
  const calls = [];
  const impl = async (url, init) => {
    const call = { url, init };
    calls.push(call);
    if (record) record(call);
    const res = {
      status,
      ok: status >= 200 && status < 300,
      json: async () => body,
    };
    return res;
  };
  impl.calls = calls;
  return impl;
}

test('apiClient injects CSRF only on state-changing methods', async () => {
  const ff = fakeFetch();
  const api = createApiClient({
    fetchImpl: ff,
    getCsrf: async () => 'csrf-123',
  });
  await api.get('/api/settings');
  await api.post('/api/settings', { theme: 'dark' });
  await api.del('/api/sessions/1');
  assert.equal(ff.calls[0].init.headers['X-XSRF-TOKEN'], undefined);
  assert.equal(ff.calls[1].init.headers['X-XSRF-TOKEN'], 'csrf-123');
  assert.equal(ff.calls[2].init.headers['X-XSRF-TOKEN'], 'csrf-123');
});

test('apiClient sends credentials include and JSON content-type', async () => {
  const ff = fakeFetch();
  const api = createApiClient({ fetchImpl: ff });
  await api.post('/api/auth/login', { username: 'u', password: 'p' });
  assert.equal(ff.calls[0].init.credentials, 'include');
  assert.equal(ff.calls[0].init.headers['Content-Type'], 'application/json');
  assert.equal(ff.calls[0].init.body, JSON.stringify({ username: 'u', password: 'p' }));
});

test('apiClient injects Bearer token when getToken provided', async () => {
  const ff = fakeFetch();
  const api = createApiClient({
    fetchImpl: ff,
    getToken: async () => 'bearer-x',
  });
  await api.get('/api/identity');
  assert.equal(ff.calls[0].init.headers.Authorization, 'Bearer bearer-x');
});

test('apiClient retries once on 401 with a refreshed token and notifies onUnauthorized', async () => {
  const responses = [
    { status: 401, body: { error: 'login_required' } },
    { status: 200, body: { ok: true } },
  ];
  const calls = [];
  const ff = async (url, init) => {
    calls.push(init);
    const r = responses.shift();
    return {
      status: r.status,
      ok: r.status < 300,
      json: async () => r.body,
    };
  };
  let unauthorized = 0;
  const api = createApiClient({
    fetchImpl: ff,
    getToken: async () => 't1',
  });
  // default onUnauthorized not set; just assert retry happened with fresh token
  await api.get('/api/identity');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].headers.Authorization, 'Bearer t1');

  // now with onUnauthorized + still-failing server
  const ff2 = fakeFetch({ status: 401, body: { error: 'login_required' } });
  const api2 = createApiClient({
    fetchImpl: ff2,
    getToken: async () => 't2',
    onUnauthorized: () => {
      unauthorized += 1;
    },
  });
  await assert.rejects(() => api2.get('/api/identity'), ApiError);
  assert.equal(unauthorized, 1);
});

test('apiClient normalizes non-ok to ApiError with status', async () => {
  const ff = fakeFetch({ status: 500, body: { error: 'boom' } });
  const api = createApiClient({ fetchImpl: ff });
  await assert.rejects(
    () => api.get('/api/settings'),
    err => err instanceof ApiError && err.status === 500,
  );
});

test('createIndexedDbBackend guards when IndexedDB is absent', () => {
  assert.throws(() => createIndexedDbBackend(), /IndexedDB/);
});
