/**
 * sessionFsm.js — Per-session Finite State Machine (Phase 1 / requirement A2).
 *
 * Replaces ad-hoc booleans (isAgentRunning) with an explicit, guarded machine
 * so impossible states (e.g. a stale approval box after cancellation, or a
 * tool finish after reconnect) are structurally unrepresentable.
 *
 * States:
 *   idle → streaming → tool_running → awaiting_approval / awaiting_question
 *        → compacting → streaming ; each running state may go to error/cancelled.
 *
 * Terminal states (error, cancelled) only accept `reset`.
 */

export const SESSION_STATES = Object.freeze([
  'idle',
  'streaming',
  'tool_running',
  'awaiting_approval',
  'awaiting_question',
  'compacting',
  'error',
  'cancelled',
]);

const TERMINAL = new Set(['error', 'cancelled']);

const TRANSITIONS = {
  idle: {
    start: 'streaming',
    reset: 'idle',
  },
  streaming: {
    tool_start: 'tool_running',
    approval_needed: 'awaiting_approval',
    question_needed: 'awaiting_question',
    compact_start: 'compacting',
    finish: 'idle',
    error: 'error',
    cancel: 'cancelled',
  },
  tool_running: {
    tool_finish: 'streaming',
    approval_needed: 'awaiting_approval',
    cancel: 'cancelled',
    error: 'error',
  },
  awaiting_approval: {
    resolve_approval: 'streaming',
    cancel: 'cancelled',
    error: 'error',
  },
  awaiting_question: {
    resolve_question: 'streaming',
    cancel: 'cancelled',
    error: 'error',
  },
  compacting: {
    compact_done: 'streaming',
    cancel: 'cancelled',
    error: 'error',
  },
  error: { reset: 'idle' },
  cancelled: { reset: 'idle' },
};

export class SessionFsm {
  /**
   * @param {object} [opts]
   * @param {string} [opts.initial]
   * @param {(state: string, prev: string, reason?: string) => void} [opts.onChange]
   */
  constructor({ initial = 'idle', onChange = () => {} } = {}) {
    if (!SESSION_STATES.includes(initial)) {
      throw new Error(`SessionFsm: unknown initial state "${initial}"`);
    }
    this.state = initial;
    this._onChange = onChange;
    this._listeners = [];
  }

  subscribe(listener) {
    this._listeners.push(listener);
    return () => {
      this._listeners = this._listeners.filter(l => l !== listener);
    };
  }

  _set(next, reason) {
    const prev = this.state;
    this.state = next;
    this._onChange(next, prev, reason);
    for (const fn of this._listeners) fn(next, prev, reason);
  }

  /** Attempt a transition. Returns true when applied, false if illegal. */
  transition(event, reason) {
    const map = TRANSITIONS[this.state];
    if (!map) return false;
    const next = map[event];
    if (!next) return false;
    if (TERMINAL.has(this.state) && event !== 'reset') return false;
    this._set(next, reason);
    return true;
  }

  can(event) {
    const map = TRANSITIONS[this.state];
    return Boolean(map && map[event]);
  }

  reset(reason = 'reset') {
    this._set('idle', reason);
  }

  get isTerminal() {
    return TERMINAL.has(this.state);
  }
}
