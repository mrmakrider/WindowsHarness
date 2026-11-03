// Pure helpers for session list search / pagination / bulk delete.
// Kept free of I/O so they are trivially unit-testable.

function contentString(m) {
  const c = m && m.content != null ? m.content : '';
  return typeof c === 'string' ? c : JSON.stringify(c);
}

// Case-insensitive substring search over title/workspace/id/message content.
export function filterSessions(sessions, q) {
  const query = (q || '').trim().toLowerCase();
  if (!query) return sessions;
  return sessions.filter(s => {
    const title = (s.title || '').toLowerCase();
    const ws = (s.workspace || '').toLowerCase();
    const id = (s.id || '').toLowerCase();
    const msgsText = (s.messages || [])
      .map(contentString)
      .join(' ')
      .toLowerCase();
    return title.includes(query) || ws.includes(query) || id.includes(query) || msgsText.includes(query);
  });
}

// Paginate. When limit is null/undefined, returns everything (backward compatible).
export function paginateSessions(sessions, offset = 0, limit = null) {
  const total = Array.isArray(sessions) ? sessions.length : 0;
  const list = Array.isArray(sessions) ? sessions : [];
  if (limit == null) {
    return { sessions: list, total, offset: 0, limit: total };
  }
  const start = Math.max(0, Number(offset) || 0);
  const size = Math.max(0, Number(limit) || 0);
  return { sessions: list.slice(start, start + size), total, offset: start, limit: size };
}

// Remove sessions whose id is in `ids`. Returns remaining count + removed count.
export function bulkDeleteSessions(sessions, ids) {
  const list = Array.isArray(sessions) ? sessions : [];
  const set = new Set((Array.isArray(ids) ? ids : []).map(String));
  if (!set.size) return { sessions: list, deleted: 0, remaining: list.length };
  const remaining = list.filter(s => !set.has(String(s.id)));
  return { sessions: remaining, deleted: list.length - remaining.length, remaining: remaining.length };
}
