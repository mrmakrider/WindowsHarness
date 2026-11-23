import test from 'node:test';
import assert from 'node:assert/strict';

import { createFeatureFlags } from '../public/src/shared/featureFlags.js';
import { createSubstrate } from '../public/src/shared/substrate.js';
import { createMemoryBackend } from '../public/src/worker/backend/memory.js';
import { createEventLogDb } from '../public/src/worker/eventLogDb.js';
import { createWorkerBridge } from '../public/src/worker/bridge.js';

test('feature flags parse booleans and string truthiness', () => {
  const flags = createFeatureFlags({
    get: k => {
      const map = {
        'harness.feature.bool': true,
        'harness.feature.one': '1',
        'harness.feature.true': 'true',
        'harness.feature.off': '0',
        'harness.feature.nil': null,
      };
      return map[k];
    },
  });
  assert.equal(flags.enabled('bool'), true);
  assert.equal(flags.enabled('one'), true);
  assert.equal(flags.enabled('true'), true);
  assert.equal(flags.enabled('off'), false);
  assert.equal(flags.enabled('nil'), false);
  assert.equal(flags.enabled('never-set'), false);
});

test('migration subflags default to disabled', () => {
  const flags = createFeatureFlags({ get: () => null });
  assert.equal(flags.migration.worker, false);
  assert.equal(flags.migration.apiClient, false);
  assert.equal(flags.migration.fsm, false);
  assert.equal(flags.migration.eventLog, false);
});

test('substrate composes bus, per-session FSM, event log, and bridge', async () => {
  class FakeWorker {
    constructor() {
      this.posted = [];
      this.onmessage = null;
    }
    postMessage(msg) {
      this.posted.push(msg);
    }
    ack(cmdId, ok = true) {
      if (this.onmessage) this.onmessage({ data: { type: 'ack', cmdId, ok } });
    }
    emitEvent(type, payload) {
      if (this.onmessage) this.onmessage({ data: { kind: 'event', type, payload } });
    }
    emitWorkerReady() {
      if (this.onmessage) this.onmessage({ data: { type: 'worker_ready' } });
    }
    terminate() {}
  }

  const worker = new FakeWorker();
  const bridge = createWorkerBridge({ workerFactory: () => worker });
  worker.emitWorkerReady();
  const eventLog = createEventLogDb({ backend: createMemoryBackend() });
  const api = { identity: async () => ({ userId: 'u1' }) };

  const substrate = createSubstrate({ api, bridge, eventLog });
  await substrate.init();

  // Per-session FSM identity + transition fan-out.
  const fsmA = substrate.fsmFor('s1');
  const fsmA2 = substrate.fsmFor('s1');
  assert.equal(fsmA, fsmA2);
  const transitions = [];
  substrate.events.on('fsm_transition', t => transitions.push(t));
  assert.equal(fsmA.transition('start'), true);
  assert.deepEqual(transitions, [{ from: 'idle', to: 'streaming', reason: undefined }]);

  // recordEvent appends to the memory event log.
  await substrate.recordEvent('events', { type: 'agent_text', delta: 'hi' });
  const stored = await eventLog.all('events');
  assert.equal(stored.length, 1);
  assert.equal(stored[0].delta, 'hi');

  // send() delegates to the bridge (acked).
  const sendP = substrate.send('start_run', { prompt: 'x' });
  const cmd = worker.posted[0];
  assert.equal(cmd.type, 'send');
  assert.equal(cmd.msg.type, 'start_run');
  worker.ack(cmd.cmdId, true);
  await sendP;

  // Inbound events flow from worker -> bridge -> substrate.events.
  const deltas = [];
  substrate.events.on('agent_text', p => deltas.push(p.delta));
  worker.emitEvent('agent_text', { delta: 'hello' });
  assert.deepEqual(deltas, ['hello']);

  substrate.dispose();
});

test('substrate.observe maps engine events to per-session FSM transitions', async () => {
  class FakeWorker {
    constructor() {
      this.posted = [];
      this.onmessage = null;
    }
    postMessage(msg) {
      this.posted.push(msg);
    }
    emitWorkerReady() {
      if (this.onmessage) this.onmessage({ data: { type: 'worker_ready' } });
    }
    terminate() {}
  }
  const worker = new FakeWorker();
  const bridge = createWorkerBridge({ workerFactory: () => worker });
  worker.emitWorkerReady();
  const substrate = createSubstrate({ bridge });
  await substrate.init();

  assert.equal(substrate.observe('run_started', { sessionId: 's1' }), 'streaming');
  assert.equal(substrate.observe('agent_tool_start', { sessionId: 's1' }), 'tool_running');
  assert.equal(substrate.observe('agent_tool_finish', { sessionId: 's1' }), 'streaming');

  const seen = [];
  substrate.events.on('fsm_transition', t => seen.push(t));
  assert.equal(substrate.observe('agent_error', { sessionId: 's1' }), 'error');
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0], { from: 'streaming', to: 'error', reason: 'agent_error' });

  // terminal accepts only reset
  assert.equal(substrate.observe('agent_done', { sessionId: 's1' }), 'error');
  assert.equal(substrate.observe('reset_session', { sessionId: 's1' }), 'idle');

  // lazy start on the first streaming-ish event
  assert.equal(substrate.observe('agent_text', { sessionId: 's2' }), 'streaming');
  // no sessionId -> no-op
  assert.equal(substrate.observe('agent_text', {}), null);
});

test('substrate works without bridge/eventLog (safe path)', async () => {
  const substrate = createSubstrate({});
  await substrate.init();
  assert.equal(await substrate.send('x', {}), false);
  assert.equal(await substrate.recordEvent('events', { a: 1 }), null);
  const fsm = substrate.fsmFor('s1');
  assert.equal(fsm.transition('start'), true);
  substrate.dispose();
});

test('substrate.observe persists events and session records when eventLog present', async () => {
  class FakeWorker {
    constructor() {
      this.posted = [];
      this.onmessage = null;
    }
    postMessage(msg) {
      this.posted.push(msg);
    }
    emitWorkerReady() {
      if (this.onmessage) this.onmessage({ data: { type: 'worker_ready' } });
    }
    terminate() {}
  }
  const worker = new FakeWorker();
  const bridge = createWorkerBridge({ workerFactory: () => worker });
  worker.emitWorkerReady();
  const eventLog = createEventLogDb({ backend: createMemoryBackend() });
  const substrate = createSubstrate({ bridge, eventLog });
  await substrate.init();

  substrate.observe('start_run', { sessionId: 'p1', title: 'build it' });
  substrate.observe('agent_text', { sessionId: 'p1' });

  assert.equal(await eventLog.count('events'), 2);
  assert.equal(await eventLog.count('sessions'), 1);
  const sessions = await eventLog.all('sessions');
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].id, 'p1');
  assert.equal(sessions[0].title, 'build it');
  const events = await eventLog.all('events');
  assert.equal(events[0].type, 'agent_text'); // newest first
  assert.equal(events[1].type, 'start_run');
});
