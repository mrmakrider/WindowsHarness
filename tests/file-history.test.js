import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FileHistory } from '../server/lib/fileHistory.js';

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'wh-filehist-'));
}

test('FileHistory: records writes and lists snapshots newest-first', async () => {
  const dir = tmpDir();
  const fh = new FileHistory({ dataDir: dir });
  const file = path.join(dir, 'sub', 'f.txt');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'one', 'utf8');

  await fh.record(file, Buffer.from('one', 'utf8')); // before
  await fh.record(file, Buffer.from('two', 'utf8')); // after

  const list = await fh.list(file);
  assert.equal(list.length, 2);
  assert.equal(list[0].size, 3); // 'two'
  assert.equal(list[1].size, 3); // 'one'
  assert.ok(list[0].sha !== list[1].sha);
});

test('FileHistory: restore to a prior snapshot rewrites content', async () => {
  const dir = tmpDir();
  const fh = new FileHistory({ dataDir: dir });
  const file = path.join(dir, 'f.txt');
  fs.writeFileSync(file, 'one', 'utf8');

  await fh.record(file, Buffer.from('one'));
  await fh.record(file, Buffer.from('two'));
  await fh.record(file, Buffer.from('three'));

  const first = await fh.list(file);
  const oneEntry = first.find((e) => e.size === 3 && e.ts === first[2].ts);
  const restore = await fh.restore(file, { ts: oneEntry.ts });
  assert.equal(restore.success, true);
  assert.equal(fs.readFileSync(file, 'utf8'), 'one');
});

test('FileHistory: restore to an unknown snapshot fails cleanly', async () => {
  const dir = tmpDir();
  const fh = new FileHistory({ dataDir: dir });
  const file = path.join(dir, 'f.txt');
  fs.writeFileSync(file, 'one');
  await fh.record(file, Buffer.from('one'));

  const res = await fh.restore(file, { sha: 'deadbeef' });
  assert.equal(res.success, false);
  assert.match(res.error, /no snapshot/i);
});

test('FileHistory: persists across instances (survives restart)', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'f.txt');
  fs.writeFileSync(file, 'one');

  const fh1 = new FileHistory({ dataDir: dir });
  await fh1.record(file, Buffer.from('one'));

  const fh2 = new FileHistory({ dataDir: dir });
  const list = await fh2.list(file);
  assert.equal(list.length, 1);
  assert.ok(list[0].sha);
});

test('FileHistory: bounded per file', async () => {
  const dir = tmpDir();
  const fh = new FileHistory({ dataDir: dir, maxPerFile: 3 });
  const file = path.join(dir, 'f.txt');
  fs.writeFileSync(file, '0');
  for (let i = 0; i < 6; i++) await fh.record(file, Buffer.from(String(i)));
  const list = await fh.list(file);
  assert.equal(list.length, 3);
});
