/**
 * middleware/securityHeaders.js
 *
 * Content-Security-Policy and related security headers for Windows Harness.
 *
 * Configured to support:
 * - Local resources ('self')
 * - Inline styles and external fonts (Google Fonts)
 * - Inline event handlers and dynamic script/style loaders (CodeMirror, Mermaid via jsDelivr)
 * - Web workers via blob:
 * - Local & remote images, canvas blobs, data URIs
 * - WebSockets (ws:, wss:) and HTTP/HTTPS connections
 * - Embedded preview iframe (about:, blob:, data:, http:, https:)
 */
export function securityHeadersMiddleware() {
  return (req, res, next) => {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: ws: wss: http: https:; " +
        "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: https://cdn.jsdelivr.net https:; " +
        "script-src-elem 'self' 'unsafe-inline' 'unsafe-eval' blob: https://cdn.jsdelivr.net https:; " +
        "worker-src 'self' blob:; " +
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net https:; " +
        "font-src 'self' https://fonts.gstatic.com data: https:; " +
        "img-src 'self' data: blob: http: https:; " +
        "connect-src 'self' ws: wss: http: https:; " +
        "frame-src 'self' * blob: data: about:; " +
        "base-uri 'self'; " +
        "form-action 'self';",
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  };
}
