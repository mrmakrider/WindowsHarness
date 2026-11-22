/**
 * middleware/csrf.js
 *
 * CSRF protection using the double-submit cookie pattern.
 *
 * State-changing methods (POST, PUT, PATCH, DELETE) require the
 * `X-XSRF-TOKEN` header to match the `XSRF-TOKEN` cookie. Safe methods
 * (GET, HEAD, OPTIONS) are exempt. The auth endpoints (/api/auth/*)
 * are exempt because they issue the CSRF cookie in the first place.
 *
 * Usage:
 *   import { csrfProtection } from './middleware/csrf.js';
 *   app.use('/api', csrfProtection());
 */
import { getCookie } from '../lib/auth.js';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const PUBLIC_API_PREFIXES = ['/api/auth'];

export function csrfProtection() {
  return (req, res, next) => {
    const u = req.originalUrl || req.url;
    if (PUBLIC_API_PREFIXES.some(p => u === p || u.startsWith(p + '/'))) {
      return next();
    }
    if (!STATE_CHANGING_METHODS.has(req.method)) return next();

    const cookieToken = getCookie(req, 'XSRF-TOKEN');
    const headerToken = req.headers['x-xsrf-token'] || '';
    if (!cookieToken || !headerToken || cookieToken !== headerToken) {
      return res.status(403).json({ error: 'csrf_token_missing_or_mismatch' });
    }
    next();
  };
}
