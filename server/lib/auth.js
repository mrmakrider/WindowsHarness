/**
 * Local username/password authentication.
 *
 * Accounts are stored in `.harness-data/auth/accounts.json` with scrypt-hashed
 * passwords (salt:hash). Sessions are opaque random tokens stored in
 * `.harness-data/auth/sessions.json` and delivered as an HTTP-only cookie.
 *
 * The FIRST registered account claims the existing per-OS-user archive so the
 * user's current history (sessions, chat, memory, tiered) is preserved.
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { getUserDataDir } from './userIdentity.js';

export const AUTH_COOKIE = 'wh_auth';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function authRoot(rootDir) {
  return path.join(rootDir, '.harness-data', 'auth');
}
function accountsFile(rootDir) {
  return path.join(authRoot(rootDir), 'accounts.json');
}
function sessionsFile(rootDir) {
  return path.join(authRoot(rootDir), 'sessions.json');
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return fallback;
  }
}
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

export function getCookie(req, name) {
  const hdr = req?.headers?.cookie || '';
  for (const part of hdr.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch (e) {
        return '';
      }
    }
  }
  return '';
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  try {
    const candidate = crypto.scryptSync(String(password), salt, 64).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(hash, 'hex'));
  } catch (e) {
    return false;
  }
}

function sanitizeUsername(username) {
  const name = String(username || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_');
  return name || 'user';
}

export function listAccounts(rootDir) {
  return readJson(accountsFile(rootDir), []);
}

function publicUser(acc) {
  return { id: acc.id, username: acc.username, dataDir: acc.dataDir, claimedLegacy: !!acc.claimedLegacy };
}

export function registerAccount(rootDir, { username, password }) {
  const name = sanitizeUsername(username);
  if (!password || String(password).length < 8) {
    return { error: 'Password must be at least 8 characters' };
  }
  const accs = listAccounts(rootDir);
  if (accs.some(a => a.username.toLowerCase() === name.toLowerCase())) {
    return { error: 'Username already exists' };
  }

  const first = accs.length === 0;
  let dataDir;
  if (first) {
    // First account claims the existing OS-user archive (sessions, chat, memory).
    dataDir = getUserDataDir(rootDir);
    fs.mkdirSync(dataDir, { recursive: true });
  } else {
    dataDir = path.join(rootDir, '.harness-data', 'accounts', name);
    fs.mkdirSync(dataDir, { recursive: true });
  }

  const acc = {
    id: crypto.randomUUID(),
    username: name,
    saltHash: hashPassword(password),
    createdAt: new Date().toISOString(),
    dataDir,
    claimedLegacy: first,
  };
  accs.push(acc);
  writeJson(accountsFile(rootDir), accs);
  return { user: publicUser(acc) };
}

export function authenticatePassword(rootDir, { username, password }) {
  const name = String(username || '').trim();
  const acc = listAccounts(rootDir).find(a => a.username.toLowerCase() === name.toLowerCase());
  if (!acc || !verifyPassword(password, acc.saltHash)) {
    return { error: 'Invalid username or password' };
  }
  return { user: publicUser(acc) };
}

export function createSession(rootDir, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const sessions = readJson(sessionsFile(rootDir), {});
  sessions[token] = { userId, expiresAt: Date.now() + SESSION_TTL_MS };
  writeJson(sessionsFile(rootDir), sessions);
  return token;
}

export function getUserByToken(rootDir, token) {
  if (!token) return null;
  const sessions = readJson(sessionsFile(rootDir), {});
  const s = sessions[token];
  if (!s) return null;
  if (Date.now() > s.expiresAt) {
    delete sessions[token];
    writeJson(sessionsFile(rootDir), sessions);
    return null;
  }
  const acc = listAccounts(rootDir).find(a => a.id === s.userId);
  return acc || null;
}

export function destroySession(rootDir, token) {
  if (!token) return;
  const sessions = readJson(sessionsFile(rootDir), {});
  if (sessions[token]) {
    delete sessions[token];
    writeJson(sessionsFile(rootDir), sessions);
  }
}

export function setAuthCookie(res, token) {
  res.cookie(AUTH_COOKIE, token, {
    httpOnly: true,
    sameSite: 'strict',
    path: '/',
    maxAge: SESSION_TTL_MS,
    secure: process.env.NODE_ENV === 'production' || false,
  });
}

export function setCsrfCookie(res) {
  const token = crypto.randomBytes(16).toString('hex');
  res.cookie('XSRF-TOKEN', token, {
    httpOnly: false, // readable by client JS to copy into X-XSRF-TOKEN header
    sameSite: 'strict',
    path: '/',
    maxAge: SESSION_TTL_MS,
    secure: process.env.NODE_ENV === 'production' || false,
  });
  return token;
}

export function clearCsrfCookie(res) {
  res.clearCookie('XSRF-TOKEN', { path: '/' });
}

export function getCsrfToken(req) {
  const hdr = req?.headers?.['x-xsrf-token'] || '';
  return String(hdr);
}

export function clearAuthCookie(res) {
  res.clearCookie(AUTH_COOKIE, { path: '/' });
}

export default {
  AUTH_COOKIE,
  SESSION_TTL_MS,
  getCookie,
  hashPassword,
  verifyPassword,
  listAccounts,
  registerAccount,
  authenticatePassword,
  createSession,
  getUserByToken,
  destroySession,
  setAuthCookie,
  clearAuthCookie,
  setCsrfCookie,
  clearCsrfCookie,
  getCsrfToken,
};
