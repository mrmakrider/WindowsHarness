/**
 * csp.js — Content-Security-Policy construction + middleware (Phase 4 · T4.1).
 *
 * The app still ships inline <script> blocks and `onclick=` handlers, so a
 * strict policy cannot be ENFORCED yet (it would break the UI). Strategy:
 *   - permissive (default): unchanged from the legacy policy (no regression).
 *   - strict: a locked-down policy emitted only as Content-Security-Policy-
 *     Report-Only under `HARNESS_CSP_MODE=strict`, so violations surface
 *     without breaking the app. Enforcing `strict` is gated on removing the
 *     remaining inline scripts/handlers (Phase 2 swaps).
 */

export function buildCsp({ mode = 'permissive' } = {}) {
  if (mode === 'strict') {
    return [
      "default-src 'self';",
      "script-src 'self';",
      "style-src 'self';",
      "font-src 'self' data:;",
      "img-src 'self' data: blob:;",
      "connect-src 'self' ws: wss:;",
      "worker-src 'self' blob:;",
      "frame-src 'self' blob:;",
      "object-src 'none';",
      "base-uri 'self';",
      "form-action 'self';",
    ].join(' ');
  }
  return (
    "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: ws: wss: http: https:; " +
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: https://cdn.jsdelivr.net https:; " +
    "script-src-elem 'self' 'unsafe-inline' 'unsafe-eval' blob: https://cdn.jsdelivr.net https:; " +
    "worker-src 'self' blob:; " +
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https:; " +
    "font-src 'self' https://fonts.gstatic.com data: https:; " +
    "img-src 'self' data: blob: http: https:; " +
    "connect-src 'self' ws: wss: http: https:; " +
    "frame-src 'self' * blob: data:;"
  );
}

export function cspMiddleware({ mode = 'permissive' } = {}) {
  const permissive = buildCsp({ mode: 'permissive' });
  return (req, res, next) => {
    if (mode === 'enforce') {
      res.setHeader('Content-Security-Policy', buildCsp({ mode: 'strict' }));
    } else {
      res.setHeader('Content-Security-Policy', permissive);
      if (mode === 'strict') {
        res.setHeader('Content-Security-Policy-Report-Only', buildCsp({ mode: 'strict' }));
      }
    }
    next();
  };
}
