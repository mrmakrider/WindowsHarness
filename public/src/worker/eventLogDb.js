/**
 * eventLogDb.js — Append-only event log (Phase 1 / requirement T4).
 *
 * Persists sessions, streaming events, and checkpoints so cold boot can render
 * a cached session instantly and the run timeline can be replayed. Records are
 * immutable appends with auto-increment numeric ids (newest = highest id).
 *
 * Storage is abstracted behind a small backend interface (see backend/memory.js
 * and backend/indexeddb.js) so the logic is unit-testable in Node.
 */

export class EventLogDb {
  /**
   * @param {object} opts
   * @param {object} opts.backend  backend implementing open/add/get/values/remove/size/clear
   * @param {number} [opts.defaultLimit]
   */
  constructor({ backend, defaultLimit = 200 } = {}) {
    if (!backend) throw new TypeError('EventLogDb requires a backend');
    this.backend = backend;
    this.defaultLimit = defaultLimit;
  }

  async init() {
    await this.backend.open();
  }

  async append(collection, record) {
    return this.backend.add(collection, record);
  }

  async get(collection, id) {
    return this.backend.get(collection, id);
  }

  /** Newest-first page, optionally before an id (for pregination). */
  async latest(collection, { limit = this.defaultLimit, beforeId = Infinity } = {}) {
    const rows = await this.backend.values(collection);
    return rows
      .filter(r => r.id < beforeId)
      .sort((a, b) => b.id - a.id)
      .slice(0, limit)
      .map(row => row.data);
  }

  async all(collection, { limit = this.defaultLimit } = {}) {
    const rows = await this.backend.values(collection);
    return rows
      .sort((a, b) => b.id - a.id)
      .slice(0, limit)
      .map(row => row.data);
  }

  async where(collection, test, { limit = this.defaultLimit } = {}) {
    const rows = await this.backend.values(collection);
    return rows
      .filter(row => test(row.data))
      .sort((a, b) => b.id - a.id)
      .slice(0, limit)
      .map(row => row.data);
  }

  async count(collection) {
    return this.backend.size(collection);
  }

  async clear(collection) {
    return this.backend.clear(collection);
  }

  // ── typed conveniences ─────────────────────────────────────────────────────
  async pushSession(session) {
    return this.append('sessions', session);
  }
  async pushEvent(event) {
    return this.append('events', event);
  }
  async pushCheckpoint(checkpoint) {
    return this.append('checkpoints', checkpoint);
  }
  async sessions({ limit, beforeId } = {}) {
    return this.latest('sessions', { limit, beforeId });
  }
  async eventsForSession(sessionId, { limit, beforeId } = {}) {
    return this.where('events', e => e.sessionId === sessionId, { limit, beforeId });
  }
}

export function createEventLogDb(opts) {
  return new EventLogDb(opts);
}
