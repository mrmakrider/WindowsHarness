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
    /** @type {Map<string, { send: Function }>} */
    this.runs = new Map();
  }

  /**
   * Begin tracking a run for a socket.
   * @param {string} runSessionId
   * @param {(frame: object) => void} send sends a {type,payload} frame
   * @returns {{ cleanup: () => void }}
   */
  start(runSessionId, send) {
    const handlers = {};
    const inRun = e => !e.sessionId || e.sessionId === runSessionId;

    for (const evt of AGENT_EVENTS) {
      const wireType = eventToWireType(evt);
      handlers[evt] = e => {
        if (!inRun(e)) return;
        let payload = e;
        if (wireType === 'agent_text' || wireType === 'agent_thinking') {
          payload = this.maskSecrets(e);
        }
        if (evt === 'context_compacted') {
          payload = {
            sessionId: runSessionId,
            epochCount: e.compaction?.newEpochs ?? 0,
            newFacts: e.compaction?.newFacts ?? 0,
            utilization: e.utilization,
          };
        }
        send({ type: wireType, payload });
      };
      this.agentEngine.on(evt, handlers[evt]);
    }

    this.runs.set(runSessionId, { send });

    const cleanup = () => {
      for (const evt of AGENT_EVENTS) {
        this.agentEngine.off(evt, handlers[evt]);
      }
      this.runs.delete(runSessionId);
    };
    return { cleanup };
  }

  /** True when a run is being tracked. */
  has(runSessionId) {
    return this.runs.has(runSessionId);
  }

  /** Abort/cancel handling is delegated to the engine (which owns run state). */
  cancel(runSessionId) {
    if (runSessionId) this.agentEngine.cancel(runSessionId);
    else this.agentEngine.cancel();
  }

  /** Drop all tracked runs (used on shutdown). */
  dispose() {
    for (const id of Array.from(this.runs.keys())) this.runs.delete(id);
  }
}
