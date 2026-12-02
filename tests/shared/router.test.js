import test from 'node:test';
import assert from 'node:assert/strict';

import { parseHash, serializeRoute, createRouter, normalizeHash } from '../../public/src/shared/router.js';

function fakeLocation(initial = '') {
  const loc = {
    hash: initial,
    listeners: {},
    addEventListener(t, fn) {
      this.listeners[t] = fn;
    },
    removeEventListener(t) {
      delete this.listeners[t];
    },
  };
  return loc;
}

test('parseHash handles the default and named routes', () => {
  assert.deepEqual(parseHash(''), { name: 'chat', params: {} });
  assert.deepEqual(parseHash('#/'), { name: 'chat', params: {} });
  assert.deepEqual(parseHash('#/browser'), { name: 'browser', params: {} });
  assert.deepEqual(parseHash('#/diffs'), { name: 'diffs', params: {} });
  assert.deepEqual(parseHash('#/terminal'), { name: 'terminal', params: {} });
  assert.deepEqual(parseHash('#/history'), { name: 'history', params: {} });
  assert.deepEqual(parseHash('#/upstream'), { name: 'upstream', params: {} });
  assert.deepEqual(parseHash('#/doctor'), { name: 'doctor', params: {} });
  assert.deepEqual(parseHash('#/files'), { name: 'files', params: {} });
  assert.deepEqual(parseHash('#/settings'), { name: 'settings', params: {} });
  assert.deepEqual(parseHash('#/mcp'), { name: 'mcp', params: {} });
  assert.deepEqual(parseHash('#/skills'), { name: 'skills', params: {} });
  assert.deepEqual(parseHash('#/chat/abc123'), { name: 'chat', params: { sessionId: 'abc123' } });
  assert.deepEqual(parseHash('#/settings/appearance'), { name: 'settings', params: { section: 'appearance' } });
  assert.deepEqual(parseHash('#/files/src/map.js'), { name: 'files', params: { path: 'src/map.js' } });
  assert.equal(parseHash('#/bogus'), null);
});

test('parseHash decodes URL-encoded file paths', () => {
  const r = parseHash('#/files/src/my%20file.js');
  assert.deepEqual(r, { name: 'files', params: { path: 'src/my file.js' } });
});

test('serializeRoute round-trips', () => {
  assert.equal(serializeRoute({ name: 'chat' }), '#/');
  assert.equal(serializeRoute({ name: 'chat', params: { sessionId: 's1' } }), '#/chat/s1');
  assert.equal(serializeRoute({ name: 'files', params: { path: 'a b/c' } }), '#/files/a%20b/c');
  assert.equal(serializeRoute({ name: 'browser' }), '#/browser');
  assert.equal(serializeRoute({ name: 'settings', params: { section: 'provider' } }), '#/settings/provider');
});

test('createRouter parses, starts, and navigates', () => {
  const loc = fakeLocation('');
  const seen = [];
  const router = createRouter({ location: loc, onRoute: r => seen.push(r) });
  router.start();
  assert.deepEqual(seen[0], { name: 'chat', params: {} });

  router.navigate({ name: 'chat', params: { sessionId: 'abc' } });
  assert.equal(loc.hash, '#/chat/abc');
  assert.deepEqual(seen[seen.length - 1], { name: 'chat', params: { sessionId: 'abc' } });
  assert.deepEqual(router.current(), { name: 'chat', params: { sessionId: 'abc' } });

  loc.hash = '#/browser';
  loc.listeners.hashchange();
  assert.deepEqual(seen[seen.length - 1], { name: 'browser', params: {} });
});

test('normalizeHash strips # and leading slash', () => {
  assert.equal(normalizeHash('#/diffs'), 'diffs');
  assert.equal(normalizeHash('/chat/x'), 'chat/x');
  assert.equal(normalizeHash(null), '');
});
