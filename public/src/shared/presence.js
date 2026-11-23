/**
 * presence.js — Collaborative live-session presence (Phase 5 · T5.10).
 *
 * Tracks viewers (active set), cursors/selections, and follow-mode with a
 * last-writer-wins merge so WS messages can be applied idempotently.
 */

export function createPresenceStore() {
  const viewers = new Map(); // clientId -> { meta, cursor, selection, t }
  const follow = new Map();  // followerId -> followeeId

  function put(map, key, value, t) {
    const prior = map.get(key) || null;
    // LWW only applies when both sides carry explicit numeric timestamps;
    // otherwise (e.g. join with no t) allow the write.
    const pt = typeof prior?.t === 'number' ? prior.t : -Infinity;
    const nt = typeof t === 'number' ? t : -Infinity;
    if (nt < pt) return false;
    const rec = { ...prior, ...value };
    if (typeof t === 'number') rec.t = t;
    map.set(key, rec);
    return true;
  }

  return {
    joinViewer(clientId, meta = {}, t) {
      put(viewers, clientId, { meta, present: true }, t);
      return true;
    },
    leaveViewer(clientId) {
      return viewers.delete(clientId);
    },
    updateCursor(clientId, cursor, t) {
      return put(viewers, clientId, { cursor }, t);
    },
    updateSelection(clientId, selection, t) {
      return put(viewers, clientId, { selection }, t);
    },
    setFollow(followerId, followeeId) {
      if (followerId === followeeId) return false;
      follow.set(followerId, followeeId);
      return true;
    },
    unsetFollow(followerId) {
      return follow.delete(followerId);
    },
    listViewers() {
      return Array.from(viewers.entries()).map(([id, v]) => ({ id, ...v }));
    },
    followGraph() {
      return Object.fromEntries(follow);
    },
    clear() {
      viewers.clear();
      follow.clear();
    },
  };
}
