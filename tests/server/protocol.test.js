import test from 'node:test';
import assert from 'node:assert/strict';
import { parseInbound, sendFrame, KNOWN_INBOUND_TYPES } from '../../server/ws/protocol.js';

test('protocol parses valid inbound frames', () => {
  const frame1 = parseInbound(JSON.stringify({ type: 'start_run', payload: { prompt: 'hi' } }));
  assert.equal(frame1.type, 'start_run');
  assert.deepEqual(frame1.payload, { prompt: 'hi' });

  const frame2 = parseInbound(JSON.stringify({ type: 'term_resize', payload: { cols: 80, rows: 24 } }));
  assert.equal(frame2.type, 'term_resize');
  assert.equal(frame2.payload.cols, 80);
  assert.equal(frame2.payload.rows, 24);

  const frame3 = parseInbound(JSON.stringify({ type: 'cancel_run' }));
  assert.equal(frame3.type, 'cancel_run');
  assert.deepEqual(frame3.payload, {});
});

test('protocol rejects unknown types and malformed json', () => {
  assert.throws(() => parseInbound('not-json'), /invalid JSON/);
  assert.throws(() => parseInbound(JSON.stringify({ type: 'totally_unknown_msg' })), /Unknown WebSocket message type/);
  assert.throws(() => parseInbound(JSON.stringify({})), /Unknown WebSocket message type/);
});

test('KNOWN_INBOUND_TYPES includes terminal and browser control actions', () => {
  assert.ok(KNOWN_INBOUND_TYPES.has('term_input'));
  assert.ok(KNOWN_INBOUND_TYPES.has('term_resize'));
  assert.ok(KNOWN_INBOUND_TYPES.has('browser_start_screencast'));
  assert.ok(KNOWN_INBOUND_TYPES.has('resolve_approval'));
});

test('sendFrame sends serialized payload when open', () => {
  const sent = [];
  const fakeWs = {
    readyState: 1, // OPEN
    send(str) {
      sent.push(JSON.parse(str));
    },
  };
  const ok = sendFrame(fakeWs, 'pong', { time: 123 });
  assert.equal(ok, true);
  assert.deepEqual(sent[0], { type: 'pong', payload: { time: 123 } });

  const closedWs = { readyState: 2, send() {} };
  assert.equal(sendFrame(closedWs, 'pong', {}), false);
  assert.equal(sendFrame(null, 'pong', {}), false);
});
