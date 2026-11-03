// Lightweight in-memory activity tracker for observability and self-assessment.
// Records tool/run executions with timing and status so the harness can be
// introspected without external telemetry dependencies. Entries are kept in a
// bounded ring buffer and aggregated into per-tool statistics.

const DEFAULT_LIMIT = 500;

class ActivityTracker {
  constructor(limit = DEFAULT_LIMIT) {
    this.limit = limit;
    this.events = [];
    this.seq = 0;
  }

  record(entry = {}) {
    const rec = {
      seq: ++this.seq,
      ts: Date.now(),
      source: entry.source || 'unknown',
      tool: entry.tool || 'unknown',
      argsSummary: entry.argsSummary || '',
      durationMs: entry.durationMs != null ? Number(entry.durationMs) : null,
      ok: entry.ok !== false,
      error: entry.error || null,
    };
    this.events.push(rec);
    if (this.events.length > this.limit) {
      this.events.splice(0, this.events.length - this.limit);
    }
    return rec;
  }

  getActivity(limit = 50) {
    return this.events.slice(-Math.max(0, limit));
  }

  getStats() {
    const byTool = new Map();
    let total = 0;
    let okCount = 0;
    let totalMs = 0;
    for (const e of this.events) {
      total += 1;
      if (e.ok) okCount += 1;
      if (e.durationMs != null) totalMs += e.durationMs;
      const t = byTool.get(e.tool) || { calls: 0, ok: 0, errors: 0, totalMs: 0 };
      t.calls += 1;
      if (e.ok) t.ok += 1;
      else t.errors += 1;
      if (e.durationMs != null) t.totalMs += e.durationMs;
      byTool.set(e.tool, t);
    }
    const tools = Array.from(byTool.entries())
      .map(([tool, s]) => ({
        tool,
        calls: s.calls,
        ok: s.ok,
        errors: s.errors,
        avgDurationMs: s.calls ? Math.round(s.totalMs / s.calls) : 0,
      }))
      .sort((a, b) => b.calls - a.calls)
      .slice(0, 30);

    return {
      totalEvents: total,
      ok: okCount,
      errors: total - okCount,
      successRate: total ? Math.round((okCount / total) * 100) : 100,
      avgDurationMs: total ? Math.round(totalMs / total) : 0,
      byTool: tools,
    };
  }

  reset() {
    this.events = [];
    this.seq = 0;
  }
}

export const activityTracker = new ActivityTracker();
export default activityTracker;
