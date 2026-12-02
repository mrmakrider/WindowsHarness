/**
 * studioJobQueue.js — Persistent, self-executing generation job queue for the
 * Media Studio.
 *
 * Replaces the earlier inert in-memory queue with a real worker:
 *   - jobs are persisted to disk (survive server restarts),
 *   - a background pump executes jobs sequentially by driving the same
 *     generation engine used by /api/generate-image|video
 *     (scripts/generate-image.mjs),
 *   - job lifecycle advances queued -> running -> done | error | cancelled,
 *     with coarse progress + captured result metadata,
 *   - cancel() supportively kills an in-flight run; start()/stop() manage the
 *     worker loop.
 *
 * The executor is injectable so unit tests can exercise lifecycle/persistence
 * without hitting the network or spawning children.
 */
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';

const MAX_STORED_JOBS = 200;
const DEFAULT_IMAGE_TIMEOUT_MS = 6 * 60 * 1000; // 6 min
const DEFAULT_VIDEO_TIMEOUT_MS = 12 * 60 * 1000; // 12 min

function makeId() {
  return `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function nowIso() {
  return new Date().toISOString();
}

function clamp(n, lo, hi) {
  const num = Number(n);
  if (!Number.isFinite(num)) return lo;
  return Math.min(hi, Math.max(lo, Math.round(num)));
}

/** Build CLI args for scripts/generate-image.mjs from a stored job. */
export function buildScriptArgs(job) {
  const o = job?.options || {};
  const prompt = String(job?.prompt || '').trim();
  const args = ['--prompt', prompt.slice(0, 4000)];
  const provider = o.provider || job?.provider || '';
  const model = o.model || job?.model || '';

  if (job?.kind === 'video') {
    args.push('--video');
    if (provider) args.push('--vmodel', String(provider));
    if (o.durationSeconds) args.push('--duration', String(o.durationSeconds));
    if (o.resolution) args.push('--resolution', String(o.resolution));
    if (o.fps) args.push('--fps', String(o.fps));
    if (o.motionBucket !== undefined && o.motionBucket !== null) args.push('--motionBucket', String(o.motionBucket));
  } else {
    if (provider) args.push('--provider', String(provider));
    if (model) args.push('--model', String(model));
    if (o.width) args.push('--width', String(o.width));
    if (o.height) args.push('--height', String(o.height));
    if (o.seed !== undefined && o.seed !== null && Number(o.seed) !== -1) args.push('--seed', String(o.seed));
    if (o.steps) args.push('--steps', String(o.steps));
    if (o.cfgScale) args.push('--cfgScale', String(o.cfgScale));
    if (o.sampler) args.push('--sampler', String(o.sampler));
    if (o.negativePrompt || job?.negativePrompt) args.push('--negativePrompt', String(o.negativePrompt || job.negativePrompt).slice(0, 2000));
    if (o.format) args.push('--format', String(o.format));
    if (o.enhance === false) args.push('--enhance', 'false');
  }
  if (o.out) args.push('--out', String(o.out));
  return args;
}

/**
 * Default executor: spawn scripts/generate-image.mjs and parse its final JSON.
 * Abortable via the signal passed by the queue worker.
 */
export function createScriptExecutor({ scriptPath, cwd } = {}) {
  return (job, { signal } = {}) =>
    new Promise((resolve, reject) => {
      const script = scriptPath || path.join(process.cwd(), 'scripts', 'generate-image.mjs');
      const args = buildScriptArgs(job);
      const timeoutMs =
        job?.kind === 'video' ? DEFAULT_VIDEO_TIMEOUT_MS : DEFAULT_IMAGE_TIMEOUT_MS;

      let timer;
      const child = spawn(process.execPath, [script, ...args], {
        cwd: cwd || process.cwd(),
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env },
      });

      let stdout = '';
      let stderr = '';
      let settled = false;

      const finish = (err, result) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        if (signal && typeof signal.removeEventListener === 'function') {
          signal.removeEventListener('abort', onAbort);
        }
        if (err) reject(err);
        else resolve(result);
      };

      const onAbort = () => {
        try {
          child.kill('SIGTERM');
        } catch {}
        setTimeout(() => {
          try { child.kill('SIGKILL'); } catch {}
        }, 2500);
        finish(new Error('Generation cancelled'));
      };

      if (signal) {
        if (signal.aborted) return onAbort();
        signal.addEventListener('abort', onAbort, { once: true });
      }

      timer = setTimeout(() => {
        try { child.kill('SIGTERM'); } catch {}
        setTimeout(() => {
          try { child.kill('SIGKILL'); } catch {}
        }, 2500);
        finish(new Error(`Generation timed out after ${Math.round(timeoutMs / 60000)} min`));
      }, timeoutMs);

      child.stdout.on('data', d => (stdout += d));
      child.stderr.on('data', d => (stderr += d));

      child.on('error', err => finish(err));

      child.on('close', code => {
        if (settled) return;
        const body = stdout.trim();
        let parsed = null;
        if (body) {
          try {
            const start = body.indexOf('{');
            if (start >= 0) parsed = JSON.parse(body.slice(start));
          } catch {}
        }
        if (parsed && parsed.ok !== false) {
          finish(null, parsed);
          return;
        }
        const msg =
          (parsed && parsed.error) ||
          (stderr.trim() ? stderr.trim().split('\n').pop() : '') ||
          `generation script exited with code ${code}`;
        finish(new Error(String(msg)));
      });
    });
}

/**
 * Create a Studio job queue instance.
 *
 * @param {object} opts
 * @param {string} opts.dataDir            directory that holds studio-jobs.json
 * @param {string} [opts.workspaceRoot]    workspace root (defaults to dataDir parent)
 * @param {function} [opts.executor]        async (job, {signal}) => result
 * @param {number} [opts.maxStoredJobs]     prune threshold for completed jobs
 */
export function createStudioJobQueue({ dataDir, workspaceRoot, executor, maxStoredJobs = MAX_STORED_JOBS } = {}) {
  const dir = dataDir || path.join(process.cwd(), '.harness-data');
  const root = workspaceRoot || path.dirname(dir);
  const file = path.join(dir, 'studio-jobs.json');

  const jobs = new Map();
  let pumping = false;
  let activeAbort = null;
  let activeJobId = null;
  let stopped = false;

  const runner = executor || createScriptExecutor({ cwd: root });

  function load() {
    try {
      if (!fs.existsSync(file)) return;
      const arr = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!Array.isArray(arr)) return;
      for (const raw of arr) {
        if (!raw || !raw.id) continue;
        // A crash/restart never leaves a job "running": requeue it.
        if (raw.status === 'running') {
          raw.status = 'queued';
          raw.progress = 0;
          raw.startedAt = undefined;
          raw.error = null;
        }
        jobs.set(raw.id, raw);
      }
    } catch {}
  }

  function persist() {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const arr = [...jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      fs.writeFileSync(file, JSON.stringify(arr, null, 2), 'utf8');
    } catch {}
  }

  function prune() {
    const completed = [...jobs.values()]
      .filter(j => ['done', 'error', 'cancelled'].includes(j.status))
      .sort((a, b) => (b.finishedAt || b.updatedAt).localeCompare(a.finishedAt || a.updatedAt));
    for (const j of completed.slice(maxStoredJobs)) jobs.delete(j.id);
  }

  function publicJob(j) {
    const { options, ...rest } = j;
    return rest;
  }

  function add(input) {
    const prompt = String(input?.prompt || '').trim();
    const kind = String(input?.kind || 'image');
    if (!prompt) throw new Error('Job prompt is required');
    if (kind !== 'image' && kind !== 'video') {
      throw new Error('Studio queue supports image and video jobs; audio plays live in the Studio');
    }
    const now = nowIso();
    const id = makeId();
    const job = {
      id,
      kind,
      prompt: prompt.slice(0, 12000),
      negativePrompt: String(input?.negativePrompt || '').slice(0, 4000),
      provider: String(input?.provider || 'auto'),
      model: String(input?.model || ''),
      options: { ...(input?.options || {}) },
      status: 'queued',
      progress: 0,
      createdAt: now,
      updatedAt: now,
      startedAt: undefined,
      finishedAt: undefined,
      result: null,
      error: null,
      cancelled: false,
    };
    jobs.set(id, job);
    persist();
    queueMicrotask(() => pump());
    return publicJob(job);
  }

  function get(id) {
    const j = jobs.get(String(id));
    return j ? publicJob(j) : null;
  }

  function list() {
    return [...jobs.values()]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(publicJob);
  }

  function remove(id) {
    const j = jobs.get(String(id));
    if (!j) return { ok: false, error: 'Job not found' };
    if (j.status === 'running') return { ok: false, error: 'Running jobs cannot be removed — cancel them first' };
    jobs.delete(j.id);
    persist();
    return { ok: true, removed: j.id };
  }

  function cancel(id) {
    const j = jobs.get(String(id));
    if (!j) return { ok: false, error: 'Job not found' };
    const now = nowIso();
    if (j.status === 'queued') {
      j.status = 'cancelled';
      j.cancelled = true;
      j.progress = 100;
      j.finishedAt = now;
      j.updatedAt = now;
      persist();
      return { ok: true, job: publicJob(j) };
    }
    if (j.status === 'running') {
      j.cancelled = true;
      j.updatedAt = now;
      persist();
      if (activeAbort) {
        try { activeAbort.abort(); } catch {}
      }
      return { ok: true, job: publicJob(j), cancelRequested: true };
    }
    return { ok: false, error: `Cannot cancel a ${j.status} job` };
  }

  async function runJob(job) {
    job.status = 'running';
    job.startedAt = nowIso();
    job.progress = 12;
    job.error = null;
    job.cancelled = false;
    persist();

    const abort = new AbortController();
    activeAbort = abort;
    activeJobId = job.id;

    try {
      const result = await runner(job, { signal: abort.signal });
      if (job.cancelled) {
        job.status = 'cancelled';
        job.progress = 100;
        job.finishedAt = nowIso();
        job.updatedAt = nowIso();
        persist();
        return;
      }
      job.result = result && typeof result === 'object' ? result : { ok: true };
      job.status = 'done';
      job.progress = 100;
      job.finishedAt = nowIso();
      job.updatedAt = nowIso();
      persist();
    } catch (err) {
      job.progress = clamp(job.progress, 12, 90);
      job.finishedAt = nowIso();
      job.updatedAt = nowIso();
      if (job.cancelled) {
        job.status = 'cancelled';
      } else {
        job.status = 'error';
        job.error = String(err?.message || err);
      }
      persist();
    } finally {
      if (activeJobId === job.id) {
        activeJobId = null;
        activeAbort = null;
      }
    }
  }

  async function pump() {
    if (pumping || stopped) return;
    pumping = true;
    try {
      // Drain sequentially; requeued jobs from a restart run first.
      while (!stopped) {
        const next = [...jobs.values()].find(j => j.status === 'queued' && !j.cancelled);
        if (!next) break;
        await runJob(next);
        prune();
      }
    } finally {
      pumping = false;
    }
  }

  function start() {
    stopped = false;
    queueMicrotask(() => pump());
    return this;
  }

  function stop() {
    stopped = true;
    if (activeAbort) {
      try { activeAbort.abort(); } catch {}
    }
    return this;
  }

  load();

  return { add, get, list, remove, cancel, start, stop, _file: file };
}
