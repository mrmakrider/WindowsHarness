import test from 'node:test';
import assert from 'node:assert/strict';

import { summarizeContextUsage, classifySegment, evictCandidates } from '../../public/src/shared/contextMeter.js';

test('classifySegment maps event types to segments', () => {
  assert.equal(classifySegment('agent_text', {}), 'chat');
  assert.equal(classifySegment('user_message', {}), 'chat');
  assert.equal(classifySegment('agent_tool_start', { tool: 'web_search' }), 'mcp_tools');
  assert.equal(classifySegment('agent_tool_start', { tool: 'read_file' }), 'files');
  assert.equal(classifySegment('tool_output', {}), 'tool_outputs');
  assert.equal(classifySegment('agent_error', {}), 'system');
});

test('summarizeContextUsage totals per segment and overall', () => {
  const events = [
    { type: 'agent_text', payload: { tokens: { total: 100 } } },
    { type: 'user_message', payload: { total_tokens: 50 } },
    { type: 'agent_tool_start', payload: { tool: 'web_search', tokens: { total: 30 } } },
    { type: 'agent_tool_start', payload: { tool: 'read_file', tokens: { total: 20 } } },
    { type: 'tool_output', payload: { tokens: { total: 40 } } },
    { type: 'agent_error', payload: { tokens: { total: 5 } } },
  ];
  const s = summarizeContextUsage({ events });
  assert.equal(s.per.chat, 150);
  assert.equal(s.per.mcp_tools, 30);
  assert.equal(s.per.files, 20);
  assert.equal(s.per.tool_outputs, 40);
  assert.equal(s.per.system, 5);
  assert.equal(s.total, 245);
});

test('evictCandidates returns oldest over-budget entries within a segment', () => {
  const events = [
    { id: 'a', type: 'tool_output', ts: 1, payload: { tokens: { total: 30 } } },
    { id: 'b', type: 'tool_output', ts: 2, payload: { tokens: { total: 30 } } },
    { id: 'c', type: 'tool_output', ts: 3, payload: { tokens: { total: 30 } } },
  ];
  const out = evictCandidates({ events, segment: 'tool_outputs', budget: 50 });
  assert.deepEqual(
    out.map(x => x.id),
    ['b', 'c'],
  );
});
