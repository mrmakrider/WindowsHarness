import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

import { computeNextRun, isDue, AutomationsScheduler } from '../server/lib/automations.js';

const BASE = new Date(2026, 0, 1, 10, 0, 0).getTime(); // 2026-01-01 10:00 local

test('computeNextRun: interval', () => {
  assert.equal(computeNextRun({ kind: 'interval', everyMs: 60000 }, BASE), BASE + 60000);
  assert.equal(computeNextRun({ kind: 'interval', everyMs: 0 }, BASE), null);
  assert.equal(computeNextRun({ kind: 'interval', everyMs: -5 }, BASE), null);
});

test('computeNextRun: daily', () => {
  // 09:30 is already past at 10:00 -> next occurrence is tomorrow
  assert.equal(
    computeNextRun({ kind: 'daily', at: '09:30' }, BASE),
    new Date(2026, 0, 2, 9, 30, 0).getTime(),
  );
  // 11:00 is later today -> same day
  assert.equal(
    computeNextRun({ kind: 'daily', at: '11:00' }, BASE),
    new Date(2026, 0, 1, 11, 0, 0).getTime(),
  );
  assert.equal(computeNextRun({ kind: 'daily', at: '25:99' }, BASE), null);
});

test('computeNextRun: once', () => {
  assert.equal(computeNextRun({ kind: 'once', at: new Date(BASE + 3600000).toISOString() }, BASE), BASE + 3600000);
  assert.equal(computeNextRun({ kind: 'once', at: new Date(BASE - 1000).toISOString() }, BASE), null);
});

test('isDue respects enabled and nextRunAt', () => {
  const now = BASE;
  assert.equal(isDue({ enabled: true, nextRunAt: now - 1 }, now), true);
  assert.equal(isDue({ enabled: false, nextRunAt: now - 1 }, now), false);
  assert.equal(isDue({ enabled: true, nextRunAt: null }, now), false);
  assert.equal(isDue({ enabled: true, nextRunAt: now + 1 }, now), false);
});

test('scheduler tick runs due automation once and disables once-schedule', async () => {
  const file = path.join(os.tmpdir(), `auto_test_${Date.now()}.json`);
  const sched = new AutomationsScheduler(file);
  const calls = [];
  sched.setHandler(async item => {
    calls.push(item.id);
  });

  const onceId = 'once_1';
  sched.items.push({
    id: onceId,
    name: 'once',
    prompt: 'do something',
    schedule: { kind: 'once', at: new Date(BASE - 1000).toISOString() },
    enabled: true,
    nextRunAt: BASE - 1000,
    lastRunAt: null,
    lastStatus: 'idle',
    lastError: null,
    sessionId: null,
    createdAt: BASE,
  });

  const intervalId = 'interval_1';
  sched.items.push({
    id: intervalId,
    name: 'interval',
    prompt: 'tick',
    schedule: { kind: 'interval', everyMs: 5000 },
    enabled: true,
    nextRunAt: BASE - 1,
    lastRunAt: null,
    lastStatus: 'idle',
    lastError: null,
    sessionId: null,
    createdAt: BASE,
  });

  const results = await sched.tick(BASE);
  assert.equal(results.length, 2);
  assert.deepEqual(calls.sort(), [intervalId, onceId].sort());

  const once = sched.items.find(a => a.id === onceId);
  const interval = sched.items.find(a => a.id === intervalId);
  assert.equal(once.lastStatus, 'ok');
  assert.equal(once.enabled, false); // once schedule completes
  assert.equal(once.nextRunAt, null);
  assert.equal(interval.lastStatus, 'ok');
  assert.equal(interval.nextRunAt, BASE + 5000); // now + everyMs

  sched.stop();
  try {
    fs.unlinkSync(file);
  } catch {}
});

test('scheduler records handler errors', async () => {
  const file = path.join(os.tmpdir(), `auto_test_err_${Date.now()}.json`);
  const sched = new AutomationsScheduler(file);
  sched.setHandler(async () => {
    throw new Error('boom');
  });
  sched.items.push({
    id: 'err_1',
    name: 'err',
    prompt: 'x',
    schedule: { kind: 'interval', everyMs: 5000 },
    enabled: true,
    nextRunAt: BASE - 1,
    lastRunAt: null,
    lastStatus: 'idle',
    lastError: null,
    sessionId: null,
    createdAt: BASE,
  });
  const results = await sched.tick(BASE);
  assert.equal(results[0].status, 'error');
  assert.equal(sched.items[0].lastError, 'boom');
  sched.stop();
  try {
    fs.unlinkSync(file);
  } catch {}
});
