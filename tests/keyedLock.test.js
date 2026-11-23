import { test } from 'node:test';
import assert from 'node:assert';
import { KeyedLock } from '../server/lib/keyedLock.js';

test('same-key operations serialize (run one at a time)', async () => {
  const lock = new KeyedLock();
  const order = [];
  const mk = (id, delay) => () =>
    new Promise(res => {
      order.push(`start:${id}`);
      setTimeout(() => {
        order.push(`end:${id}`);
        res();
      }, delay);
    });

  await Promise.all([lock.withLock('k', mk('a', 30)), lock.withLock('k', mk('b', 5))]);

  assert.deepEqual(order, ['start:a', 'end:a', 'start:b', 'end:b']);
});

test('different keys run concurrently', async () => {
  const lock = new KeyedLock();
  const order = [];
  const mk = (id, delay) => () =>
    new Promise(res => {
      order.push(`start:${id}`);
      setTimeout(() => {
        order.push(`end:${id}`);
        res();
      }, delay);
    });

  await Promise.all([lock.withLock('k1', mk('a', 30)), lock.withLock('k2', mk('b', 5))]);

  assert.deepEqual(order, ['start:a', 'start:b', 'end:b', 'end:a']);
});

test('hung operation times out, rejects, and releases the lock for the next op', async () => {
  const lock = new KeyedLock();
  const hung = () => new Promise(() => {}); // never settles

  const first = lock.withLock('k', hung, { timeoutMs: 40 });
  await assert.rejects(first, /timed out/);

  // After the timeout, the lock is released: a fresh op runs to completion.
  const second = lock.withLock('k', () => Promise.resolve('done'), { timeoutMs: 200 });
  assert.equal(await second, 'done');
});

test('short operations complete within generous timeout', async () => {
  const lock = new KeyedLock();
  const value = await lock.withLock(
    'k',
    () => new Promise(res => setTimeout(() => res(42), 10)),
    { timeoutMs: 1000 },
  );
  assert.equal(value, 42);
});

test('clear() drops tracked state without aborting running work', async () => {
  const lock = new KeyedLock();
  const p = lock.withLock('k', () => Promise.resolve('ran'));
  lock.clear('k');
  assert.equal(lock.size, 0);
  assert.equal(await p, 'ran');
});
