/**
 * substrate.js — Composition facade over the Phase 1 modules (A2/A3/A4/A7,
 * T1/T4/T5). This is the single cutover point the legacy UI will talk to: it
 * owns one event bus, a per-session FSM registry, the API client, the worker
 * bridge, and the event log — with all collaborators injectable for tests.
 */
import { createEventBus } from '../worker/eventBus.js';
import { SessionFsm } from '../chat/sessionFsm.js';
import { createFeatureFlags } from './featureFlags.js';

export function createSubstrate({
  api = null,
  bridge = null,
  eventLog = null,
  flags = createFeatureFlags(),
  bus = null,
} = {}) {
  const events = bus || (bridge ? bridge.events : createEventBus());
  const fsmMap = new Map();

  function onStateChange(state, prev, reason) {
    events.emit('fsm_transition', { from: prev, to: state, reason });
  }

  function fsmFor(sessionId) {
    if (!fsmMap.has(sessionId)) {
      fsmMap.set(sessionId, new SessionFsm({ onChange: onStateChange }));
    }
    return fsmMap.get(sessionId);
  }

  async function init() {
    if (eventLog) await eventLog.init();
  }

  async function recordEvent(collection, record) {
    if (!eventLog) return null;
    return eventLog.append(collection, record);
  }

  function send(type, payload) {
    if (bridge) return bridge.send(type, payload);
    return Promise.resolve(false);
  }

  function dispose() {
    if (bridge) bridge.dispose();
    fsmMap.clear();
  }

  return {
    events,
    api,
    bridge,
    flags,
    init,
    fsmFor,
    recordEvent,
    send,
    dispose,
  };
}
