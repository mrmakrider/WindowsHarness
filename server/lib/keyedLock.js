/**
 * keyedLock.js — Async, keyed, timeout-aware lock primitive.
 *
 * Hosted by the Neon P1-1 (MCP concurrency) work, but fully generic.
 *
 * Problem it solves: coarse global mutexes cause head-of-line blocking — a hung
 * operation (slow OAuth refresh, wedged stdio process) stalls every other
 * consumer. This primitive isolates serialization per key: operations for
 * different keys run concurrently; operations for the same key run one at a
 * time. An optional timeout guarantees a hung operation cannot hold a key's
 * lock forever — after the deadline the caller's promise rejects and the lock
 * is released so the next queued operation proceeds.
 */
export class KeyedLock {
  constructor() {
    /** @type {Map<string, Promise<unknown>>} */
    this.chains = new Map();
  }

  /**
   * Run `fn` exclusively for `key`.
   *
   * @template T
   * @param {string} key lock scope/serialization key
   * @param {() => Promise<T>} fn async work to run under the lock
   * @param {object} [opts]
   * @param {number} [opts.timeoutMs] if >0, reject after this many ms if the
   *   lock is acquired but `fn` fails to settle; the lock is released either way.
   * @returns {Promise<T>}
   */
  withLock(key, fn, { timeoutMs = 0 } = {}) {
    const prev = this.chains.get(key) || Promise.resolve();
    let next;

    const run = () => {
      if (timeoutMs <= 0) return Promise.resolve().then(fn);
      let timer;
      const timed = new Promise((_, reject) => {
        timer = setTimeout(() => {
          const e = new Error(`Lock '${key}' timed out after ${timeoutMs}ms`);
          e.code = 'LOCK_TIMEOUT';
          reject(e);
        }, timeoutMs);
        timer.unref?.();
      });
      return Promise.race([Promise.resolve().then(fn), timed]).finally(() => {
        if (timer) clearTimeout(timer);
      });
    };

    next = prev
      .then(run)
      .finally(() => {
        if (this.chains.get(key) === next) this.chains.delete(key);
      });

    this.chains.set(key, next);
    return next;
  }

  /** Drop any pending state for a key (does not abort running work). */
  clear(key) {
    this.chains.delete(key);
  }

  /** Number of keys currently tracked. */
  get size() {
    return this.chains.size;
  }
}
