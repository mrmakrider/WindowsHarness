import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import os from 'os';
import {
  registerAccount,
  authenticatePassword,
  verifyPassword,
  hashPassword,
  createSession,
  getUserByToken,
  destroySession,
  listAccounts,
} from '../server/lib/auth.js';
import { getUserDataDir } from '../server/lib/userIdentity.js';

function tmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'wh-auth-root-'));
}

test('hashPassword/verifyPassword round-trips and rejects wrong password', () => {
  const stored = hashPassword('s3cret');
  assert.ok(verifyPassword('s3cret', stored));
  assert.ok(!verifyPassword('wrong', stored));
  assert.ok(!verifyPassword('s3cret', 'bad')); // malformed stored
});

test('first registered account claims the OS-user (legacy) archive', () => {
  const root = tmpRoot();
  const r = registerAccount(root, { username: 'Alice', password: 'pass1234' });
  assert.ok(!r.error);
  assert.strictEqual(r.user.username, 'Alice');
  assert.strictEqual(r.user.dataDir, getUserDataDir(root));
  assert.strictEqual(r.user.claimedLegacy, true);
});

test('second account gets an isolated per-account directory', () => {
  const root = tmpRoot();
  registerAccount(root, { username: 'Alice', password: 'pass1234' });
  const r2 = registerAccount(root, { username: 'Bob', password: 'pass4321' });
  assert.ok(!r2.error);
  assert.notStrictEqual(r2.user.dataDir, getUserDataDir(root));
  assert.ok(r2.user.dataDir.includes(path.sep + 'accounts' + path.sep));
});

test('usernames are case-insensitive and sanitized', () => {
  const root = tmpRoot();
  registerAccount(root, { username: 'Alice', password: 'pass1234' });
  const dup = registerAccount(root, { username: ' ALICE ', password: 'x' });
  assert.ok(dup.error);
});

test('authenticatePassword verifies credentials', () => {
  const root = tmpRoot();
  registerAccount(root, { username: 'Carol', password: 'hunter22' });
  const ok = authenticatePassword(root, { username: 'carol', password: 'hunter22' });
  assert.ok(!ok.error);
  const bad = authenticatePassword(root, { username: 'carol', password: 'nope' });
  assert.ok(bad.error);
});

test('session tokens are created, resolved, and destroyed', () => {
  const root = tmpRoot();
  const r = registerAccount(root, { username: 'Dave', password: 'pass9876' });
  const token = createSession(root, r.user.id);
  const user = getUserByToken(root, token);
  assert.ok(user);
  assert.strictEqual(user.id, r.user.id);
  destroySession(root, token);
  assert.strictEqual(getUserByToken(root, token), null);
});

test('listAccounts reflects registered users', () => {
  const root = tmpRoot();
  registerAccount(root, { username: 'Eve', password: 'pass1111' });
  registerAccount(root, { username: 'Frank', password: 'pass2222' });
  assert.strictEqual(listAccounts(root).length, 2);
});
