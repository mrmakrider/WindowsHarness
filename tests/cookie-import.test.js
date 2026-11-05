import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {
  normalizeCookies,
  findCookieStores,
  isProcessRunning,
  storeOwnerRunning,
} from '../server/browser/cookieImport.js';

test('normalizeCookies maps Chrome-shaped jar to Playwright shape', () => {
  const expires = Math.floor(Date.now() / 1000) + 3600;
  const jar = normalizeCookies([
    {
      name: 'session',
      value: 'abc',
      domain: '.example.com',
      path: '/',
      expirationDate: expires,
      httpOnly: true,
      secure: true,
      sameSite: 'Lax',
    },
    { name: 'incomplete', value: '', domain: '' }, // dropped
  ]);
  assert.equal(jar.length, 1);
  assert.equal(jar[0].name, 'session');
  assert.equal(jar[0].expires, expires);
  assert.equal(jar[0].httpOnly, true);
  assert.equal(jar[0].sameSite, 'Lax');
});

test('findCookieStores returns [] when no User Data dirs exist', () => {
  const saved = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = path.join(os.tmpdir(), 'wh-no-ud-' + Date.now());
  try {
    const stores = findCookieStores();
    assert.ok(Array.isArray(stores));
    assert.equal(stores.length, 0);
  } finally {
    if (saved) process.env.LOCALAPPDATA = saved;
    else delete process.env.LOCALAPPDATA;
  }
});

test('findCookieStores does not throw when a profile dir is missing', () => {
  const stores = findCookieStores();
  assert.ok(Array.isArray(stores));
  for (const s of stores) {
    assert.ok(s.vendor === 'edge' || s.vendor === 'chrome');
    assert.ok(s.profile);
    assert.ok(s.cookiesPath);
  }
});

test('isProcessRunning returns a boolean without throwing', () => {
  const r = isProcessRunning('this-process-never-exists-xyz');
  assert.equal(typeof r, 'boolean');
});

test('storeOwnerRunning tolerates a null/empty store', () => {
  // Should not throw; returns a boolean because it checks a known process name.
  const r = storeOwnerRunning(null);
  assert.equal(typeof r, 'boolean');
});
