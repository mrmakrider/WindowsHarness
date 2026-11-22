/**
 * middleware/rateLimit.js
 *
 * Two token-bucket rate limiters:
 *   1. authRateLimit  - strict limiter for /api/auth/* POST (5/min per IP)
 *   2. generalRateLimit - general API limiter (600/min per IP)
 */
export function authRateLimit() {
  const WINDOW_MS = 60000;
  const MAX_HITS = 5;
  const buckets = new Map();

  return (req, res, next) => {
    const u = req.originalUrl || req.url;
    if (!u.startsWith('/api/auth/')) return next();
    if (req.method !== 'POST') return next();

    const ip = req.ip || req.connection?.remoteAddress || 'unknown';
    const now = Date.now();
    let b = buckets.get(ip);
    if (!b || now - b.resetAt > WINDOW_MS) {
      b = { hits: 0, resetAt: now };
      buckets.set(ip, b);
    }
    b.hits += 1;
    if (b.hits > MAX_HITS) {
      return res.status(429).json({
        error: 'Too many authentication attempts. Please slow down.',
      });
    }
    next();
  };
}

export function generalRateLimit() {
  const WINDOW_MS = 60000;
  const MAX_HITS = 600; // 600 req/min per IP cap
  const buckets = new Map();

  return (req, res, next) => {
    const ip = req.ip || req.connection?.remoteAddress || 'unknown';
    const now = Date.now();
    let b = buckets.get(ip);
    if (!b || now - b.resetAt > WINDOW_MS) {
      b = { hits: 0, resetAt: now };
      buckets.set(ip, b);
    }
    b.hits += 1;
    if (b.hits > MAX_HITS) {
      return res.status(429).json({ error: 'Too many requests. Please slow down.' });
    }

    // Opportunistic eviction of stale buckets so the map can't grow unbounded.
    if (buckets.size > 1000 && Math.random() < 0.01) {
      const cutoff = now - WINDOW_MS;
      for (const [k, v] of buckets) {
        if (now - v.resetAt > cutoff) buckets.delete(k);
      }
    }
    next();
  };
}
