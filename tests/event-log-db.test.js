import test from 'node:test';
import assert from 'node:assert/strict';

import { createEventLogDb } from '../public/src/worker/eventLogDb.js';
import { createMemoryBackend } from '../public/src/worker/backend/memory.js';

function makeDb(opts = {}) {
  const db = createEventLogDb({ backend: createMemoryBackend(), ...opts });
  return db;
}

test('append returns increasing auto-increment ids; get retrieves records', async () => {
  const db = makeDb();
  await db.init();
  const a = await db.append('events', { type: 'agent_text', delta: 'x' });
  const b = await db.append('events', { type: 'agent_text', delta: 'y' });
  assert.equal(typeof a, 'number');
  assert.equal(b, a + 1);
  const rec = await db.get('events', a);
  assert.equal(rec.delta, 'x');
  assert.equal(await db.get('events', 9999), null);
});

test('latest returns newest-first and honors limit + beforeId', async () => {
  const db = makeDb({ defaultLimit: 10 });
  await db.init();
  const ids = [];
  for (let i = 1; i <= 5; i++) ids.push(await db.append('events', { n: i }));
  const top3 = await db.latest('events', { limit: 3 });
  assert.deepEqual(
    top3.map(r => r.n),
    [5, 4, 3],
  );
  const before4 = await db.latest('events', { beforeId: ids[3] }); // before n=4
  assert.deepEqual(
    before4.map(r => r.n),
    [3, 2, 1],
  );
  const all = await db.all('events');
  assert.deepEqual(
    all.map(r => r.n),
    [5, 4, 3, 2, 1],
  );
});

test('defaultLimit applies when omitted', async () => {
  const db = makeDb({ defaultLimit: 2 });
  await db.init();
  for (let i = 1; i <= 4; i++) await db.append('events', { n: i });
  const top = await db.latest('events');
  assert.deepEqual(
    top.map(r => r.n),
    [4, 3],
  );
});

test('where filters by predicate, newest-first', async () => {
  const db = makeDb();
  await db.init();
  for (const sessionId of ['s1', 's1', 's2', 's1']) {
    await db.append('events', { sessionId, n: Math.random() });
  }
  const s1 = await db.eventsForSession('s1');
  assert.equal(s1.length, 3);
  for (const e of s1) assert.equal(e.sessionId, 's1');
});

test('count and clear', async () => {
  const db = makeDb();
  await db.init();
  await db.pushSession({ id: 's1', title: 't' });
  await db.pushSession({ id: 's2', title: 't2' });
  assert.equal(await db.count('sessions'), 2);
  await db.clear('sessions');
  assert.equal(await db.count('sessions'), 0);
});

test('typed conveniences push and read sessions', async () => {
  const db = makeDb();
  await db.init();
  await db.pushSession({ id: 's8', title: 'older' });
  await db.pushSession({ id: 's9', title: 'newest' });
  const sessions = await db.sessions();
  assert.equal(sessions.length, 2);
  assert.equal(sessions[0].id, 's9');
});

test('data persists across instances that share a backend', async () => {
  const backend = createMemoryBackend();
  const db1 = createEventLogDb({ backend });
  await db1.init();
  await db1.pushEvent({ type: 'agent_text', delta: 'hello' });

  const db2 = createEventLogDb({ backend });
  await db2.init();
  const events = await db2.all('events');
  assert.equal(events.length, 1);
  assert.equal(events[0].delta, 'hello');
});

test('constructor requires a backend', () => {
  assert.throws(() => createEventLogDb(), TypeError);
});
