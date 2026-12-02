import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isDpapiAvailable,
  protectText,
  unprotectText,
  protectTextLocal,
  unprotectTextLocal,
  secureStore,
  secureLoad,
  ENCRYPTED_PREFIX,
  LOCAL_ENCRYPTED_PREFIX,
} from '../server/lib/dpapi.js';

test('secureStore/secureLoad round-trip when DPAPI is available', t => {
  if (!isDpapiAvailable()) {
    t.skip('DPAPI not available on this machine');
    return;
  }
  const secret = 'sk-test-very-secret-value-1234567890';
  const stored = secureStore(secret);
  assert.ok(stored.startsWith(ENCRYPTED_PREFIX), 'stored value must be marked encrypted');
  assert.notEqual(stored, secret, 'must not store plaintext');
  assert.equal(secureLoad(stored), secret, 'round-trip must restore plaintext');
  // Unencrypted values pass through untouched on load.
  assert.equal(secureLoad('plain'), 'plain');
  // Already encrypted values pass through untouched on store.
  assert.equal(secureStore(stored), stored);
});

test('protectText/unprotectText work together correctly when DPAPI available', t => {
  if (!isDpapiAvailable()) {
    t.skip('DPAPI not available on this machine');
    return;
  }
  const res = protectText('hello-secret');
  assert.equal(res.ok, true);
  const back = unprotectText(res.value);
  assert.equal(back.ok, true);
  assert.equal(back.value, 'hello-secret');
});

test('protectTextLocal/unprotectTextLocal round-trip correctly via AES-256-GCM', () => {
  const secret = 'sk-local-test-key-999888';
  const enc = protectTextLocal(secret);
  assert.equal(enc.ok, true);
  assert.notEqual(enc.value, secret);

  const dec = unprotectTextLocal(enc.value);
  assert.equal(dec.ok, true);
  assert.equal(dec.value, secret);
});

test('secureStore/secureLoad always encrypts at rest even if DPAPI unavailable', () => {
  const secret = 'sk-storage-test-val-777';
  const stored = secureStore(secret);
  assert.ok(
    stored.startsWith(ENCRYPTED_PREFIX) || stored.startsWith(LOCAL_ENCRYPTED_PREFIX),
    'stored secret must be encrypted',
  );
  assert.notEqual(stored, secret, 'must never be stored as plaintext');
  assert.equal(secureLoad(stored), secret, 'must round-trip back to original secret');
});
