/**
 * apiClient.js — Composable, typed API client (Phase 1 / requirement A3).
 *
 * Replaces the global `window.fetch` monkey-patch in auth.js with a single,
 * testable client that owns auth-header injection, 401 refresh (one retry),
 * and centralized error normalization.
 *
 * Pure module: no DOM / global state. `fetchImpl` and `getToken` are injected
 * so it works under any runtime and is unit-testable.
 */

export class ApiError extends Error {
  constructor(message, { status, body } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

export function createApiClient({
  baseUrl = '',
  getToken = null,
  getCsrf = null,
  fetchImpl = fetch,
  withCredentials = true,
  onUnauthorized = null,
} = {}) {
  async function doFetch(method, path, { query, body, headers, allowAuth = true } = {}) {
    let url = baseUrl + path;
    if (query) {
      const qs = new URLSearchParams(query).toString();
      if (qs) url += (url.includes('?') ? '&' : '?') + qs;
    }

    const h = { Accept: 'application/json', ...(headers || {}) };
    if (body !== undefined) h['Content-Type'] = 'application/json';

    if (allowAuth && getToken) {
      const token = await getToken();
      if (token) h.Authorization = `Bearer ${token}`;
    }

    // Session-cookie parity: inject the CSRF token on state-changing requests,
    // and send credentials so same-origin auth cookies are honored.
    const mutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
    if (mutating && typeof getCsrf === 'function') {
      const csrf = await getCsrf();
      if (csrf) h['X-XSRF-TOKEN'] = csrf;
    }
    const init = {
      method,
      headers: h,
      credentials: withCredentials ? 'include' : 'same-origin',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    };

    let res = await fetchImpl(url, init);

    // One retry with a refreshed token on 401.
    if (res.status === 401 && allowAuth && getToken) {
      const token = await getToken(true);
      if (token) {
        h.Authorization = `Bearer ${token}`;
        res = await fetchImpl(url, init);
      }
    }

    let parsed;
    try {
      parsed = res.status === 204 ? undefined : await res.json();
    } catch {
      parsed = undefined;
    }

    if (!res.ok) {
      if (res.status === 401 && typeof onUnauthorized === 'function') {
        try {
          onUnauthorized({ status: res.status, path });
        } catch {
          /* observer must not mask the real error */
        }
      }
      throw new ApiError(`HTTP ${res.status} ${method} ${path}`, {
        status: res.status,
        body: parsed,
      });
    }
    return parsed;
  }

  const api = {
    get: (path, opts) => doFetch('GET', path, opts),
    post: (path, body, opts) => doFetch('POST', path, { ...opts, body }),
    put: (path, body, opts) => doFetch('PUT', path, { ...opts, body }),
    del: (path, opts) => doFetch('DELETE', path, opts),

    // Typed conveniences mirroring the /api/* surface.
    identity: opts => api.get('/api/identity', opts),
    settings: opts => api.get('/api/settings', opts),
    saveSettings: (body, opts) => api.put('/api/settings', body, opts),
    sessions: opts => api.get('/api/sessions', opts),
    history: opts => api.get('/api/history', opts),
    cost: opts => api.get('/api/cost', opts),
    skills: opts => api.get('/api/skills', opts),
  };

  return api;
}
