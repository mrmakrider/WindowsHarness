import test from 'node:test';
import assert from 'node:assert/strict';

import { createWidgetRegistry } from '../../public/src/shared/widgetRegistry.js';

test('register requires id and name', () => {
  const reg = createWidgetRegistry();
  assert.throws(() => reg.register({ name: 'x' }), TypeError);
  assert.throws(() => reg.register({ id: '1' }), TypeError);
  reg.register({ id: 'w1', name: 'Widget One' });
  assert.equal(reg.count(), 1);
});

test('get/unregister/list round-trip with defaults', () => {
  const reg = createWidgetRegistry();
  reg.register({ id: 'w1', name: 'Widget One', tags: ['dash'], version: '2.0.0' });
  const w = reg.get('w1');
  assert.equal(w.name, 'Widget One');
  assert.equal(w.version, '2.0.0');
  assert.deepEqual(w.tags, ['dash']);
  assert.equal(reg.unregister('w1'), true);
  assert.equal(reg.get('w1'), null);
});

test('search filters by tag or name (case-insensitive)', () => {
  const reg = createWidgetRegistry();
  reg.register({ id: 'w1', name: 'Cost Dashboard', tags: ['analytics'] });
  reg.register({ id: 'w2', name: 'TDD Prompt', tags: ['skill'] });
  assert.equal(reg.search('analytics').length, 1);
  assert.equal(reg.search('cost').length, 1);
  assert.equal(reg.search('SKILL').length, 1);
  assert.equal(reg.search('nope').length, 0);
  assert.equal(reg.search('').length, 2);
});
