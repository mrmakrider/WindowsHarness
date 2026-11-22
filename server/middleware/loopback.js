/**
 * middleware/loopback.js
 *
 * Loopback-origin guard: rejects any request carrying a foreign `Origin`
 * header. The browser UI and API are served from the same loopback origin,
 * so a request from a malicious website targeting this local server is
 * blocked on both the read and write sides.
 */
export function loopbackOriginMiddleware() {
  return (req, res, next) => {
    const origin = req.headers.origin;
    if (!origin) return next();
    try {
      const u = new URL(origin);
      const h = u.hostname.toLowerCase().replace(/\[|\]/g, '');
      const isLoopback = h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
      if (!isLoopback) {
        return res.status(403).json({ error: 'Cross-origin request blocked.' });
      }
    } catch {
      return res.status(403).json({ error: 'Cross-origin request blocked.' });
    }
    next();
  };
}
