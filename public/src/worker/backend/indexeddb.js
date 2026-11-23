/**
 * indexeddb.js — Browser IndexedDB backend for EventLogDb.
 *
 * Wraps the native IndexedDB API with promises. Object stores use
 * `{ keyPath: 'id', autoIncrement: true }` to match the memory backend's
 * numeric auto-increment ids.
 *
 * Browser-only: throws if `indexedDB` is unavailable. Not exercised by the
 * Node test suite (the memory backend covers the shared EventLogDb logic).
 */
export function createIndexedDbBackend({
  dbName = 'harness_event_log',
  version = 1,
  stores = ['sessions', 'events', 'checkpoints'],
} = {}) {
  if (typeof indexedDB === 'undefined') {
    throw new Error('IndexedDB is not available in this environment');
  }

  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(dbName, version);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const name of stores) {
          if (!db.objectStoreNames.contains(name)) {
            db.createObjectStore(name, { keyPath: 'id', autoIncrement: true });
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  function requestToPromise(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function tx(storeName, mode, fn) {
    return openDb().then(db => {
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(storeName, mode);
        const store = transaction.objectStore(storeName);
        Promise.resolve(fn(store)).then(resolve, reject);
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
      });
    });
  }

  return {
    name: 'indexeddb',
    open: () => openDb().then(() => {}),
    add: (collection, record) => tx(collection, 'readwrite', s => requestToPromise(s.add(record))),
    get: (collection, id) => tx(collection, 'readonly', s => requestToPromise(s.get(id))),
    values: collection => tx(collection, 'readonly', s => requestToPromise(s.getAll())),
    remove: (collection, id) => tx(collection, 'readwrite', s => requestToPromise(s.delete(id))),
    size: collection => tx(collection, 'readonly', s => requestToPromise(s.count())),
    clear: collection => tx(collection, 'readwrite', s => requestToPromise(s.clear())),
  };
}
