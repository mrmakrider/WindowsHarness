/**
 * renderWorkerClient.js — Promise wrapper around the off-thread markdown render
 * worker (Phase 2 · Slice 4).
 *
 * Resolves the HTML string for a markdown source. If a worker cannot be
 * created or a render fails, it falls back to the main-thread renderer so the
 * feature never browns out.
 */
import { renderMarkdown } from './markdown.js';

let nextId = 1;

export function createRenderWorkerClient({ WorkerCtor = null, workerUrl = null, workerOptions = {} } = {}) {
  let worker = null;
  let ready = false;
  const pending = new Map();

  function startWorker() {
    if (!WorkerCtor || !workerUrl) return null;
    try {
      worker = new WorkerCtor(workerUrl, workerOptions);
    } catch {
      worker = null;
      return null;
    }
    worker.onmessage = evt => {
      const data = evt.data;
      if (data && data.type === 'worker_ready') {
        ready = true;
        return;
      }
      if (data && data.id && pending.has(data.id)) {
        const { resolve, reject } = pending.get(data.id);
        pending.delete(data.id);
        if (data.ok) resolve(data.html);
        else reject(new Error(data.error || 'render worker error'));
      }
    };
    worker.onerror = err => {
      // Fail current + future requests into the fallback.
      worker = null;
      for (const { reject } of pending.values()) reject(err);
      pending.clear();
    };
    return worker;
  }

  startWorker();

  function render(md) {
    if (worker && ready) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        try {
          worker.postMessage({ id, kind: 'render_markdown', text: md });
        } catch (error) {
          pending.delete(id);
          reject(error);
        }
      }).catch(() => renderMarkdown(md));
    }
    return Promise.resolve(renderMarkdown(md));
  }

  function dispose() {
    if (worker) {
      try {
        worker.terminate && worker.terminate();
      } catch {}
      worker = null;
    }
    pending.clear();
  }

  return {
    render,
    dispose,
    get ready() {
      return ready;
    },
  };
}
