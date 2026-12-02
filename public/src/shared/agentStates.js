/**
 * agentStates.js — Multi-agent FSM reducer (Phase 5 · T5.8).
 *
 * Models each sub-agent's life-cycle with validated transitions. Consumed by a
 * multi-run dashboard to render live FSM states and pause/cancel/inject.
 */

export const AGENT_STATES = ['idle', 'starting', 'running', 'waiting_approval', 'paused', 'cancelled', 'error', 'done'];

const TRANSITIONS = {
  idle: ['starting'],
  starting: ['running', 'error', 'cancelled'],
  running: ['waiting_approval', 'paused', 'cancelled', 'error', 'done'],
  waiting_approval: ['running', 'cancelled'],
  paused: ['running', 'cancelled'],
  cancelled: [],
  error: ['running', 'done'],
  done: [],
};

export function canTransition(from, to) {
  if (!TRANSITIONS[from]) return false;
  return TRANSITIONS[from].includes(to) || from === to;
}

export function createAgentStateReducer() {
  const agents = new Map();

  function ensure(id) {
    if (!agents.has(id)) agents.set(id, { id, state: 'idle', flags: {}, startedAt: null, endedAt: null });
    return agents.get(id);
  }

  return {
    apply(id, transition, meta = {}) {
      const a = ensure(id);
      if (!canTransition(a.state, transition)) {
        return { ok: false, reason: 'invalid-transition', from: a.state, to: transition };
      }
      a.state = transition;
      if (transition === 'starting' && !a.startedAt) a.startedAt = meta.ts ?? Date.now();
      if (transition === 'done' || transition === 'cancelled' || transition === 'error')
        a.endedAt = meta.ts ?? Date.now();
      return { ok: true, agent: a };
    },
    flag(id, key, value) {
      const a = ensure(id);
      a.flags[key] = value;
      return a;
    },
    get(id) {
      return agents.get(id) || null;
    },
    list() {
      return Array.from(agents.values());
    },
    inject(id, message) {
      const a = ensure(id);
      a.lastInjection = { message, ts: Date.now() };
      return a;
    },
  };
}
