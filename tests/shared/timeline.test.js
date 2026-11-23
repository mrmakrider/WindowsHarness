import test from 'node:test';
import assert from 'node:assert/strict';

import { buildTimeline } from '../../public/src/shared/timeline.js';

test('linear timeline produces ordered nodes and step edges', () => {
  const events = [
    { type: 'user_message', ts: 1 },
    { type: 'agent_text', ts: 2 },
    { type: 'agent_tool_start', ts: 3 },
    { type: 'agent_tool_finish', ts: 4 },
  ];
  const tl = buildTimeline({ events });
  assert.equal(tl.nodes.length, 4);
  assert.equal(tl.edges.length, 3);
  assert.ok(tl.edges.every(e => e.kind === 'step'));
  assert.deepEqual(tl.heads, [tl.nodes[3].id]);
  assert.equal(tl.branches.length, 0);
});

test('checkpoints create branches; fork resolves the checkpoint branch', () => {
  const events = [
    { type: 'user_message', ts: 1 },
    { type: 'session_checkpoint', ts: 2, payload: { label: 'cp1' } },
    { type: 'agent_text', ts: 3 },
    { type: 'agent_tool_start', ts: 4, payload: { checkpoint: true } },
    { type: 'agent_text', ts: 5 },
  ];
  const tl = buildTimeline({ events });
  assert.equal(tl.branches.length, 2);
  const cp1 = tl.nodes[1];
  assert.equal(cp1.id, tl.branches[0].from);
  const fork = tl.fork(cp1.id);
  assert.ok(fork);
  assert.equal(fork.branch.id, 'branch-1');
  assert.equal(fork.from, cp1.id);
  assert.equal(tl.fork('nope'), null);
});
