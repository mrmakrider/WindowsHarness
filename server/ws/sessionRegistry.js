/**
 * sessionRegistry.js — Active run-session registry.
 *
 * Extracted from server/index.js as part of the Neon P0-1 decomposition.
 *
 * Each "start_run" WebSocket message wires a set of agent-engine events to the
 * originating socket, strictly filtered by the run's sessionId. This module
 * centralizes that wiring so the gateway stays thin and the behavior can be
 * unit-tested in isolation (no real sockets needed).
 */

const AGENT_EVENTS = [
  'text_delta',
  'thinking_delta',
  'tool_started',
  'tool_finished',
  'approval_needed',
  'question_needed',
  'run_finished',
  'cancelled',
  'error',
  'message_injected',
  'context_compacted',
  'context_usage',
  'context_notice',
  'goal_progress',
  'turn_stats',
];

/** Map an internal agent event to its wire message type. */
export function eventToWireType(type) {
  const map = {
    text_delta: 'agent_text',
    thinking_delta: 'agent_thinking',
    tool_started: 'agent_tool_start',
    tool_finished: 'agent_tool_finish',
    approval_needed: 'agent_approval_needed',
    question_needed: 'agent_question_needed',
    run_finished: 'agent_run_finished',
    cancelled: 'cancelled',
    error: 'agent_error',
    message_injected: 'message_injected',
    context_compacted: 'context_compacted',
    context_usage: 'context_usage',
    context_notice: 'context_notice',
    goal_progress: 'goal_progress',
    turn_stats: 'turn_stats',
  };
  return map[type] || null;
}

/**
 * Registry of active run sessions. Tracks the run<->socket mapping and wires
 * agent-engine events scoped to each run.
 */
export class RunSessionRegistry {
  /**
   * @param {object} agentEngine shared AgentEngine instance
   * @param {(payload: object) => object} [maskSecrets] optional secret masker
   */
  constructor(agentEngine, maskSecrets = p => p) {
    this.agentEngine = agentEngine;
    this.maskSecrets = maskSecrets;
    /** @type {Map<string, { send: Function, userId?: string, runId?: string }>} */
    this.runs = new Map();

    this.handlers = {};
    for (const evt of AGENT_EVENTS) {
      const wireType = eventToWireType(evt);
      this.handlers[evt] = e => {
        const sid = e?.sessionId;
        const uid = e?.userId;
        if (!sid) {
          // Strictly drop events without sessionId to prevent global cross-talk
          return;
        }
        const run = this.runs.get(sid);
        if (!run) return;

        // If event specifies a userId and run specifies a userId, enforce matching
        if (uid && run.userId && uid !== run.userId) {
          return;
        }

        let payload = e;
        if (wireType === 'agent_text' || wireType === 'agent_thinking') {
          payload = this.maskSecrets(e);
        }
        if (evt === 'context_compacted') {
          payload = {
            sessionId: sid,
            epochCount: e.compaction?.newEpochs ?? 0,
            newFacts: e.compaction?.newFacts ?? 0,
            utilization: e.utilization,
          };
        }
        run.send({ type: wireType, payload });
      };
      this.agentEngine.on(evt, this.handlers[evt]);
    }
  }

  /**
   * Begin tracking a run for a socket.
   * @param {string} runSessionId
   * @param {(frame: object) => void} send sends a {type,payload} frame
   * @param {string} [userId] optional user owner
   * @param {string} [runId] optional run id
   * @returns {{ cleanup: () => void }}
   */
  start(runSessionId, send, userId = null, runId = null) {
    this.runs.set(runSessionId, { send, userId, runId });

    const cleanup = () => {
      this.runs.delete(runSessionId);
    };
    return { cleanup };
  }

  /** True when a run is being tracked. */
  has(runSessionId) {
    return this.runs.has(runSessionId);
  }

  /**
   * Rebind a tracked run's frame sender when a client reconnects mid-run.
   * Returns true if rebound, false if not active or user mismatch.
   */
  rebind(runSessionId, send, userId = null) {
    if (!runSessionId) return false;
    const run = this.runs.get(runSessionId);
    if (!run) return false;
    if (userId && run.userId && userId !== run.userId) return false;
    run.send = send;
    return true;
  }

  /** Abort/cancel handling is delegated to the engine (which owns run state). */
  cancel(runSessionId, userId = null) {
    if (runSessionId) this.agentEngine.cancel(runSessionId, userId);
    else this.agentEngine.cancel(null, userId);
  }

  /** Drop all tracked runs (used on shutdown). */
  dispose() {
    for (const evt of AGENT_EVENTS) {
      if (this.handlers[evt]) {
        this.agentEngine.off(evt, this.handlers[evt]);
      }
    }
    this.runs.clear();
  }
}
