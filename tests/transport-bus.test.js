import test from 'node:test';
import assert from 'node:assert/strict';

import { createEventBus } from '../public/src/worker/eventBus.js';
import { createTransport } from '../public/src/worker/transport.js';
import {
  buildBinaryFrame,
  parseBinaryFrame,
  CHANNEL_BROWSER_FRAME,
  CHANNEL_TERMINAL_BYTES,
} from '../protocol/index.js';

// ── fakes ────────────────────────────────────────────────────────────────────
class FakeSocket {
  constructor() {
    this.listeners = new Map();
    this.sent = [];
    this.closed = false;
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }
  emit(type, payload) {
    const evt = type === 'message' ? { data: payload } : payload !== undefined ? payload : {};
    for (const fn of this.listeners.get(type) || []) fn(evt);
  }
  send(data) {
    this.sent.push(data);
  }
  close() {
    this.closed = true;
    this.emit('close');
  }
}

function makeTimers() {
  const timers = [];
  let nextId = 1;
  return {
    setTimeoutFn: (fn, ms) => {
      const id = nextId++;
      timers.push({ id, fn, ms });
      return id;
    },
    clearTimeoutFn: id => {
      const i = timers.findIndex(t => t.id === id);
      if (i >= 0) timers.splice(i, 1);
    },
    timers,
    runNext: () => {
      const t = timers.shift();
      if (t) t.fn();
      return t;
    },
    count: () => timers.length,
  };
}

function harness() {
  const sockets = [];
  const clock = { t: 0 };
  const timers = makeTimers();
  const transport = createTransport({
    createSocket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
    now: () => clock.t,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
    baseBackoffMs: 500,
    maxBackoffMs: 2000,
    heartbeatIntervalMs: 100000, // effectively off unless overridden
    heartbeatTimeoutMs: 200000,
  });
  return { transport, sockets, clock, timers };
}

// ── event bus ────────────────────────────────────────────────────────────────
test('event bus on/emit/once/off/listenerCount', () => {
  const bus = createEventBus();
  const seen = [];
  const unsub = bus.on('agent_text', p => seen.push(`on:${p.delta}`));
  bus.once('agent_text', p => seen.push(`once:${p.delta}`));
  assert.equal(bus.listenerCount('agent_text'), 2);

  bus.emit('agent_text', { delta: 'a' });
  bus.emit('agent_text', { delta: 'b' });
  assert.deepEqual(seen, ['on:a', 'once:a', 'on:b']);

  unsub();
  bus.emit('agent_text', { delta: 'c' });
  assert.deepEqual(seen, ['on:a', 'once:a', 'on:b']);
});

test('event bus isolates handler errors', () => {
  const errors = [];
  const bus = createEventBus({ onError: e => errors.push(e.message) });
  bus.on('x', () => {
    throw new Error('handler boom');
  });
  let delivered = false;
  bus.on('x', () => {
    delivered = true;
  });
  bus.emit('x', {});
  assert.equal(delivered, true);
  assert.deepEqual(errors, ['handler boom']);
});

// ── transport ────────────────────────────────────────────────────────────────
test('transport connects and reports connected', () => {
  const { transport, sockets } = harness();
  const events = [];
  transport.events.on('connecting', () => events.push('connecting'));
  transport.events.on('connected', () => events.push('connected'));
  transport.open();
  assert.equal(sockets.length, 1);
  assert.deepEqual(events, ['connecting']);
  assert.equal(transport.isConnected(), false);
  sockets[0].emit('open');
  assert.equal(transport.isConnected(), true);
  assert.deepEqual(events, ['connecting', 'connected']);
  transport.close();
});

test('sendMessage emits a JSON text frame; sendBinary emits a binary frame', () => {
  const { transport, sockets } = harness();
  transport.open();
  sockets[0].emit('open');
  assert.equal(transport.sendMessage('run_message', { sessionId: 's1', message: 'hi' }), true);
  assert.equal(transport.sendBinary(CHANNEL_BROWSER_FRAME, 42, new Uint8Array([1, 2, 3])), true);
  const sent = sockets[0].sent;

  const textFrame = sent.find(x => typeof x === 'string');
  assert.deepEqual(JSON.parse(textFrame), { type: 'run_message', payload: { sessionId: 's1', message: 'hi' } });

  const binFrame = sent.find(x => !(typeof x === 'string'));
  const parsed = parseBinaryFrame(binFrame);
  assert.equal(parsed.channelId, CHANNEL_BROWSER_FRAME);
  assert.equal(parsed.sessionTabId, 42);
  assert.deepEqual(Array.from(parsed.payload), [1, 2, 3]);
  transport.close();
});

test('inbound text events are routed onto the bus; inbound binary to onBinary', () => {
  const { transport, sockets } = harness();
  const deltas = [];
  const frames = [];
  transport.events.on('agent_text', p => deltas.push(p.delta));
  transport.open();
  sockets[0].emit('open');

  sockets[0].emit('message', JSON.stringify({ type: 'agent_text', payload: { delta: 'hello' } }));
  assert.deepEqual(deltas, ['hello']);

  const custom = createTransport({
    createSocket: () => sockets[0],
    onBinary: f => frames.push(f),
    now: Date.now,
    heartbeatIntervalMs: 100000,
    heartbeatTimeoutMs: 200000,
  });
  custom.open();
  custom.sendBinary(CHANNEL_TERMINAL_BYTES, 7, new Uint8Array([0x1b, 0x5b]));
  // simulate echo back to the socket
  sockets[0].emit('message', buildBinaryFrame(CHANNEL_TERMINAL_BYTES, 7, new Uint8Array([9])));
  assert.equal(frames.length, 1);
  assert.equal(frames[0].channelId, CHANNEL_TERMINAL_BYTES);
  assert.equal(frames[0].sessionTabId, 7);
  assert.deepEqual(Array.from(frames[0].payload), [9]);
  custom.close();
});

test('inbound ping is answered with a pong', () => {
  const { transport, sockets } = harness();
  transport.open();
  sockets[0].emit('open');
  sockets[0].emit('message', JSON.stringify({ type: 'ping', payload: {} }));
  const pong = sockets[0].sent.find(x => typeof x === 'string' && x.includes('pong'));
  assert.ok(pong);
  assert.equal(JSON.parse(pong).type, 'pong');
  transport.close();
});

test('manual close stops reconnection', () => {
  const { transport, sockets, timers } = harness();
  transport.open();
  sockets[0].emit('open');
  transport.close();
  assert.equal(sockets[0].closed, true);
  assert.equal(timers.count(), 0);
  assert.equal(sockets.length, 1); // no new socket created
  transport.open(); // cleanup
  transport.close();
});

test('unexpected close schedules a retry and reconnects', () => {
  const { transport, sockets, timers } = harness();
  const seen = [];
  transport.events.on('disconnected', () => seen.push('disconnected'));
  transport.events.on('retry', r => seen.push(`retry:${r.attempt}`));
  transport.events.on('connecting', () => seen.push('connecting'));
  transport.open();
  sockets[0].emit('open');
  assert.equal(transport.isConnected(), true);

  sockets[0].emit('close'); // simulate network drop
  assert.equal(transport.isConnected(), false);
  assert.ok(seen.includes('disconnected'));
  assert.equal(timers.count(), 1);
  const retryTimer = timers.timers[0];
  assert.ok(retryTimer.ms >= 250 && retryTimer.ms <= 750); // 500 * jitter(0.5..1.5)

  timers.runNext(); // fire reconnect
  assert.equal(sockets.length, 2);
  assert.ok(seen.includes('connecting'));
  assert.ok(seen.some(s => s === 'retry:1'));

  sockets[1].emit('open');
  assert.equal(transport.isConnected(), true);
  transport.close();
});
