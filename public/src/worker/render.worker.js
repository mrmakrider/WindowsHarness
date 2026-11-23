/* global self */
/**
 * render.worker.js — Dedicated Web Worker host for off-thread markdown render
 * (Phase 2 · Slice 4). Glue only: wires the pure handler to onmessage/postMessage.
 */
import { createRenderHandler } from './renderCore.js';

const handler = createRenderHandler();

self.onmessage = evt => {
  handler(evt.data, msg => self.postMessage(msg));
};

// Signal readiness (mirrors transport.worker.js handshake).
self.postMessage({ type: 'worker_ready' });
