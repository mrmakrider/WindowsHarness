import test from 'node:test';
import assert from 'node:assert/strict';

import { createPresenceStore } from '../../public/src/shared/presence.js';

test('join/leave tracks active viewers', () => {
  const p = createPresenceStore();
  p.joinViewer('a', { name: 'Alice' });
  p.joinViewer('b', { name: 'Bob' });
  assert.equal(p.listViewers().length, 2);
  assert.equal(p.leaveViewer('a'), true);
  assert.equal(p.listViewers().length, 1);
});

test('cursor/selection updates are last-writer-wins', () => {
  const p = createPresenceStore();
  p.joinViewer('a');
  p.updateCursor('a', { x: 1 }, 5);
  p.updateCursor('a', { x: 2 }, 3); // older -> ignored
  const v = p.listViewers().find(x => x.id === 'a');
  assert.deepEqual(v.cursor, { x: 1 });
});

test('follow mode prevents self-follow and tracks the graph', () => {
  const p = createPresenceStore();
  assert.equal(p.setFollow('a', 'a'), false);
  assert.equal(p.setFollow('a', 'b'), true);
  assert.deepEqual(p.followGraph(), { a: 'b' });
  assert.equal(p.unsetFollow('a'), true);
  assert.deepEqual(p.followGraph(), {});
});
