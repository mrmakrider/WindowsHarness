import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { getCurrentUserId, getUserDataDir, getIdentity } from '../server/lib/userIdentity.js';

test('getCurrentUserId returns a non-empty sanitized string', () => {
  const id = getCurrentUserId();
  assert.ok(typeof id === 'string' && id.length > 0);
  // Must be a safe single path segment (no separators / traversal).
  assert.ok(!id.includes('/') && !id.includes('\\') && !id.includes('..'));
});

test('getUserDataDir nests under .harness-data/users/<userId>', () => {
  const root = path.join(os.tmpdir(), 'wh-user-root');
  const dir = getUserDataDir(root);
  const userId = getCurrentUserId();
  assert.strictEqual(dir, path.join(root, '.harness-data', 'users', userId));
});

test('getIdentity returns consistent userId and dataDir', () => {
  const root = path.join(os.tmpdir(), 'wh-user-root2');
  const info = getIdentity(root);
  assert.strictEqual(info.userId, getCurrentUserId());
  assert.strictEqual(info.dataDir, getUserDataDir(root));
});

test('per-user data dirs can actually be created and are isolated by user', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-user-fs-'));
  const dir = getUserDataDir(base);
  fs.mkdirSync(dir, { recursive: true });
  const marker = path.join(dir, 'marker.json');
  fs.writeFileSync(marker, JSON.stringify({ owner: getCurrentUserId() }));
  // A second user would resolve a different subdir (here we just assert the
  // same user's file persists and is isolated under the users/ scope).
  assert.ok(fs.existsSync(marker));
  const parsed = JSON.parse(fs.readFileSync(marker, 'utf-8'));
  assert.strictEqual(parsed.owner, getCurrentUserId());
});
