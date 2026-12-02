import test from 'node:test';
import assert from 'node:assert/strict';

import { createWorkerCore } from '../public/src/worker/workerCore.js';
import { createWorkerBridge } from '../public/src/worker/bridge.js';
import { parseBinaryFrame, buildBinaryFrame, CHANNEL_BROWSER_FRAME } from '../protocol/index.js';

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

class FakeWorker {
  constructor() {
    this.posted = [];
    this.terminated = false;
    this.onmessage = null;
  }
  postMessage(msg) {
    this.posted.push(msg);
  }
  terminate() {
    this.terminated = true;
  }
  ack(cmdId, ok = true, error) {
    if (this.onmessage) this.onmessage({ data: { type: 'ack', cmdId, ok, error } });
  }
  emitEvent(type, payload) {
    if (this.onmessage) this.onmessage({ data: { kind: 'event', type, payload } });
  }
  emitWorkerReady() {
    if (this.onmessage) this.onmessage({ data: { type: 'worker_ready' } });
  }
}

function coreHarness() {
  const sockets = [];
  const posted = [];
  const core = createWorkerCore({
    createSocket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
    post: msg => posted.push(msg),
  });
  return { core, sockets, posted };
}

// ── worker core ──────────────────────────────────────────────────────────────
test('core: connect opens socket and forwards lifecycle/events', () => {
  const { core, sockets, posted } = coreHarness();
  assert.deepEqual(core.handleCommand({ type: 'connect' }), { type: 'ack', ok: true });
  assert.equal(sockets.length, 1);
  sockets[0].emit('open');
  assert.ok(posted.some(m => m.kind === 'event' && m.type === 'connected'));

  sockets[0].emit('message', JSON.stringify({ type: 'agent_text', payload: { delta: 'hi' } }));
  const evt = posted.find(m => m.kind === 'event' && m.type === 'agent_text');
  assert.equal(evt.payload.delta, 'hi');
});

test('core: send command forwards a JSON text frame', () => {
  const { core, sockets } = coreHarness();
  core.handleCommand({ type: 'connect' });
  sockets[0].emit('open');
  const ack = core.handleCommand({ type: 'send', msg: { type: 'start_run', payload: { prompt: 'x' } } });
  assert.equal(ack.ok, true);
  const frame = sockets[0].sent.find(x => typeof x === 'string');
  assert.equal(JSON.parse(frame).type, 'start_run');
});

test('core: send_binary emits a binary frame with the parsed channel', () => {
  const { core, sockets } = coreHarness();
  core.handleCommand({ type: 'connect' });
  sockets[0].emit('open');
  const bytes = new Uint8Array([9, 8, 7]);
  const ack = core.handleCommand({ type: 'send_binary', channel: CHANNEL_BROWSER_FRAME, id: 5, data: bytes });
  assert.equal(ack.ok, true);
  const bin = sockets[0].sent.find(x => !(typeof x === 'string'));
  const parsed = parseBinaryFrame(bin);
  assert.equal(parsed.channelId, CHANNEL_BROWSER_FRAME);
  assert.equal(parsed.sessionTabId, 5);
  assert.deepEqual(Array.from(parsed.payload), [9, 8, 7]);
});

test('core: inbound binary is forwarded to main', () => {
  const { core, sockets, posted } = coreHarness();
  core.handleCommand({ type: 'connect' });
  sockets[0].emit('open');
  sockets[0].emit('message', buildBinaryFrame(CHANNEL_BROWSER_FRAME, 3, new Uint8Array([1, 2])));
  const bin = posted.find(m => m.kind === 'binary');
  assert.ok(bin);
  assert.equal(bin.frame.channelId, CHANNEL_BROWSER_FRAME);
  assert.equal(bin.frame.sessionTabId, 3);
  assert.deepEqual(bin.frame.data, [1, 2]);
});

test('core: unknown command returns a failed ack; heartbeat ping not forwarded', () => {
  const { core, sockets, posted } = coreHarness();
  core.handleCommand({ type: 'connect' });
  sockets[0].emit('open');
  sockets[0].emit('message', JSON.stringify({ type: 'ping', payload: {} }));
  assert.equal(
    posted.some(m => m.kind === 'event' && m.type === 'ping'),
    false,
  );
  assert.deepEqual(core.handleCommand({ type: 'bogus' }), { type: 'ack', ok: false, error: 'unknown command bogus' });
});

// ── bridge ───────────────────────────────────────────────────────────────────
test('bridge: connect/send are ack-backed and deliver events', async () => {
  const worker = new FakeWorker();
  const bridge = createWorkerBridge({ workerFactory: () => worker });
  worker.emitWorkerReady();

  const connectP = bridge.connect();
  assert.equal(worker.posted.length, 1);
  assert.equal(worker.posted[0].type, 'connect');
  worker.ack(worker.posted[0].cmdId, true);
  await connectP;

  const sendP = bridge.send('start_run', { prompt: 'x' });
  const sentMsg = worker.posted[1];
  assert.equal(sentMsg.type, 'send');
  assert.equal(sentMsg.msg.type, 'start_run');
  worker.ack(sentMsg.cmdId, true);
  await sendP;

  const deltas = [];
  bridge.events.on('agent_text', p => deltas.push(p.delta));
  worker.emitEvent('agent_text', { delta: 'hello' });
  assert.deepEqual(deltas, ['hello']);
});

test('bridge: failed ack rejects the command', async () => {
  const worker = new FakeWorker();
  const bridge = createWorkerBridge({ workerFactory: () => worker });
  worker.emitWorkerReady();
  const p = bridge.send('nothing', {});
  worker.ack(worker.posted[0].cmdId, false, 'not connected');
  await assert.rejects(p, /not connected/);
});

test('bridge: dispose terminates the worker and rejects pending commands', async () => {
  const worker = new FakeWorker();
  const bridge = createWorkerBridge({ workerFactory: () => worker });
  worker.emitWorkerReady();
  const pending = bridge.connect();
  bridge.dispose();
  assert.equal(worker.terminated, true);
  await assert.rejects(pending, /disposed/);
});

test('bridge: buffers commands until worker_ready then flushes', async () => {
  const worker = new FakeWorker();
  const bridge = createWorkerBridge({ workerFactory: () => worker });
  const p = bridge.connect();
  assert.equal(worker.posted.length, 0); // buffered, not yet posted

  worker.emitWorkerReady();
  assert.equal(worker.posted.length, 1);
  assert.equal(worker.posted[0].type, 'connect');

  worker.ack(worker.posted[0].cmdId, true);
  await p;
});

test('bridge: requires a worker factory', () => {
  assert.throws(() => createWorkerBridge(), TypeError);
});

test('core: echoes cmdId on acks when present', () => {
  const { core, sockets } = coreHarness();
  assert.deepEqual(core.handleCommand({ cmdId: 42, type: 'connect' }), {
    type: 'ack',
    ok: true,
    cmdId: 42,
  });
  assert.deepEqual(core.handleCommand({ cmdId: 43, type: 'send', msg: { type: 'x', payload: {} } }), {
    type: 'ack',
    ok: false,
    cmdId: 43,
    error: 'not connected',
  });
  sockets[0].emit('open');
  assert.deepEqual(core.handleCommand({ cmdId: 44, type: 'send', msg: { type: 'x', payload: {} } }), {
    type: 'ack',
    ok: true,
    cmdId: 44,
  });
  assert.deepEqual(core.handleCommand({ cmdId: 45, type: 'close' }), {
    type: 'ack',
    ok: true,
    cmdId: 45,
  });
});

test('bridge + core end-to-end: acks carry cmdId so commands resolve without timeout', async () => {
  const sockets = [];
  let workerRef;
  const bridge = createWorkerBridge({
    timeoutMs: 100,
    workerFactory: () => {
      const core = createWorkerCore({
        createSocket: () => {
          const s = new FakeSocket();
          sockets.push(s);
          return s;
        },
        post: msg => {
          if (workerRef.onmessage) workerRef.onmessage({ data: msg });
        },
      });
      workerRef = {
        onmessage: null,
        postMessage(msg) {
          const reply = core.handleCommand(msg);
          if (reply && workerRef.onmessage) workerRef.onmessage({ data: reply });
        },
        terminate() {
          core.dispose();
        },
      };
      queueMicrotask(() => {
        if (workerRef.onmessage) workerRef.onmessage({ data: { type: 'worker_ready' } });
      });
      return workerRef;
    },
  });

  await bridge.connect();
  assert.equal(sockets.length, 1);
  sockets[0].emit('open');

  await bridge.send('browser_start_screencast', { format: 'jpeg' });
  assert.equal(sockets[0].sent.length, 1);
  assert.equal(JSON.parse(sockets[0].sent[0]).type, 'browser_start_screencast');

  await bridge.sendBinary(CHANNEL_BROWSER_FRAME, 7, new Uint8Array([1, 2, 3]));
  assert.equal(sockets[0].sent.length, 2);

  await bridge.close();
  bridge.dispose();
});
