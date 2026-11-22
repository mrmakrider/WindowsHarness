import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import PersistentAgentMemory from '../server/memory.js';

function makeStore(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mem-test-'));
  return { mem: new PersistentAgentMemory(dir, opts), dir };
}

test('section filtering works for list and recall', () => {
  const { mem, dir } = makeStore();
  try {
    mem.add({ content: 'shared fact about project X', section: 'shared' });
    mem.add({ content: 'code convention: ESM everywhere', section: 'code' });
    mem.add({ content: 'chat preference: keep replies concise', section: 'chat' });

    const codeList = mem.list({ section: 'code' });
    assert.equal(codeList.length, 1);
    assert.equal(codeList[0].section, 'code');

    const chatRecall = mem.recall('tone', { section: 'chat' });
    assert.equal(chatRecall.results.length, 1);
    assert.equal(chatRecall.results[0].section, 'chat');

    const sharedRecall = mem.recall('project', { section: 'shared' });
    assert.equal(sharedRecall.results.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('maxEntries evicts lowest-importance entries first', () => {
  const { mem, dir } = makeStore({ maxEntries: 2 });
  try {
    mem.add({ content: 'low priority fact', importance: 1 });
    mem.add({ content: 'high priority fact', importance: 5 });
    mem.add({ content: 'medium priority fact', importance: 3 });

    assert.equal(mem.stats().total, 2);
    const items = mem.list();
    assert.ok(items.some(e => e.content.includes('high priority')));
    assert.equal(
      items.some(e => e.content.includes('low priority')),
      false,
    );

    // Raising the cap back to unlimited should not evict anything new.
    mem.setMaxEntries(0);
    mem.add({ content: 'another fact' });
    assert.equal(mem.stats().total, 3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('consolidate groups related entries, keeps originals restorable', () => {
  const { mem, dir } = makeStore();
  try {
    mem.add({ content: 'the company office is on main street downtown', tags: ['office'] });
    mem.add({ content: 'the office is in the city center on main street', tags: ['office'] });
    mem.add({ content: 'unrelated note about today weather', tags: ['weather'] });

    const res = mem.consolidate({ minSimilarity: 0.25 });
    assert.equal(res.originalsKept, true);
    assert.ok(res.digests.length >= 1);
    // Originals remain => total = originals + created digests.
    assert.equal(mem.stats().total, 3 + res.digests.length);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
