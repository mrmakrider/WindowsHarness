/**
 * index.js — Compatibility entrypoint shim.
 *
 * The actual server bootstrap now lives in server/main.js (see the Neon
 * P0-1 decomposition: server/app.js holds the Express factory, server/main.js
 * is the process entrypoint, server/ws/* holds the WebSocket gateway).
 * This shim keeps `node server/index.js` (and older package.json scripts)
 * working unchanged.
 */
import './main.js';
