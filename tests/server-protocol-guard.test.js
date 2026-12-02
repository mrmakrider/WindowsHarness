import test from 'node:test';
import assert from 'node:assert/strict';

import { isProtocolValidationEnabled, guardClientToServerMessage } from '../server/lib/protocolGuard.js';

const validStartRun = {
  type: 'start_run',
  payload: { sessionId: 's1', prompt: 'build a thing' },
};

test('guard is disabled by default', () => {
  assert.equal(isProtocolValidationEnabled({}), false);
  assert.equal(isProtocolValidationEnabled({ HARNESS_PROTOCOL_VALIDATION: '1' }), true);
});

test('disabled guard skips silently', () => {
  const res = guardClientToServerMessage(validStartRun, { enabled: false });
  assert.deepEqual(res, { ok: true, skipped: true, reason: 'disabled' });
});

test('valid frozen type passes when enabled', () => {
  const logs = [];
  const res = guardClientToServerMessage(validStartRun, {
    enabled: true,
    log: m => logs.push(m),
  });
  assert.equal(res.ok, true);
  assert.equal(logs.length, 0);
});

test('violated frozen type is flagged and logged', () => {
  const logs = [];
  const bad = { type: 'start_run', payload: { sessionId: 's1', prompt: '' } };
  const res = guardClientToServerMessage(bad, { enabled: true, log: m => logs.push(m) });
  assert.equal(res.ok, false);
  assert.ok(res.error);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /contract violation \(start_run\)/);
});

test('not-yet-contracted types are skipped silently', () => {
  const logs = [];
  for (const type of ['steer_run', 'browser_mouse_move', 'browser_drag', 'browser_oauth_approve']) {
    const res = guardClientToServerMessage(
      { type, payload: {} },
      {
        enabled: true,
        log: m => logs.push(m),
      },
    );
    assert.deepEqual(res, { ok: true, skipped: true, reason: 'type-not-yet-contracted' });
  }
  assert.equal(logs.length, 0);
});

test('message without a type is skipped', () => {
  const res = guardClientToServerMessage({ payload: {} }, { enabled: true });
  assert.equal(res.skipped, true);
});
