import test from 'node:test';
import assert from 'node:assert/strict';

import { createEventBus } from '../public/src/worker/eventBus.js';
import { createWsCompat, READY_STATE } from '../public/src/shared/wsCompat.js';

function fakeBridge() {
  const events = createEventBus();
  const sent = [];
  let connects = 0;
  let closes = 0;
  return {
    events,
    sent,
    connect: () => {
      connects += 1;
    },
    close: () => {
      closes += 1;
    },
    send: (type, payload) => {
      sent.push({ type, payload });
      return Promise.resolve(null);
    },
    _connects: () => connects,
    _closes: () => closes,
  };
}

test('__all wildcard receives every emitted (type, payload)', () => {
  const bus = createEventBus();
  const seen = [];
  bus.on('__all', (type, payload) => seen.push([type, payload]));
  bus.emit('agent_text', { delta: 'x' });
  bus.emit('connected');
  assert.deepEqual(seen, [
    ['agent_text', { delta: 'x' }],
    ['connected', undefined],
  ]);
});

test('shim starts CONNECTING, opens on connected, fires onopen', () => {
  const bridge = fakeBridge();
  const s = createWsCompat({ bridge });
  assert.equal(s.readyState, READY_STATE.CONNECTING);
  assert.equal(bridge._connects(), 1);

  let opened = 0;
  s.onopen = () => {
    opened += 1;
  };
  bridge.events.emit('connected');
  assert.equal(s.readyState, READY_STATE.OPEN);
  assert.equal(opened, 1);
});

test('shim delivers inbound data events as message events with JSON data', () => {
  const bridge = fakeBridge();
  const s = createWsCompat({ bridge });
  bridge.events.emit('connected');

  const messages = [];
  s.onmessage = evt => messages.push(JSON.parse(evt.data));
  bridge.events.emit('agent_text', { delta: 'hi' });
  bridge.events.emit('agent_tool_start', { call: { id: '1', name: 'x' } });

  assert.equal(messages.length, 2);
  assert.deepEqual(messages[0], { type: 'agent_text', payload: { delta: 'hi' } });
  assert.equal(messages[1].type, 'agent_tool_start');
});

test('shim ignores lifecycle reserved events (no spurious messages)', () => {
  const bridge = fakeBridge();
  const s = createWsCompat({ bridge });
  bridge.events.emit('connected');
  const messages = [];
  s.onmessage = evt => messages.push(evt.data);
  bridge.events.emit('retry', { attempt: 2 });
  bridge.events.emit('connecting');
  assert.equal(messages.length, 0);
});

test('shim send() forwards JSON frames to the bridge when open', () => {
  const bridge = fakeBridge();
  const s = createWsCompat({ bridge });
  bridge.events.emit('connected');

  assert.equal(s.send(JSON.stringify({ type: 'term_input', payload: { input: 'x' } })), true);
  assert.deepEqual(bridge.sent, [{ type: 'term_input', payload: { input: 'x' } }]);

  // not open => rejected
  const s2 = createWsCompat({ bridge: fakeBridge() });
  assert.equal(s2.send(JSON.stringify({ type: 'x', payload: {} })), false);
  // invalid JSON => rejected
  assert.equal(s.send('not json'), false);
  assert.equal(s.send(JSON.stringify({ payload: {} })), false);
});

test('shim maps disconnected/closed to close and error to onerror', () => {
  const bridge = fakeBridge();
  const s = createWsCompat({ bridge });
  bridge.events.emit('connected');
  let closed = 0;
  let errored = 0;
  s.onclose = () => {
    closed += 1;
  };
  s.onerror = () => {
    errored += 1;
  };
  bridge.events.emit('error', new Error('boom'));
  assert.equal(errored, 1);
  bridge.events.emit('disconnected');
  assert.equal(s.readyState, READY_STATE.CLOSED);
  assert.equal(closed, 1);
});

test('shim supports addEventListener/removeEventListener', () => {
  const bridge = fakeBridge();
  const s = createWsCompat({ bridge });
  let messages = 0;
  const handler = () => {
    messages += 1;
  };
  const off = s.addEventListener('message', handler);
  bridge.events.emit('connected');
  bridge.events.emit('agent_text', { delta: 'a' });
  assert.equal(messages, 1);
  off();
  bridge.events.emit('agent_text', { delta: 'b' });
  assert.equal(messages, 1);
  const off2 = s.addEventListener('message', handler);
  s.removeEventListener('message', handler);
  off2();
  bridge.events.emit('agent_text', { delta: 'c' });
  assert.equal(messages, 1);
});

test('shim close() delegates to bridge and moves to CLOSING', () => {
  const bridge = fakeBridge();
  const s = createWsCompat({ bridge });
  bridge.events.emit('connected');
  s.close();
  assert.equal(bridge._closes(), 1);
  assert.equal(s.readyState, READY_STATE.CLOSING);
});

test('shim swallows expected bridge rejections without unhandledRejection', async () => {
  const events = createEventBus();
  const rejectingBridge = {
    events,
    connect: () => Promise.reject(new Error('bridge disposed')),
    close: () => Promise.reject(new Error('bridge disposed')),
    send: () => Promise.reject(new Error('not connected')),
  };
  const s = createWsCompat({ bridge: rejectingBridge });
  let errored = 0;
  s.onerror = () => {
    errored += 1;
  };
  events.emit('connected');
  assert.equal(s.send(JSON.stringify({ type: 'ping_test', payload: {} })), true);
  s.close();
  await new Promise(r => setTimeout(r, 10));
  assert.equal(errored, 0);
});
