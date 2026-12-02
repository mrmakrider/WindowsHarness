/**
 * contextMeter.js — Context-window X-ray core (Phase 5 · T5.4).
 *
 * Segments `context_usage` by source (system, MCP tools, files, tool outputs,
 * chat) so the UI can render a token meter and support pin/evict. Pure; no DOM.
 */

export const DEFAULT_SEGMENTS = ['system', 'mcp_tools', 'files', 'tool_outputs', 'chat'];

/** Heuristic mapping of event type -> context segment. */
export function classifySegment(type, payload = {}) {
  if (type === 'user_message' || type === 'agent_text' || type === 'assistant') return 'chat';
  if (type === 'agent_tool_start' || type === 'agent_tool_finish' || type === 'tool_call') {
    const tool = payload.tool || payload.name || '';
    if (/file|read|write|edit|mkdir|ls/.test(tool)) return 'files';
    return 'mcp_tools';
  }
  if (type === 'tool_output' || type === 'agent_tool_output') return 'tool_outputs';
  return 'system';
}

export function summarizeContextUsage({ events = [] } = {}) {
  const per = Object.fromEntries(DEFAULT_SEGMENTS.map(s => [s, 0]));
  let total = 0;
  for (const e of events) {
    if (!e || !e.type) continue;
    const seg = classifySegment(e.type, e.payload || {});
    const tokens = e.payload && (e.payload.tokens?.total ?? e.payload.total_tokens);
    if (Number.isFinite(tokens)) {
      per[seg] = (per[seg] || 0) + tokens;
      total += tokens;
    }
  }
  return { per, total, segments: DEFAULT_SEGMENTS };
}

/** Choose evict/collapse candidates (oldest by ts) within a segment budget. */
export function evictCandidates({ events = [], segment, budget }) {
  const out = [];
  let running = 0;
  const list = events
    .filter(
      e =>
        classifySegment(e.type, e.payload || {}) === segment &&
        Number.isFinite(e.payload?.tokens?.total ?? e.payload?.total_tokens),
    )
    .sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0));
  for (const e of list) {
    const t = e.payload.tokens?.total ?? e.payload.total_tokens;
    if (running + t > budget) out.push({ id: e.id ?? e.type + ':' + e.ts, ts: e.ts, tokens: t });
    else running += t;
  }
  return out;
}
