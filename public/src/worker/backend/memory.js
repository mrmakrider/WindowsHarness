/**
 * memory.js — In-memory backend for EventLogDb.
 *
 * Used for unit tests and as a fallback when IndexedDB is unavailable. Records
 * are stored with a monotonically increasing numeric `id` (auto-increment),
 * mirroring the IndexedDB `autoIncrement` keyPath so `beforeId` pagination
 * semantics match across backends.
 */
export function createMemoryBackend() {
  const stores = new Map();
  let counter = 0;

  function coll(name) {
    if (!stores.has(name)) stores.set(name, []);
    return stores.get(name);
  }

  return {
    name: 'memory',
    async open() {},

    async add(collection, record) {
      const id = ++counter;
      // Store the record under `data` so a record's own `id`/`seq` fields can
      // never collide with the internal auto-increment id used for pagination.
      coll(collection).push({ id, data: record });
      return id;
    },

    async get(collection, id) {
      const row = coll(collection).find(r => r.id === id);
      return row ? row.data : null;
    },

    async values(collection) {
      return [...coll(collection)]; // insertion order; rows are {id, data}
    },

    async remove(collection, id) {
      const rows = coll(collection);
      const i = rows.findIndex(r => r.id === id);
      if (i >= 0) rows.splice(i, 1);
    },

    async size(collection) {
      return coll(collection).length;
    },

    async clear(collection) {
      stores.delete(collection);
    },
  };
}
