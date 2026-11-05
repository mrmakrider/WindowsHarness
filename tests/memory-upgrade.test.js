import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import PersistentAgentMemory from '../server/memory.js';

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'mem-upgrade-'));
}

test('add/recall/list support sections', () => {
  const m = new PersistentAgentMemory(tmpDir());
  m.add({ content: 'Chat convention: keep answers concise', section: 'chat' });
  m.add({ content: 'Code convention: ESM everywhere', section: 'code' });
  m.add({ content: 'User prefers dark theme', section: 'shared' });

  const chatRecall = m.recall('convention', { section: 'chat' });
  assert.equal(chatRecall.results.length, 1);
  assert.equal(chatRecall.results[0].section, 'chat');

  const allList = m.list({});
  assert.equal(allList.length, 3);

  const sharedList = m.list({ section: 'shared' });
  assert.equal(sharedList.length, 1);
  assert.equal(sharedList[0].section, 'shared');

  const stats = m.stats();
  assert.equal(stats.bySection.chat, 1);
  assert.equal(stats.bySection.code, 1);
  assert.equal(stats.bySection.shared, 1);
});

test('configurable max entries evicts lowest importance first', () => {
  const m = new PersistentAgentMemory(tmpDir(), { maxEntries: 3 });
  m.add({ content: 'low', importance: 1 });
  m.add({ content: 'mid', importance: 2 });
  m.add({ content: 'high', importance: 3 });
  m.add({ content: 'crit', importance: 5 });
  m.add({ content: 'important', importance: 4 });
  assert.equal(m.stats().total, 3);
  const contents = m.list({}).map((e) => e.content);
  assert.ok(contents.includes('crit'));
  assert.ok(contents.includes('important'));
  assert.ok(contents.includes('high'));
  assert.ok(!contents.includes('low'));
  assert.ok(!contents.includes('mid'));
});

test('consolidate groups related entries and keeps originals', () => {
  const m = new PersistentAgentMemory(tmpDir());
  m.add({ content: 'The fast red fox jumps over the lazy dog', tags: ['animal'] });
  m.add({ content: 'A red fox runs quickly through the forest', tags: ['animal'] });
  m.add({ content: 'Green trees grow tall in the summer', tags: ['nature'] });

  const before = m.stats().total; // 3
  const res = m.consolidate({ minSimilarity: 0.3 });
  assert.ok(res.digests.length >= 1);
  assert.equal(res.originalsKept, true);
  // digests added to the store
  assert.ok(m.stats().total > before);
  // originals still present
  const contents = m.list({}).map((e) => e.content);
  assert.ok(contents.includes('The fast red fox jumps over the lazy dog'));
  assert.ok(contents.includes('Green trees grow tall in the summer'));
});
