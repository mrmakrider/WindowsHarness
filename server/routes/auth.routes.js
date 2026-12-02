/**
 * routes/auth.routes.js
 *
 * Authentication endpoints, extracted verbatim from server/index.js. Uses the
 * shared auth library; rootDir (ROOT_DIR in index.js) is injected so behavior is
 * identical to the original inline handlers.
 */
import { Router } from 'express';
import {
  registerAccount,
  authenticatePassword,
  createSession,
  destroySession,
  setAuthCookie,
  clearAuthCookie,
  setCsrfCookie,
  clearCsrfCookie,
  getCookie,
  AUTH_COOKIE,
} from '../lib/auth.js';

export function createAuthRouter({ rootDir }) {
  const router = Router();

  router.post('/register', (req, res) => {
    const r = registerAccount(rootDir, req.body || {});
    if (r.error) return res.status(400).json({ error: r.error });
    const token = createSession(rootDir, r.user.id);
    setAuthCookie(res, token);
    setCsrfCookie(res);
    res.json({ success: true, user: r.user });
  });

  router.post('/login', (req, res) => {
    const r = authenticatePassword(rootDir, req.body || {});
    if (r.error) return res.status(401).json({ error: r.error });
    const token = createSession(rootDir, r.user.id);
    setAuthCookie(res, token);
    setCsrfCookie(res);
    res.json({ success: true, user: r.user });
  });

  router.post('/logout', (req, res) => {
    destroySession(rootDir, getCookie(req, AUTH_COOKIE));
    clearAuthCookie(res);
    clearCsrfCookie(res);
    res.json({ success: true });
  });

  router.get('/me', (req, res) => {
    res.json({ user: req.auth?.user ? { id: req.auth.user.id, username: req.auth.user.username } : null });
  });

  return router;
}
