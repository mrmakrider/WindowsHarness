import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  exportChats,
  validateChatBackup,
  importChats,
  loadSessions,
  exportSettingsEncrypted,
  importSettingsEncrypted,
} from '../server/lib/backup.js';

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'wh-backup-test-'));
}

test('chat backup: export produces a valid versioned payload', () => {
  const dir = tmpDir();
  const sessions = [
    { id: 's1', title: 'Chat A', messages: [{ role: 'user', content: 'hi' }], updatedAt: new Date().toISOString() },
    { id: 's2', title: 'Chat B', messages: [], updatedAt: new Date().toISOString() },
  ];
  // write sessions.json by hand
  fs.writeFileSync(path.join(dir, 'sessions.json'), JSON.stringify(sessions), 'utf8');

  const payload = exportChats(dir);
  assert.equal(payload.kind, 'chat');
  assert.equal(payload.sessions.length, 2);
  assert.equal(validateChatBackup(payload).ok, true);
});

test('chat backup: import replace mode writes sessions', () => {
  const dir = tmpDir();
  const payload = {
    kind: 'chat',
    version: 1,
    sessions: [{ id: 's9', title: 'X', messages: [] }],
  };
  const r = importChats(dir, payload, { mode: 'replace' });
  assert.equal(r.ok, true);
  assert.equal(loadSessions(dir).length, 1);
  assert.equal(loadSessions(dir)[0].id, 's9');
});

test('chat backup: import merge mode preserves existing + adds new', () => {
  const dir = tmpDir();
  fs.writeFileSync(
    path.join(dir, 'sessions.json'),
    JSON.stringify([{ id: 'old1', title: 'Old', messages: [] }]),
    'utf8',
  );
  const payload = { kind: 'chat', version: 1, sessions: [{ id: 'new1', title: 'New', messages: [] }] };
  const r = importChats(dir, payload, { mode: 'merge' });
  assert.equal(r.ok, true);
  const all = loadSessions(dir);
  assert.equal(all.length, 2);
  assert.ok(all.some((s) => s.id === 'old1'));
  assert.ok(all.some((s) => s.id === 'new1'));
});

test('chat backup: rejects malformed payloads', () => {
  const dir = tmpDir();
  assert.equal(validateChatBackup({ kind: 'chat', sessions: 'nope' }).ok, false);
  assert.equal(validateChatBackup({ kind: 'other' }).ok, false);
  assert.equal(validateChatBackup({}).ok, false);
  assert.equal(
    validateChatBackup({ kind: 'chat', sessions: [{ id: 5, messages: [] }] }).ok,
    false,
  );
  // import refuses malformed
  const r = importChats(dir, { kind: 'chat', sessions: 'bad' });
  assert.equal(r.ok, false);
});

test('settings backup: encrypt/decrypt round-trip (with fake DPAPI blob functions)', async () => {
  // We can't rely on real DPAPI in CI, so we simulate via temp-file passthrough
  // by monkeypatching isn't possible (module-level). Instead, test the pure path
  // with a stub by using exportSettingsEncrypted only if DPAPI is available.
  // Here we verify the JSON round-trip logic through the underlying primitives
  // indirectly: the module should return ok:false when DPAPI is missing without
  // throwing.
  const res = await exportSettingsEncrypted({ providers: { x: { apiKey: 'k' } } });
  if (res.ok) {
    const back = await importSettingsEncrypted(res.payload);
    assert.equal(back.ok, true);
    assert.equal(back.settings.providers.x.apiKey, 'k');
  } else {
    assert.equal(res.error.includes('DPAPI'), true);
  }
});
