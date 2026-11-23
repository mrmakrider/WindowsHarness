/**
 * analytics.js — Session analytics over the event log (Phase 5 · T5.7).
 *
 * Pure aggregation of event-log records into per-session metrics. Consumes the
 * `{ type, ts, payload }` shape produced by the substrate's observe-driven
 * persistence, so it can run on the memory/IndexedDB backends alike.
 */

export function normalizeTs(value) {
  const n = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(n) ? n : null;
}

export function summarizeSession({ events = [], sessionId = null } = {}) {
  const list = Array.isArray(events) ? events : [];
  let firstTs = null;
  let lastTs = null;
  const counts = {};
  const toolCalls = {};
  let tokenTotal = 0;
  let tokenEvents = 0;
  let errors = 0;

  for (const e of list) {
    const type = e && e.type;
    if (!type) continue;
    counts[type] = (counts[type] || 0) + 1;

    const ts = normalizeTs(e.ts);
    if (ts !== null) {
      if (firstTs === null || ts < firstTs) firstTs = ts;
      if (lastTs === null || ts > lastTs) lastTs = ts;
    }

    const payload = e.payload || {};
    if (type === 'agent_tool_start' || type === 'tool_call') {
      const tool = payload.tool || payload.name || 'unknown';
      toolCalls[tool] = (toolCalls[tool] || 0) + 1;
    }
    if (type === 'agent_error' || type === 'tool_failed') {
      errors += 1;
    }
    const tokens = payload && (payload.tokens?.total ?? payload.total_tokens);
    if (Number.isFinite(tokens)) {
      tokenTotal += tokens;
      tokenEvents += 1;
    }
  }

  return {
    sessionId,
    events: list.length,
    byType: counts,
    toolCalls,
    toolCallCount: Object.values(toolCalls).reduce((a, b) => a + b, 0),
    messageCount: (counts.agent_text || 0) + (counts.user_message || 0) + (counts.message || 0),
    errors,
    durationMs: firstTs !== null && lastTs !== null ? Math.max(0, lastTs - firstTs) : null,
    tokenTotal,
    tokenEvents,
  };
}

/** Aggregate cost rows (from /api/cost shape or ledger rows). */
export function aggregateCost(rows = []) {
  let total = 0;
  const byModel = {};
  for (const r of rows) {
    const cost = Number(r.cost);
    if (!Number.isFinite(cost)) continue;
    total += cost;
    const model = r.model || 'unknown';
    byModel[model] = (byModel[model] || 0) + cost;
  }
  return { total, byModel };
}
