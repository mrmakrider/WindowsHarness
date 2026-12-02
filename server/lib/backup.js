// Backup / restore for Windows Harness — upstream AndroidHarness "Chat backup"
// and "Encrypted settings backup" parity.
//
// Chat backup: plain JSON (sessions + messages), schema-validated on import.
// Settings backup: the full settings object serialized and encrypted with DPAPI
// as a blob, so provider keys survive a migration.
import fs from 'fs';
import path from 'path';
import os from 'os';
import { protectFile, unprotectFile, isDpapiAvailable } from './dpapi.js';

export const CHAT_BACKUP_VERSION = 1;
export const SETTINGS_BACKUP_VERSION = 1;
const SCHEMA = 'windows-harness/backup';

function sessionsFile(dataDir) {
  return path.join(dataDir, 'sessions.json');
}

export function loadSessions(dataDir) {
  try {
    const f = sessionsFile(dataDir);
    if (fs.existsSync(f)) {
      const list = JSON.parse(fs.readFileSync(f, 'utf-8'));
      return Array.isArray(list) ? list : [];
    }
  } catch {}
  return [];
}

export function saveSessions(dataDir, sessions) {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(sessionsFile(dataDir), JSON.stringify(sessions, null, 2), 'utf-8');
}

function validateSession(s) {
  return s && typeof s === 'object' && typeof s.id === 'string' && Array.isArray(s.messages);
}

/**
 * Build a chat backup payload.
 * @param {string} dataDir
 * @returns {object} { schema, version, kind, exportedAt, sessions }
 */
export function exportChats(dataDir) {
  const sessions = loadSessions(dataDir);
  return {
    schema: SCHEMA,
    version: CHAT_BACKUP_VERSION,
    kind: 'chat',
    exportedAt: new Date().toISOString(),
    sessions,
  };
}

/**
 * Validate a chat backup payload without mutating anything.
 * @param {object} payload
 * @returns {{ok:boolean, error?:string, count?:number}}
 */
export function validateChatBackup(payload) {
  if (!payload || typeof payload !== 'object') return { ok: false, error: 'Payload is not an object.' };
  if (payload.kind !== 'chat') return { ok: false, error: 'Not a chat backup payload.' };
  if (!Array.isArray(payload.sessions)) return { ok: false, error: 'Missing sessions array.' };
  for (const s of payload.sessions) {
    if (!validateSession(s)) return { ok: false, error: 'A session is malformed (needs id + messages array).' };
  }
  return { ok: true, count: payload.sessions.length };
}

/**
 * Import a chat backup.
 * @param {string} dataDir
 * @param {object} payload validated payload
 * @param {object} opts { mode: 'replace'|'merge'|'skip'|'keep_both', selectedIds?: string[] }
 * @returns {{ok:boolean, imported?:number, skipped?:number, error?:string}}
 */
export function importChats(dataDir, payload, { mode = 'replace', selectedIds = null } = {}) {
  const v = validateChatBackup(payload);
  if (!v.ok) return v;

  const filterSet = Array.isArray(selectedIds) && selectedIds.length > 0 ? new Set(selectedIds) : null;
  const incoming = filterSet ? payload.sessions.filter(s => filterSet.has(s.id)) : payload.sessions;
  let imported = 0;
  let skipped = 0;

  if (mode === 'merge') {
    const existing = loadSessions(dataDir);
    const byId = new Map(existing.filter(s => s && s.id).map(s => [s.id, s]));
    for (const s of incoming) {
      byId.set(s.id, s);
      imported++;
    }
    saveSessions(dataDir, Array.from(byId.values()));
  } else if (mode === 'skip') {
    const existing = loadSessions(dataDir);
    const byId = new Map(existing.filter(s => s && s.id).map(s => [s.id, s]));
    for (const s of incoming) {
      if (byId.has(s.id)) {
        skipped++;
      } else {
        byId.set(s.id, s);
        imported++;
      }
    }
    saveSessions(dataDir, Array.from(byId.values()));
  } else if (mode === 'keep_both') {
    const existing = loadSessions(dataDir);
    const existingIds = new Set(existing.filter(s => s && s.id).map(s => s.id));
    const merged = [...existing];
    for (const s of incoming) {
      if (existingIds.has(s.id)) {
        const copyId = `${s.id}_copy_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
        merged.push({ ...s, id: copyId, title: `${s.title || 'Conversation'} (copy)` });
      } else {
        merged.push(s);
      }
      imported++;
    }
    saveSessions(dataDir, merged);
  } else {
    imported = incoming.length;
    saveSessions(dataDir, incoming);
  }
  return { ok: true, imported, skipped, mode };
}

/**
 * Export settings as an encrypted DPAPI blob (base64). If DPAPI is
 * unavailable, returns { ok:false, plaintext } so the caller can warn.
 * @param {object} settingsObj full settings object
 * @param {object} opts { tmpDir }
 * @returns {Promise<{ok:boolean, payload?:string, error?:string}>}
 */
export async function exportSettingsEncrypted(settingsObj, { tmpDir } = {}) {
  const dir = tmpDir || fs.mkdtempSync(path.join(os.tmpdir(), 'wh-backup-'));
  const src = path.join(dir, 'settings.plain');
  const dst = path.join(dir, 'settings.dpapi');
  const plain = Buffer.from(JSON.stringify(settingsObj), 'utf-8');
  fs.writeFileSync(src, plain);
  if (!isDpapiAvailable()) {
    return { ok: false, error: 'DPAPI unavailable on this machine; cannot encrypt settings backup.' };
  }
  const prot = protectFile(src, dst);
  if (!prot.ok) return { ok: false, error: prot.error };
  const encrypted = fs.readFileSync(dst);
  return {
    ok: true,
    payload: encrypted.toString('base64'),
    version: SETTINGS_BACKUP_VERSION,
    schema: SCHEMA,
    kind: 'settings',
  };
}

/**
 * Restore settings from an encrypted DPAPI blob.
 * @param {string} b64 base64 DPAPI ciphertext
 * @param {object} opts { tmpDir }
 * @returns {Promise<{ok:boolean, settings?:object, error?:string}>}
 */
export async function importSettingsEncrypted(b64, { tmpDir } = {}) {
  const dir = tmpDir || fs.mkdtempSync(path.join(os.tmpdir(), 'wh-backup-'));
  const src = path.join(dir, 'settings.dpapi');
  const dst = path.join(dir, 'settings.plain');
  fs.writeFileSync(src, Buffer.from(b64, 'base64'));
  if (!isDpapiAvailable()) {
    return { ok: false, error: 'DPAPI unavailable; cannot decrypt settings backup.' };
  }
  const un = unprotectFile(src, dst);
  if (!un.ok) return { ok: false, error: un.error };
  try {
    const settings = JSON.parse(fs.readFileSync(dst, 'utf-8'));
    if (!settings || typeof settings !== 'object') {
      return { ok: false, error: 'Decrypted settings is not an object.' };
    }
    return { ok: true, settings };
  } catch (e) {
    return { ok: false, error: `Decrypted settings is not valid JSON: ${e.message}` };
  }
}
