/**
 * routes/auth.js
 *
 * Authentication routes: register, login, logout, me.
 *
 * These endpoints are exempt from the CSRF middleware because they issue
 * the XSRF-TOKEN cookie in the first place. They are protected by the
 * per-IP auth rate limiter (5 POST attempts/min per IP).
 */
import express from 'express';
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
} from '../lib/auth.ts';
import { validateBody } from '../validation/validate.js';
import { authRegisterSchema, authLoginSchema } from '../validation/schemas.js';

export function createAuthRoutes(rootDir) {
  const router = express.Router();

  router.post('/register', validateBody(authRegisterSchema), (req, res) => {
    const r = registerAccount(rootDir, req.body || {});
    if (r.error) return res.status(400).json({ error: r.error });
    const token = createSession(rootDir, r.user.id);
    setAuthCookie(res, token);
    setCsrfCookie(res);
    res.json({ success: true, user: r.user });
  });

  router.post('/login', validateBody(authLoginSchema), (req, res) => {
    const r = authenticatePassword(rootDir, req.body || {});
    if (r.error) return res.status(401).json({ error: r.error });
    const token = createSession(rootDir, r.user.id);
    setAuthCookie(res, token);
    setCsrfCookie(res);
    res.json({ success: true, user: r.user });
  });

  router.post('/logout', (req, res) => {
    destroySession(rootDir, getCookie(req, 'wh_auth'));
    clearAuthCookie(res);
    clearCsrfCookie(res);
    res.json({ success: true });
  });

  router.get('/me', (req, res) => {
    res.json({
      user: req.auth?.user ? { id: req.auth.user.id, username: req.auth.user.username } : null,
    });
  });

  return router;
}
