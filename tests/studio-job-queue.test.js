import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createStudioJobQueue, buildScriptArgs } from '../server/lib/studioJobQueue.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const tick = () => sleep(5);

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'wh-jobqueue-'));
}

function fakeExecutor({ gate, calls, failPrompt } = {}) {
  const state = { calls: calls || [], gate: gate || null };
  return async job => {
    state.calls.push(job.id);
    if (gate && job.prompt.includes('block')) await gate.promise;
    if (failPrompt && job.prompt.includes(failPrompt)) throw new Error('simulated provider failure');
    return {
      ok: true,
      kind: job.kind,
      file: 'generated-images/result.png',
      abs: `/tmp/${job.id}.png`,
      provider: job.provider || 'pollinations',
      model: job.model || 'flux',
      seed: 7,
      width: 1024,
      height: 1024,
    };
  };
}

test('buildScriptArgs emits image/video CLI args from a job', () => {
  const imageArgs = buildScriptArgs({
    kind: 'image',
    prompt: 'A red apple',
    provider: 'pollinations',
    model: 'flux',
    negativePrompt: 'blurry',
    options: { width: 768, height: 512, seed: 42, steps: 30, cfgScale: 7, sampler: 'euler', format: 'png', enhance: false },
  });
  assert.ok(imageArgs.includes('--provider'));
  assert.ok(imageArgs.includes('pollinations'));
  assert.ok(imageArgs.includes('--seed'));
  assert.ok(imageArgs.includes('42'));
  assert.ok(imageArgs.includes('--negativePrompt'));
  assert.ok(imageArgs.includes('--enhance'));
  assert.ok(imageArgs.includes('false'));

  const videoArgs = buildScriptArgs({
    kind: 'video',
    prompt: 'Neon city',
    provider: 'gemini',
    options: { durationSeconds: 5, resolution: '720p', fps: 24, motionBucket: 127 },
  });
  assert.ok(videoArgs.includes('--video'));
  assert.ok(videoArgs.includes('--vmodel'));
  assert.ok(videoArgs.includes('gemini'));
  assert.ok(videoArgs.includes('--duration'));
});

test('queue validates input and only accepts image/video jobs', () => {
  const dir = tmpDir();
  const q = createStudioJobQueue({ dataDir: dir, executor: fakeExecutor() });
  assert.throws(() => q.add({}), /prompt is required/);
  assert.throws(() => q.add({ prompt: 'hi', kind: 'audio' }), /image and video/);
  const job = q.add({ prompt: 'A teapot', kind: 'image', provider: 'pollinations' });
  assert.equal(job.status, 'queued');
  assert.equal(job.kind, 'image');
  assert.ok(job.id.startsWith('job_'));
  q.stop();
});

test('worker executes jobs and records results (lifecycle)', async () => {
  const dir = tmpDir();
  const q = createStudioJobQueue({ dataDir: dir, executor: fakeExecutor() });
  const job = q.add({ prompt: 'A teapot', kind: 'image', provider: 'pollinations', model: 'flux', options: { width: 768, height: 512 } });
  await sleep(40);
  const after = q.get(job.id);
  assert.equal(after.status, 'done');
  assert.equal(after.progress, 100);
  assert.ok(after.finishedAt);
  assert.equal(after.result.file, 'generated-images/result.png');
  assert.equal(after.result.provider, 'pollinations');
  q.stop();
});

test('worker records failures and surfaces the error', async () => {
  const dir = tmpDir();
  const q = createStudioJobQueue({ dataDir: dir, executor: fakeExecutor({ failPrompt: 'boom' }) });
  const job = q.add({ prompt: 'boom scenario', kind: 'image' });
  await sleep(40);
  const after = q.get(job.id);
  assert.equal(after.status, 'error');
  assert.match(after.error, /simulated provider failure/);
  q.stop();
});

test('queue persists jobs to disk and survives restart', async () => {
  const dir = tmpDir();
  const q1 = createStudioJobQueue({ dataDir: dir, executor: fakeExecutor() });
  const done = q1.add({ prompt: 'Persistence check', kind: 'image' });
  await sleep(40);
  assert.equal(q1.get(done.id).status, 'done');
  q1.stop();

  const q2 = createStudioJobQueue({ dataDir: dir, executor: fakeExecutor() });
  const reloaded = q2.get(done.id);
  assert.ok(reloaded);
  assert.equal(reloaded.status, 'done');
  assert.equal(reloaded.prompt, 'Persistence check');
  q2.stop();
});

test('in-flight running jobs are requeued after a restart', async () => {
  const dir = tmpDir();
  // Simulate a crash: write a persisted file with a "running" job.
  const id = 'job_crash_1';
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'studio-jobs.json'),
    JSON.stringify([{ id, kind: 'image', prompt: 'Crash job', provider: 'auto', status: 'running', progress: 40, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }]),
    'utf8'
  );
  const q = createStudioJobQueue({ dataDir: dir, executor: fakeExecutor() });
  const reloaded = q.get(id);
  assert.equal(reloaded.status, 'queued');
  assert.equal(reloaded.progress, 0);
  q.stop();
});

test('cancel stops a queued job and a running job', async () => {
  const dir = tmpDir();
  let releaseGate;
  const gate = { promise: new Promise(r => { releaseGate = r; }) };
  const q = createStudioJobQueue({ dataDir: dir, executor: fakeExecutor({ gate }) });

  const blocked = q.add({ prompt: 'block me', kind: 'image' });
  await tick();
  assert.equal(q.get(blocked.id).status, 'running');

  const waiting = q.add({ prompt: 'stay queued', kind: 'image' });
  await tick();
  assert.equal(q.get(waiting.id).status, 'queued');

  const cancelQueued = q.cancel(waiting.id);
  assert.equal(cancelQueued.ok, true);
  assert.equal(q.get(waiting.id).status, 'cancelled');

  const cancelRunning = q.cancel(blocked.id);
  assert.equal(cancelRunning.ok, true);
  assert.equal(cancelRunning.cancelRequested, true);

  releaseGate();
  await sleep(40);
  assert.equal(q.get(blocked.id).status, 'cancelled');
  q.stop();
});

test('remove only allows non-running jobs; running removal is rejected', async () => {
  const dir = tmpDir();
  let releaseGate;
  const gate = { promise: new Promise(r => { releaseGate = r; }) };
  const q = createStudioJobQueue({ dataDir: dir, executor: fakeExecutor({ gate }) });

  const blocked = q.add({ prompt: 'block me', kind: 'image' });
  await tick();
  const removeRunning = q.remove(blocked.id);
  assert.equal(removeRunning.ok, false);
  assert.match(removeRunning.error, /cancel/);

  releaseGate();
  await sleep(40);
  const removed = q.remove(blocked.id);
  assert.equal(removed.ok, true);
  assert.equal(removed.removed, blocked.id);
  assert.equal(q.get(blocked.id), null);
  q.stop();
});
