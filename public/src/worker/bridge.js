/**
 * bridge.js — Main-thread client for the transport worker.
 *
 * Proxies imperative commands (connect/close/send/sendBinary) to the worker
 * over postMessage with a request/response `ack` protocol, and fans inbound
 * worker events out onto a typed event bus (same bus shape as the worker).
 *
 * `workerFactory` is injected so the bridge is testable with a fake worker.
 *
 * Ready handshake: the worker posts `worker_ready` once its message handler is
 * live. Commands issued before that are buffered and flushed on ready, so a
 * slow-loading worker can never drop a command (no spurious timeouts).
 */
import { createEventBus } from './eventBus.js';

let seq = 0;

export function createWorkerBridge({ workerFactory, timeoutMs = 8000 } = {}) {
  if (typeof workerFactory !== 'function') {
    throw new TypeError('createWorkerBridge requires workerFactory()');
  }
  const worker = workerFactory();
  if (!worker || typeof worker.postMessage !== 'function') {
    throw new TypeError('workerFactory() must return a worker-like object');
  }

  const events = createEventBus();
  const pending = new Map();
  const queue = [];
  let ready = false;

  function flush() {
    for (const item of queue) {
      worker.postMessage(item.message, item.transfer ? [item.transfer] : undefined);
    }
    queue.length = 0;
  }

  worker.onmessage = evt => {
    const msg = evt.data;
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'worker_ready') {
      ready = true;
      flush();
      return;
    }

    if (msg.type === 'ack') {
      const p = pending.get(msg.cmdId);
      if (!p) return;
      pending.delete(msg.cmdId);
      clearTimeout(p.timer);
      if (msg.ok) p.resolve(null);
      else p.reject(new Error(msg.error || 'worker command failed'));
      return;
    }

    if (msg.kind === 'event') {
      events.emit(msg.type, msg.payload);
      return;
    }
    if (msg.kind === 'binary') {
      events.emit('__binary', msg.frame);
    }
  };

  function command(req, transfer) {
    const cmdId = ++seq;
    const message = { cmdId, ...req };
    const promise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(cmdId);
        reject(new Error('worker command timeout'));
      }, timeoutMs);
      pending.set(cmdId, { resolve, reject, timer });
    });

    if (ready) worker.postMessage(message, transfer ? [transfer] : undefined);
    else queue.push({ message, transfer: transfer || undefined });

    return promise;
  }

  return {
    events,
    connect: () => command({ type: 'connect' }),
    close: () => command({ type: 'close' }),
    send: (type, payload) => command({ type: 'send', msg: { type, payload } }),
    sendBinary: (channel, id, bytes) => {
      const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      return command({ type: 'send_binary', channel, id, data: arr }, arr.buffer);
    },
    dispose() {
      pending.forEach(p => {
        clearTimeout(p.timer);
        p.reject(new Error('bridge disposed'));
      });
      pending.clear();
      queue.length = 0;
      if (typeof worker.terminate === 'function') worker.terminate();
    },
  };
}
