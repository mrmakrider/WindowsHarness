import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import BookmarkStore from '../server/lib/bookmarks.js';

function makeStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bookmark-test-'));
  return { store: new BookmarkStore(dir), dir };
}

test('add/list/remove bookmarks', () => {
  const { store, dir } = makeStore();
  try {
    const a = store.add({ text: 'Hello world answer', conversationId: 'c1' });
    assert.equal(a.success, true);
    assert.equal(a.bookmark.id, 1);
    const b = store.add({ text: 'Second answer', source: 'code' });
    assert.equal(b.bookmark.id, 2);

    const list = store.list();
    assert.equal(list.length, 2);
    assert.equal(list[0].text, 'Second answer'); // most recent first

    const removed = store.remove(1);
    assert.equal(removed.success, true);
    assert.equal(store.list().length, 1);
    assert.equal(store.remove(999).success, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rejects empty bookmark text', () => {
  const { store, dir } = makeStore();
  try {
    const r = store.add({ text: '   ' });
    assert.ok(r.error);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
