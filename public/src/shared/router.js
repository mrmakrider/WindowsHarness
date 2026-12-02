/**
 * router.js — Hash-based client router (Phase 3 · T3.1).
 *
 * Pure route parsing/serialization + a tiny hash router with injectable
 * getHash/setHash so it is fully testable outside the browser.
 *
 * Routes:
 *   #/                        -> chat (default)
 *   #/chat/:sessionId         -> chat session
 *   #/browser                 -> browser panel
 *   #/files/:path             -> files/editor (path decoded)
 *   #/diffs                   -> diffs panel
 *   #/terminal                -> terminal panel
 *   #/settings/:section       -> settings section
 *   #/mcp                    -> MCP panel
 *   #/skills                  -> skills panel
 */

const SPECS = [
  ['chat', /^chat\/([^/]+)$/, p => ({ sessionId: p })],
  ['chat', /^chat$/, () => ({})],
  ['browser', /^browser$/, () => ({})],
  ['browser', /^preview$/, () => ({})],
  ['files', /^files\/(.+)$/, p => ({ path: decodeURIComponent(p) })],
  ['files', /^files$/, () => ({})],
  ['diffs', /^diffs$/, () => ({})],
  ['terminal', /^terminal$/, () => ({})],
  ['history', /^history$/, () => ({})],
  ['upstream', /^upstream$/, () => ({})],
  ['doctor', /^doctor$/, () => ({})],
  ['settings', /^settings\/([^/]+)$/, s => ({ section: s })],
  ['settings', /^settings$/, () => ({})],
  ['mcp', /^mcp$/, () => ({})],
  ['skills', /^skills$/, () => ({})],
  ['library', /^library$/, () => ({})],
  ['studio', /^studio$/, () => ({})],
];

/** Normalize a window.location.hash value (#/chat/abc or /chat/abc). */
export function normalizeHash(raw) {
  const h = String(raw == null ? '' : raw);
  const trimmed = h.replace(/^#/, '').replace(/^\//, '');
  return trimmed.split('#')[0];
}

/** Parse a hash into `{ name, params } | null`. */
export function parseHash(raw) {
  const path = normalizeHash(raw);
  if (path === '') return { name: 'chat', params: {} };
  for (const [name, re, toParams] of SPECS) {
    const m = re.exec(path);
    if (m) return { name, params: toParams(m[1]) };
  }
  return null;
}

/** Serialize `{ name, params }` into a `#/...` hash string. */
export function serializeRoute(route) {
  if (!route || !route.name) return '#/';
  const { name, params = {} } = route;
  switch (name) {
    case 'chat':
      return params.sessionId ? `#/chat/${encodeURIComponent(params.sessionId)}` : '#/';
    case 'files':
      if (!params.path) return '#/files';
      return `#/files/${String(params.path).split('/').map(encodeURIComponent).join('/')}`;
    case 'settings':
      return params.section ? `#/settings/${encodeURIComponent(params.section)}` : '#/settings';
    case 'browser':
      return '#/browser';
    case 'preview':
      return '#/browser';
    case 'diffs':
      return '#/diffs';
    case 'terminal':
      return '#/terminal';
    case 'history':
      return '#/history';
    case 'upstream':
      return '#/upstream';
    case 'doctor':
      return '#/doctor';
    case 'mcp':
      return '#/mcp';
    case 'skills':
      return '#/skills';
    case 'library':
      return '#/library';
    case 'studio':
      return '#/studio';
    default:
      return '#/';
  }
}

/**
 * Router facade. `getHash`/`setHash` default to reading/writing
 * `location.hash` when a `location` global exists; callers may inject for
 * tests or custom hosts.
 */
export function createRouter({ location = null, onRoute = null } = {}) {
  let current = null;
  let started = false;
  const eventTarget =
    location && typeof location.addEventListener === 'function'
      ? location
      : typeof window !== 'undefined'
        ? window
        : null;

  const onhashchange = () => {
    const r = parseHash(location ? location.hash : '');
    if (r) {
      current = r;
      if (onRoute) onRoute(r);
    }
    return r;
  };

  return {
    parse: parseHash,
    start() {
      if (started) return this;
      started = true;
      if (eventTarget && typeof eventTarget.addEventListener === 'function') {
        eventTarget.addEventListener('hashchange', onhashchange);
      }
      onhashchange();
      return this;
    },
    stop() {
      if (!started) return this;
      started = false;
      if (eventTarget && typeof eventTarget.removeEventListener === 'function') {
        eventTarget.removeEventListener('hashchange', onhashchange);
      }
      return this;
    },
    navigate(route) {
      if (!location) return null;
      const hash = serializeRoute(route);
      if (location.hash !== hash) location.hash = hash;
      return onhashchange();
    },
    current() {
      return current;
    },
  };
}
