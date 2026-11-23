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

  // Map real engine event names -> per-session FSM transitions (T1.5c).
  const FSM_EVENT_MAP = {
    start_run: 'start',
    run_started: 'start',
    session_started: 'start',
    agent_tool_start: 'tool_start',
    agent_tool_finish: 'tool_finish',
    tool_finished: 'tool_finish',
    agent_done: 'finish',
    run_finished: 'finish',
    session_complete: 'finish',
    agent_error: 'error',
    run_error: 'error',
    cancel_run: 'cancel',
    run_cancelled: 'cancel',
    compact_start: 'compact_start',
    compact_done: 'compact_done',
    resolve_approval: 'resolve_approval',
    resolve_question: 'resolve_question',
  };
  const APPROVAL_EVENTS = new Set([
    'approval_needed',
    'approval_requested',
    'browser_approval_prompt',
    'browser_action_required',
  ]);
  const QUESTION_EVENTS = new Set(['question_needed', 'question_prompt', 'ask_question']);
  const START_CONFIRM = new Set([
    'agent_text',
    'agent_thinking',
    'agent_tool_start',
    'run_started',
    'session_started',
  ]);

  /**
   * Reflect a real engine event onto the per-session FSM. Safe no-op when no
   * sessionId is present or when the transition is illegal.
   */
  function observe(type, payload = {}) {
    const sid = payload.sessionId || payload.session_id;
    if (typeof type !== 'string') return null;
    if (!sid) return null;
    const fsm = fsmFor(sid);

    // T1.5e: append-only persistence when an event log backend is present.
    if (eventLog) {
      try {
        eventLog.append('events', { type, sessionId: sid, ts: Date.now() });
        if (type === 'start_run' || type === 'session_started') {
          eventLog.append('sessions', {
            id: sid,
            title: payload.title || 'Untitled',
            createdAt: Date.now(),
            status: 'running',
          });
        }
      } catch {
        /* persistence must never break the observer */
      }
    }

    if (fsm.isTerminal) {
      if (type === 'reset_session') fsm.reset(type);
      return fsm.state;
    }
    const ev = FSM_EVENT_MAP[type];
    if (ev) {
      fsm.transition(ev, type);
      return fsm.state;
    }
    if (APPROVAL_EVENTS.has(type)) {
      fsm.transition('approval_needed', type);
      return fsm.state;
    }
    if (QUESTION_EVENTS.has(type)) {
      fsm.transition('question_needed', type);
      return fsm.state;
    }
    if (fsm.state === 'idle' && START_CONFIRM.has(type)) {
      fsm.transition('start', type);
    }
    return fsm.state;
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
    observe,
    recordEvent,
    send,
    dispose,
  };
}
