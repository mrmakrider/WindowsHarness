/**
 * eventBus.js — Typed pub/sub event bus (Phase 1 / requirement A4).
 *
 * Replaces the single giant `handleServerEvent` switch: features subscribe with
 * `bus.on(event, handler)` and the worker emits inbound server events onto the
 * bus keyed by their `type`. One handler throwing never breaks the others.
 */

export function createEventBus({ onError = () => {}, onEmit = () => {} } = {}) {
  const handlers = new Map();

  function on(type, fn) {
    if (typeof fn !== 'function') throw new TypeError('event handler must be a function');
    if (!handlers.has(type)) handlers.set(type, new Set());
    handlers.get(type).add(fn);
    return () => off(type, fn);
  }

  function once(type, fn) {
    let unsub;
    unsub = on(type, (...args) => {
      unsub();
      fn(...args);
    });
    return unsub;
  }

  function off(type, fn) {
    const set = handlers.get(type);
    if (set) set.delete(fn);
  }

  function removeAll(type) {
    if (type !== undefined) handlers.delete(type);
    else handlers.clear();
  }

  function emit(type, payload) {
    onEmit(type, payload);

    // Wildcard channel: listeners on '__all' receive every (type, payload).
    const all = handlers.get('__all');
    if (all) {
      for (const fn of [...all]) {
        try {
          fn(type, payload);
        } catch (err) {
          onError(err);
        }
      }
    }

    const set = handlers.get(type);
    if (!set) return false;
    for (const fn of [...set]) {
      try {
        fn(payload, type);
      } catch (err) {
        onError(err);
      }
    }
    return true;
  }

  function listenerCount(type) {
    return handlers.get(type) ? handlers.get(type).size : 0;
  }

  return { on, once, off, emit, removeAll, listenerCount };
}
