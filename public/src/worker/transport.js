/**
 * transport.js — Control + binary transport over a WebSocket (Phase 1 /
 * requirements A7, T1, T5).
 *
 * Owns the socket lifecycle for the UI: auto-reconnect with jittered
 * exponential backoff, a ping/pong heartbeat, inbound frame routing to a typed
 * event bus, and binary framing for high-bandwidth channels (browser
 * screencast, terminal bytes) via protocol/binary/frames.js.
 *
 * Pure module: the socket factory and timer callbacks are injected so the
 * reconnect/heartbeat logic is unit-testable without a browser.
 */
// Import the pure binary-frames module directly (not the protocol barrel) so
// the browser worker graph stays dependency-free — the barrel pulls in Zod,
// which is not servable statically and would break the worker.
import { buildBinaryFrame, parseBinaryFrame, isKnownChannel } from '../../../protocol/binary/frames.js';
import { createEventBus } from './eventBus.js';

const DEFAULT_OPTS = {
  baseBackoffMs: 500,
  maxBackoffMs: 15000,
  backoffFactor: 2,
  // App-level ping/pong heartbeat is opt-in. The harness gateway has no
  // ping/pong application protocol (it relies on ws-level pings), so enabling
  // this against it would falsely time out idle sockets. Set >0 to enable.
  heartbeatIntervalMs: 0,
  heartbeatTimeoutMs: 8000,
};

const PING = 'ping';
const PONG = 'pong';

export function createTransport({
  createSocket,
  onBinary = () => {},
  bus = createEventBus(),
  now = Date.now,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  ...opts
} = {}) {
  if (typeof createSocket !== 'function') {
    throw new TypeError('createTransport requires createSocket()');
  }
  const cfg = { ...DEFAULT_OPTS, ...opts };
  const events = bus;

  let socket = null;
  let manuallyClosed = false;
  let attempt = 0;
  let reconnectTimer = null;
  let hbTimer = null;
  let lastActivityAt = 0;
  let connected = false;

  function clearTimers() {
    if (reconnectTimer !== null) {
      clearTimeoutFn(reconnectTimer);
      reconnectTimer = null;
    }
    if (hbTimer !== null) {
      clearTimeoutFn(hbTimer);
      hbTimer = null;
    }
  }

  function handleOpen() {
    connected = true;
    attempt = 0;
    lastActivityAt = now();
    events.emit('connected');
    if (cfg.heartbeatIntervalMs > 0) scheduleHeartbeat();
  }

  function handleClose() {
    const wasConnected = connected;
    connected = false;
    clearTimers();
    if (wasConnected) events.emit('disconnected');
    if (!manuallyClosed) scheduleReconnect();
  }

  function handleError(err) {
    events.emit('error', err instanceof Error ? err : new Error(String(err)));
  }

  function handleMessage(data) {
    if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
      let frame;
      try {
        frame = parseBinaryFrame(new Uint8Array(data));
      } catch (err) {
        events.emit('error', err);
        return;
      }
      if (!isKnownChannel(frame.channelId)) {
        events.emit('error', new Error(`unknown binary channel ${frame.channelId}`));
        return;
      }
      onBinary(frame);
      return;
    }

    let msg;
    try {
      msg = JSON.parse(data);
    } catch {
      events.emit('error', new Error('malformed JSON frame'));
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === PING) {
      lastActivityAt = now();
      if (connected && socket && typeof socket.send === 'function') {
        socket.send(JSON.stringify({ type: PONG, payload: {} }));
      }
      return;
    }
    if (msg.type === PONG) {
      lastActivityAt = now();
      return;
    }
    events.emit(msg.type, msg.payload);
  }

  function scheduleReconnect() {
    const backoff = cfg.baseBackoffMs * Math.pow(cfg.backoffFactor, attempt);
    const capped = Math.min(backoff, cfg.maxBackoffMs);
    const delayMs = capped * (0.5 + Math.random() * 0.5);
    attempt += 1;
    events.emit('retry', { attempt, delayMs });
    reconnectTimer = setTimeoutFn(() => {
      reconnectTimer = null;
      open();
    }, delayMs);
  }

  function scheduleHeartbeat() {
    if (cfg.heartbeatIntervalMs <= 0) return;
    if (hbTimer !== null) clearTimeoutFn(hbTimer);
    hbTimer = setTimeoutFn(() => {
      if (!connected) return;
      if (socket && typeof socket.send === 'function' && now() - lastActivityAt >= cfg.heartbeatTimeoutMs) {
        socket.send(JSON.stringify({ type: PING, payload: {} }));
      }
      if (now() - lastActivityAt > cfg.heartbeatTimeoutMs) {
        events.emit('error', new Error('heartbeat timeout'));
        if (socket && typeof socket.close === 'function') socket.close();
        return;
      }
      scheduleHeartbeat();
    }, cfg.heartbeatIntervalMs);
  }

  function open() {
    if (socket) {
      try {
        socket.close();
      } catch {
        /* ignore */
      }
      socket = null;
    }
    manuallyClosed = false;
    const s = createSocket();
    if (!s || typeof s.addEventListener !== 'function') {
      throw new TypeError('createSocket() must return an object with addEventListener');
    }
    socket = s;
    s.addEventListener('open', handleOpen);
    s.addEventListener('close', handleClose);
    s.addEventListener('error', el => handleError(el));
    s.addEventListener('message', evt => handleMessage(evt.data));
    events.emit('connecting', { attempt });
  }

  function close() {
    manuallyClosed = true;
    clearTimers();
    if (socket) {
      try {
        socket.close();
      } catch {
        /* ignore */
      }
      socket = null;
    }
    connected = false;
    events.emit('closed');
  }

  function sendMessage(type, payload) {
    if (!connected || !socket || typeof socket.send !== 'function') return false;
    socket.send(JSON.stringify({ type, payload }));
    return true;
  }

  function sendBinary(channelId, sessionTabId, payload) {
    if (!connected || !socket || typeof socket.send !== 'function') return false;
    socket.send(buildBinaryFrame(channelId, sessionTabId, payload));
    return true;
  }

  function isConnected() {
    return connected;
  }

  return { events, open, close, sendMessage, sendBinary, isConnected };
}
