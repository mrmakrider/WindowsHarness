/* global self, WebSocket, location */
/**
 * transport.worker.js — Dedicated Web Worker host for the transport core.
 *
 * Glue only: builds a browser WebSocket, hands it to the pure workerCore, and
 * bridges commands/results over self.onmessage/self.postMessage. The SharedWorker
 * variant is a thin wrapper that forwards the connected port to this same core.
 */
import { createWorkerCore } from './workerCore.js';

function defaultWsUrl() {
  try {
    const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${scheme}//${location.host}`;
  } catch {
    return 'ws://localhost:38888';
  }
}

const core = createWorkerCore({
  createSocket: () => new WebSocket(self.__HARNESS_WS_URL__ || defaultWsUrl()),
  post: msg => self.postMessage(msg),
});

self.onmessage = evt => {
  const reply = core.handleCommand(evt.data);
  if (reply) self.postMessage(reply);
};

// Signal readiness so the bridge can flush buffered commands (handshake).
self.postMessage({ type: 'worker_ready' });
