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
import type { Response } from 'express';
import { getUserDataDir } from './userIdentity.js';

export const AUTH_COOKIE = 'wh_auth';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

interface RequestLike {
  headers?: { cookie?: string; 'x-xsrf-token'?: string };
}

interface Account {
  id: string;
  username: string;
  saltHash: string;
  createdAt: string;
  dataDir: string;
  claimedLegacy: boolean;
}

interface Session {
  userId: string;
  expiresAt: number;
}

function authRoot(rootDir: string) {
  return path.join(rootDir, '.harness-data', 'auth');
}
function accountsFile(rootDir: string) {
  return path.join(authRoot(rootDir), 'accounts.json');
}
function sessionsFile(rootDir: string) {
  return path.join(authRoot(rootDir), 'sessions.json');
}

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}
function writeJson(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

export function getCookie(req: RequestLike, name: string): string {
  const hdr = req?.headers?.cookie || '';
  for (const part of hdr.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return '';
      }
    }
  }
  return '';
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  try {
    const candidate = crypto.scryptSync(String(password), salt, 64).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(hash, 'hex'));
  } catch {
    return false;
  }
}

function sanitizeUsername(username: unknown): string {
  const name = String(username || '').trim().replace(/[^a-zA-Z0-9._-]/g, '_');
  return name || 'user';
}

export interface RegisterAccountInput {
  username?: string;
  password?: string;
}

export interface RegisterAccountResult {
  user?: { id: string; username: string; dataDir: string; claimedLegacy: boolean };
  error?: string;
}

export function registerAccount(rootDir: string, input: RegisterAccountInput): RegisterAccountResult {
  const { username, password } = input;
  const name = sanitizeUsername(username);
  if (!password || String(password).length < 8) {
    return { error: 'Password must be at least 8 characters' };
  }
  const accs = listAccounts(rootDir);
  if (accs.some((a) => a.username.toLowerCase() === name.toLowerCase())) {
    return { error: 'Username already exists' };
  }

  const first = accs.length === 0;
  let dataDir: string;
  if (first) {
    // First account claims the existing OS-user archive (sessions, chat, memory).
    dataDir = getUserDataDir(rootDir);
    fs.mkdirSync(dataDir, { recursive: true });
  } else {
    dataDir = path.join(rootDir, '.harness-data', 'accounts', name);
    fs.mkdirSync(dataDir, { recursive: true });
  }

  const acc: Account = {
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

export interface AuthenticateInput {
  username?: string;
  password?: string;
}

export function authenticatePassword(rootDir: string, input: AuthenticateInput): RegisterAccountResult {
  const { username, password } = input;
  const name = String(username || '').trim();
  const acc = listAccounts(rootDir).find((a) => a.username.toLowerCase() === name.toLowerCase());
  if (!acc || !password || !verifyPassword(password, acc.saltHash)) {
    return { error: 'Invalid username or password' };
  }
  return { user: publicUser(acc) };
}

export function createSession(rootDir: string, userId: string): string {
  const token = crypto.randomBytes(32).toString('hex');
  const sessions = readJson(sessionsFile(rootDir), {} as Record<string, Session>);
  sessions[token] = { userId, expiresAt: Date.now() + SESSION_TTL_MS };
  writeJson(sessionsFile(rootDir), sessions);
  return token;
}

export function getUserByToken(rootDir: string, token: string): Account | null {
  if (!token) return null;
  const sessions = readJson(sessionsFile(rootDir), {} as Record<string, Session>);
  const s = sessions[token];
  if (!s) return null;
  if (Date.now() > s.expiresAt) {
    delete sessions[token];
    writeJson(sessionsFile(rootDir), sessions);
    return null;
  }
  const acc = listAccounts(rootDir).find((a) => a.id === s.userId);
  return acc || null;
}

export function destroySession(rootDir: string, token: string): void {
  if (!token) return;
  const sessions = readJson(sessionsFile(rootDir), {} as Record<string, Session>);
  if (sessions[token]) {
    delete sessions[token];
    writeJson(sessionsFile(rootDir), sessions);
  }
}

export function setAuthCookie(res: Response, token: string): void {
  res.cookie(AUTH_COOKIE, token, {
    httpOnly: true,
    sameSite: 'strict',
    path: '/',
    maxAge: SESSION_TTL_MS,
    secure: process.env.NODE_ENV === 'production' || false,
  });
}

export function setCsrfCookie(res: Response): string {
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

export function clearCsrfCookie(res: Response): void {
  res.clearCookie('XSRF-TOKEN', { path: '/' });
}

export function getCsrfToken(req: RequestLike): string {
  const hdr = req?.headers?.['x-xsrf-token'] || '';
  return String(hdr);
}

export function clearAuthCookie(res: Response): void {
  res.clearCookie(AUTH_COOKIE, { path: '/' });
}

export function listAccounts(rootDir: string): Account[] {
  return readJson(accountsFile(rootDir), [] as Account[]);
}

function publicUser(acc: Account) {
  return { id: acc.id, username: acc.username, dataDir: acc.dataDir, claimedLegacy: !!acc.claimedLegacy };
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
