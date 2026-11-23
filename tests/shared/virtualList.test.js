import test from 'node:test';
import assert from 'node:assert/strict';

import { createVirtualList } from '../../public/src/shared/virtualList.js';

test('viewWindow at top renders first slice with overscan', () => {
  const vl = createVirtualList(); // itemHeight 24, overscan 4
  const w = vl.viewWindow({ total: 10000, scrollTop: 0, viewportHeight: 600 });
  // 600/24 = 25 visible (0..24); overscan 4 -> end exclusive 24+4+1 = 29
  assert.equal(w.start, 0);
  assert.equal(w.end, 29);
  assert.equal(w.count, 29);
  assert.equal(w.offsetY, 0);
});

test('window shifts and stays bounded when scrolled deep', () => {
  const vl = createVirtualList();
  const w = vl.viewWindow({ total: 10000, scrollTop: 2400, viewportHeight: 600 });
  // firstVisible 100, lastVisible ceil(3000/24)-1 = 124; start 96, end 124+4+1=129
  assert.equal(w.visibleStart, 100);
  assert.equal(w.start, 96);
  assert.equal(w.end, 129);
  assert.equal(w.count, 33);
  assert.equal(w.offsetY, 2304);
});

test('count is bounded regardless of total (10k items render ~30 nodes)', () => {
  const vl = createVirtualList();
  for (const total of [1000, 10000, 100000]) {
    const w = vl.viewWindow({ total, scrollTop: 0, viewportHeight: 600 });
    assert.ok(w.count <= 40, `count ${w.count} should stay bounded`);
    assert.ok(w.count >= 25);
  }
});

test('near-end clamps end to total', () => {
  const vl = createVirtualList();
  const w = vl.viewWindow({ total: 50, scrollTop: 99999, viewportHeight: 600 });
  assert.equal(w.end, 50);
  assert.equal(w.start, Math.max(0, 50 - 4 - 25));
});

test('estimateHeight scales with total', () => {
  const vl = createVirtualList();
  assert.equal(vl.estimateHeight(10000), 240000);
  assert.equal(vl.estimateHeight(0), 0);
});

test('rejects invalid config', () => {
  assert.throws(() => createVirtualList({ itemHeight: 0 }), TypeError);
  assert.throws(() => createVirtualList({ overscan: -1 }), TypeError);
});
