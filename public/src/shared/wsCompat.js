/**
 * wsCompat.js — WebSocket-compatible shim over the worker transport bridge.
 *
 * Lets the legacy UI keep using its familiar `ws` surface (onopen/onclose/
 * onerror/onmessage, send(json), readyState, addEventListener) while the actual
 * socket lives in the transport worker. This is the T1.5b bridge: classic code
 * talks to the shim; the shim talks to bridge.send()/bridge.events.
 *
 * Lifecycle events (connected/disconnected/closed/error/retry/connecting) are
 * mapped to open/close/error; every other inbound event becomes a `message`
 * event with a JSON `{ type, payload }` data string.
 */
export const READY_STATE = Object.freeze({
  CONNECTING: 0,
  OPEN: 1,
  CLOSING: 2,
  CLOSED: 3,
});

const RESERVED = new Set(['connected', 'disconnected', 'closed', 'error', 'retry', 'connecting']);

export function createWsCompat({ bridge, url = '' } = {}) {
  if (!bridge || !bridge.events) {
    throw new TypeError('createWsCompat requires a bridge with .events');
  }

  const socket = {
    url,
    readyState: READY_STATE.CONNECTING,
    CONNECTING: READY_STATE.CONNECTING,
    OPEN: READY_STATE.OPEN,
    CLOSING: READY_STATE.CLOSING,
    CLOSED: READY_STATE.CLOSED,
    _handlers: { open: null, close: null, error: null, message: null },
    _listeners: new Map(),
    _unsubs: [],
  };

  function fire(name, arg) {
    if (typeof socket._handlers[name] === 'function') {
      try {
        socket._handlers[name](arg);
      } catch {
        /* handler errors must not break the loop */
      }
    }
    for (const fn of socket._listeners.get(name) || []) {
      try {
        fn(arg);
      } catch {
        /* ignore */
      }
    }
  }

  socket.addEventListener = (name, fn) => {
    if (!socket._listeners.has(name)) socket._listeners.set(name, new Set());
    socket._listeners.get(name).add(fn);
    return () => socket._listeners.get(name)?.delete(fn);
  };
  socket.removeEventListener = (name, fn) => {
    socket._listeners.get(name)?.delete(fn);
  };
  ['open', 'close', 'error', 'message'].forEach(name => {
    Object.defineProperty(socket, `on${name}`, {
      get: () => socket._handlers[name],
      set: fn => {
        socket._handlers[name] = typeof fn === 'function' ? fn : null;
      },
    });
  });

  const ev = bridge.events;
  socket._unsubs.push(
    ev.on('__all', (type, payload) => {
      if (type === 'connected') {
        socket.readyState = READY_STATE.OPEN;
        fire('open', {});
        return;
      }
      if (type === 'disconnected' || type === 'closed') {
        socket.readyState = READY_STATE.CLOSED;
        fire('close', {});
        return;
      }
      if (type === 'error') {
        fire('error', payload instanceof Error ? payload : new Error(String(payload)));
        return;
      }
      if (RESERVED.has(type)) return;
      fire('message', { data: JSON.stringify({ type, payload }) });
    }),
  );

  function guardPromise(promise) {
    if (promise && typeof promise.catch === 'function') {
      promise.catch(err => {
        if (err && (err.message === 'not connected' || err.message === 'bridge disposed')) return;
        fire('error', err instanceof Error ? err : new Error(String(err)));
      });
    }
  }

  socket.send = data => {
    if (socket.readyState !== READY_STATE.OPEN) return false;
    let msg;
    try {
      msg = JSON.parse(data);
    } catch {
      return false;
    }
    if (!msg || typeof msg.type !== 'string') return false;
    guardPromise(bridge.send(msg.type, msg.payload));
    return true;
  };

  socket.close = () => {
    if (socket.readyState === READY_STATE.OPEN) guardPromise(bridge.close());
    socket.readyState = READY_STATE.CLOSING;
  };
  socket.terminate = socket.close;

  // Open the transport channel.
  guardPromise(bridge.connect());

  return socket;
}
