/**
 * Visitor isolation — each distinct browser/visitor gets its own conversation
 * store so no one ever sees another person's work.
 *
 * Model:
 *  - A stable anonymous visitor id is minted per browser (HttpOnly cookie).
 *  - The FIRST visitor to reach the server "claims" the existing per-OS-user
 *    archive (the owner). Everyone else gets a fresh, isolated store under
 *    `.harness-data/visitors/<visitorId>/`.
 *  - Delete `.harness-data/primary-visitor.json` to reassign ownership to the
 *    next visitor (e.g. if the wrong browser claimed it first).
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { getUserDataDir } from './userIdentity.js';

export const VISITOR_COOKIE = 'wh_visitor';

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function createVisitorId() {
  return crypto.randomUUID();
}

/** Read the visitor id from the cookie, minting + setting one if absent. */
export function getVisitorId(req, res) {
  const id = parseCookies(req.headers?.cookie)[VISITOR_COOKIE];
  if (id) return id;
  const fresh = createVisitorId();
  if (res && typeof res.cookie === 'function') {
    res.cookie(VISITOR_COOKIE, fresh, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 365 * 24 * 60 * 60 * 1000, // 1 year
    });
  }
  return fresh;
}

function primaryFile(rootDir) {
  return path.join(rootDir, '.harness-data', 'primary-visitor.json');
}

function readPrimaryOwner(rootDir) {
  try {
    const f = primaryFile(rootDir);
    if (fs.existsSync(f)) {
      const d = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (d && typeof d.ownerId === 'string' && d.ownerId) return d.ownerId;
    }
  } catch (e) {
    /* ignore */
  }
  return null;
}

function writePrimaryOwner(rootDir, ownerId) {
  try {
    fs.mkdirSync(path.dirname(primaryFile(rootDir)), { recursive: true });
    fs.writeFileSync(primaryFile(rootDir), JSON.stringify({ ownerId }, null, 2), 'utf8');
  } catch (e) {
    /* ignore */
  }
}

/**
 * Resolve the storage scope for the current request.
 * @returns {{ visitorId: string, isOwner: boolean, dataDir: string }}
 */
export function resolveScope(rootDir, req, res) {
  const visitorId = getVisitorId(req, res);
  let ownerId = readPrimaryOwner(rootDir);
  let isOwner = false;

  if (!ownerId) {
    ownerId = visitorId;
    isOwner = true;
    writePrimaryOwner(rootDir, ownerId);
  } else if (ownerId === visitorId) {
    isOwner = true;
  }

  const dataDir = isOwner
    ? getUserDataDir(rootDir)
    : path.join(rootDir, '.harness-data', 'visitors', visitorId);

  try {
    fs.mkdirSync(dataDir, { recursive: true });
  } catch (e) {
    /* ignore */
  }

  return { visitorId, isOwner, dataDir };
}

export function getVisitorIdentity(rootDir, req, res) {
  return resolveScope(rootDir, req, res);
}

export default {
  VISITOR_COOKIE,
  createVisitorId,
  getVisitorId,
  resolveScope,
  getVisitorIdentity,
};
