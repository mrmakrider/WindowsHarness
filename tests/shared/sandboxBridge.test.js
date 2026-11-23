import test from 'node:test';
import assert from 'node:assert/strict';

import { createSandboxBridge, isValidSandboxMessage, ENVELOPE_FLAG } from '../../public/src/shared/sandboxBridge.js';

test('post wraps into a validated envelope and calls post', () => {
  const sent = [];
  const bridge = createSandboxBridge({ post: m => sent.push(m) });
  const { ok, id } = bridge.post('log', { level: 'info' });
  assert.equal(ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0][ENVELOPE_FLAG], 1);
  assert.equal(sent[0].type, 'log');
  assert.equal(sent[0].id, id);
});

test('isValidSandboxMessage rejects malformed/non-envelope payloads', () => {
  assert.equal(isValidSandboxMessage(null), false);
  assert.equal(isValidSandboxMessage({ type: 'x', id: '1' }), false);
  assert.equal(isValidSandboxMessage({ [ENVELOPE_FLAG]: 1, type: 'x' }), false);
  assert.equal(isValidSandboxMessage({ [ENVELOPE_FLAG]: 1, type: 'x', id: '1' }), true);
});

test('handle validates envelope and invokes onMessage', () => {
  const seen = [];
  const bridge = createSandboxBridge({ onMessage: (t, d) => seen.push([t, d]) });
  const good = bridge.handle({ [ENVELOPE_FLAG]: 1, type: 'result', id: 'r1', data: { x: 1 } });
  assert.equal(good.ok, true);
  assert.deepEqual(seen, [['result', { x: 1 }]]);

  assert.equal(bridge.handle({ type: 'spoof', id: 'x' }).ok, false);
});

test('allow-list forbids unlisted types on both post and handle', () => {
  const bridge = createSandboxBridge({ allowedTypes: ['ready', 'result'], post: () => {} });
  assert.equal(bridge.post('nope').ok, false);
  assert.equal(bridge.allowed('ready'), true);
  assert.equal(bridge.allowed('nope'), false);
  const h = bridge.handle({ [ENVELOPE_FLAG]: 1, type: 'nope', id: '1', data: {} });
  assert.equal(h.reason, 'type-forbidden');
});
