import test from 'node:test';
import assert from 'node:assert/strict';

import { summarizeSession, aggregateCost, normalizeTs } from '../../public/src/shared/analytics.js';

test('summarizeSession aggregates counts, tool calls, tokens, duration', () => {
  const events = [
    { type: 'agent_text', ts: 1000, payload: {} },
    { type: 'agent_text', ts: 2000, payload: {} },
    { type: 'agent_tool_start', ts: 1500, payload: { tool: 'web_search' } },
    { type: 'agent_tool_start', ts: 1800, payload: { tool: 'web_search' } },
    { type: 'agent_tool_start', ts: 1900, payload: { tool: 'read_file' } },
    { type: 'agent_tool_finish', ts: 2100, payload: { tokens: { total: 320 } } },
    { type: 'agent_tool_finish', ts: 2200, payload: { total_tokens: 180 } },
    { type: 'agent_error', ts: 2300, payload: {} },
  ];
  const s = summarizeSession({ events, sessionId: 's1' });
  assert.equal(s.sessionId, 's1');
  assert.equal(s.events, 8);
  assert.equal(s.messageCount, 2);
  assert.equal(s.toolCallCount, 3);
  assert.deepEqual(s.toolCalls, { web_search: 2, read_file: 1 });
  assert.equal(s.errors, 1);
  assert.equal(s.durationMs, 1300);
  assert.equal(s.tokenTotal, 500);
  assert.equal(s.tokenEvents, 2);
  assert.deepEqual(s.byType.agent_text, 2);
});

test('summarizeSession tolerates sparse/empty input', () => {
  const s = summarizeSession({});
  assert.equal(s.events, 0);
  assert.equal(s.durationMs, null);
  assert.equal(s.toolCallCount, 0);
});

test('aggregateCost sums totals and bucketed by model', () => {
  const rows = [
    { model: 'a', cost: 0.1 },
    { model: 'a', cost: 0.2 },
    { model: 'b', cost: 0.05 },
    { model: 'c' }, // no numeric cost -> ignored
  ];
  const c = aggregateCost(rows);
  assert.ok(Math.abs(c.total - 0.35) < 1e-9);
  assert.ok(Math.abs(c.byModel.a - 0.3) < 1e-9);
  assert.ok(Math.abs(c.byModel.b - 0.05) < 1e-9);
});

test('normalizeTs handles numbers and parseable strings', () => {
  assert.equal(normalizeTs(0), 0);
  assert.equal(normalizeTs('bad'), null);
  assert.equal(typeof normalizeTs('2026-01-01T00:00:00Z'), 'number');
});
