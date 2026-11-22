import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLoopbackHost, isAllowedWsOrigin, originHostname } from '../server/ws/originPolicy.js';

test('isLoopbackHost accepts localhost/127/::1 with optional port', () => {
  for (const h of ['localhost', '127.0.0.1', '::1', 'localhost:38888', '127.0.0.1:38888', '[::1]:38888']) {
    assert.equal(isLoopbackHost(h), true, `expected ${h} loopback`);
  }
});

test('isLoopbackHost rejects remote hosts', () => {
  for (const h of ['evil.com', 'localhost.evil.com', 'bank.com', '10.0.0.5', '192.168.1.2']) {
    assert.equal(isLoopbackHost(h), false, `expected ${h} non-loopback`);
  }
});

test('originHostname parses loopback and rejects spoofed origins', () => {
  assert.equal(originHostname('http://localhost:38888'), 'localhost');
  assert.equal(originHostname('http://127.0.0.1'), '127.0.0.1');
  assert.equal(originHostname('http://localhost.evil.com'), 'localhost.evil.com');
  assert.equal(originHostname('not-a-url'), null);
  assert.equal(originHostname(''), null);
});

test('isAllowedWsOrigin allows loopback and empty origins', () => {
  assert.equal(isAllowedWsOrigin(''), true);
  assert.equal(isAllowedWsOrigin('http://localhost:38888'), true);
  assert.equal(isAllowedWsOrigin('http://127.0.0.1:38888'), true);
  assert.equal(isAllowedWsOrigin('http://[::1]:38888'), true);
});

test('isAllowedWsOrigin rejects remote / spoofed origins', () => {
  for (const o of [
    'http://localhost.evil.com',
    'http://evil.com',
    'https://attacker.example',
    'http://bank.com.127.0.0.1',
    'file:///c:/tmp',
  ]) {
    assert.equal(isAllowedWsOrigin(o), false, `expected ${o} rejected`);
  }
});
