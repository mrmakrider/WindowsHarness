/**
 * csp.js — Content-Security-Policy construction + middleware (Phase 4 · T4.1 / P4.1).
 *
 * All inline scripts and onclick handlers have been migrated to the delegated
 * data-action system (P4.1), enabling strict CSP enforcement app-wide.
 *
 * Security model:
 *   - strict (default/enforced): drops 'unsafe-inline' from script-src;
 *     retains 'unsafe-eval' (required by vendored CodeMirror and Mermaid);
 *     locks down object-src 'none', base-uri 'self', form-action 'self'.
 *   - permissive: legacy fallback policy allowing unsafe-inline.
 */

export function buildCsp({ mode = 'strict' } = {}) {
  if (mode === 'strict' || mode === 'enforce') {
    return [
      "default-src 'self';",
      "script-src 'self' 'unsafe-eval' blob:;",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net;",
      "font-src 'self' https://fonts.gstatic.com data:;",
      "img-src 'self' data: blob: http: https:;",
      "connect-src 'self' ws: wss: http: https:;",
      "worker-src 'self' blob:;",
      "frame-src 'self' * blob: data: about:;",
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

export function cspMiddleware({ mode = 'enforce' } = {}) {
  const strict = buildCsp({ mode: 'strict' });
  const permissive = buildCsp({ mode: 'permissive' });
  return (req, res, next) => {
    if (mode === 'permissive') {
      res.setHeader('Content-Security-Policy', permissive);
    } else {
      res.setHeader('Content-Security-Policy', strict);
    }
    next();
  };
}
