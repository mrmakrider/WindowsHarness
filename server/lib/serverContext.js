/**
 * serverContext.js — Self-hosted llama.cpp / local-server `/props` context probing.
 *
 * Ported from Sanuu7/AndroidHarness ServerContext.kt (#143):
 * probes `<base>/props` on localhost / self-hosted servers (cached for 60s),
 * caps the effective context to the per-slot server window, and explains when
 * auto-compaction triggers early due to a server's slot limit.
 */

const CACHE_TTL_MS = 60_000;
const propsCache = new Map(); // rootUrl -> { limit: number|null, ts: number }

function normalizeServerRoot(baseUrl) {
  if (!baseUrl || typeof baseUrl !== 'string') return null;
  let root = baseUrl.trim().replace(/\/+$/, '');
  root = root.replace(/\/chat\/completions$/i, '').replace(/\/v1$/i, '');
  if (!/^https?:\/\//i.test(root)) return null;
  return root;
}

export function isSelfHostedBaseUrl(baseUrl) {
  if (!baseUrl || typeof baseUrl !== 'string') return false;
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(
    baseUrl.trim(),
  );
}

/**
 * Parse the per-request context window from a llama.cpp `/props` JSON payload.
 * Returns null if no valid context limit is present.
 * @param {object} json
 * @returns {number|null}
 */
export function parseLlamaPropsContext(json) {
  if (!json || typeof json !== 'object') return null;
  const nCtx = Number(json?.default_generation_settings?.n_ctx ?? json?.n_ctx ?? 0);
  if (!Number.isFinite(nCtx) || nCtx <= 0) return null;
  const slots = Number(json?.total_slots ?? 1);
  if (Number.isFinite(slots) && slots > 1) {
    // llama.cpp divides kv cache if configured globally or reports per-slot n_ctx;
    // when n_ctx is already per-slot, total_slots > 1 still helps diagnose splits,
    // while keeping per-slot minimum >= 512.
    return Math.max(512, Math.floor(nCtx));
  }
  return Math.floor(nCtx);
}

/**
 * Probe `/props` on a self-hosted llama.cpp-compatible server.
 * Uses a 60s TTL cache; on timeout or network failure, preserves any prior known
 * limit instead of clearing it.
 */
export async function probeServerContextLimit(baseUrl, { fetchImpl = fetch, timeoutMs = 1500, force = false } = {}) {
  if (!isSelfHostedBaseUrl(baseUrl)) return null;
  const root = normalizeServerRoot(baseUrl);
  if (!root) return null;

  const cached = propsCache.get(root);
  const now = Date.now();
  if (!force && cached && now - cached.ts < CACHE_TTL_MS) {
    return cached.limit;
  }

  try {
    const res = await fetchImpl(`${root}/props`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined,
    });
    if (!res.ok) {
      return cached ? cached.limit : null;
    }
    const data = await res.json();
    const limit = parseLlamaPropsContext(data);
    propsCache.set(root, { limit, ts: now });
    return limit;
  } catch {
    return cached ? cached.limit : null;
  }
}

export function clearServerContextCache() {
  propsCache.clear();
}

/**
 * Resolve the effective run context limit from configured, catalog, learned,
 * and self-hosted server limits. Never raises past the configured limit.
 */
export function resolveEffectiveContextLimit({ configured = 128000, catalogLimit = null, learnedLimit = null, serverLimit = null }) {
  let eff = Number(configured) || 128000;
  for (const cand of [catalogLimit, learnedLimit, serverLimit]) {
    const n = Number(cand);
    if (Number.isFinite(n) && n >= 1024 && n < eff) {
      eff = n;
    }
  }
  return eff;
}

/**
 * Return a user-facing notice when auto-compaction triggers earlier than the
 * configured threshold because the server/model imposes a smaller window.
 */
export function formatLoweredCompactionNotice({ configuredThreshold, effectiveThreshold, contextLimit }) {
  if (!configuredThreshold || effectiveThreshold >= configuredThreshold) return null;
  const fmt = n => Number(n).toLocaleString('en-US');
  return (
    `Auto-compact is set to ${fmt(configuredThreshold)} tokens, but this model accepts at most ` +
    `${fmt(contextLimit)} tokens per request here, so compaction triggers at ${fmt(effectiveThreshold)} ` +
    'to leave room for the reply. For a self-hosted server, start it with a larger `-c` context or fewer parallel slots.'
  );
}
