/**
 * middleware/auth.js
 *
 * Authentication middleware:
 *   1. Resolve the logged-in account from the HTTP-only session cookie.
 *   2. Scope chat storage to the authenticated account.
 *   3. Gate every /api route behind login (except /api/auth/*).
 */
import { getCookie, getUserByToken, setCsrfCookie } from '../lib/auth.js';

const PUBLIC_API_PREFIXES = ['/api/auth', '/healthz'];

export function authMiddleware(rootDir) {
  const resolveAuth = (req, res, next) => {
    req.auth = null;
    const token = getCookie(req, 'wh_auth'); // AUTH_COOKIE
    if (token) {
      const acc = getUserByToken(rootDir, token);
      if (acc) req.auth = { user: acc, token };
    }
    next();
  };

  const scopeStorage = (req, res, next) => {
    if (req.auth && req.auth.user) {
      req.scope = {
        dataDir: req.auth.user.dataDir,
        userId: req.auth.user.username,
        isOwner: true,
      };
      if (!getCookie(req, 'XSRF-TOKEN') && res.cookie) {
        setCsrfCookie(res);
      }
    } else {
      req.scope = null;
    }
    next();
  };

  const gateApi = (req, res, next) => {
    const u = req.originalUrl || req.url;
    // Only gate /api routes (except public auth endpoints). Static assets, root, etc. pass through.
    if (!u.startsWith('/api/') && u !== '/api') {
      return next();
    }
    if (PUBLIC_API_PREFIXES.some(p => u === p || u.startsWith(p + '/'))) {
      return next();
    }
    if (!req.scope) return res.status(401).json({ error: 'login_required' });
    next();
  };

  return [resolveAuth, scopeStorage, gateApi];
}

export { PUBLIC_API_PREFIXES };
