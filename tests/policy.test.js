import { test } from 'node:test';
import assert from 'node:assert';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import {
  isPrivateHost,
  isAllowedCloneUrl,
  assertContainedWithin,
} from '../server/tools/policy.js';

test('isPrivateHost classifies private/reserved ranges', () => {
  assert.equal(isPrivateHost('127.0.0.1'), true);
  assert.equal(isPrivateHost('localhost'), true);
  assert.equal(isPrivateHost('10.0.0.5'), true);
  assert.equal(isPrivateHost('172.16.0.1'), true);
  assert.equal(isPrivateHost('172.31.255.255'), true);
  assert.equal(isPrivateHost('172.32.0.1'), false);
  assert.equal(isPrivateHost('169.254.169.254'), true); // cloud metadata
  assert.equal(isPrivateHost('192.168.1.1'), true);
  assert.equal(isPrivateHost('100.64.0.1'), true);
  assert.equal(isPrivateHost('8.8.8.8'), false);
  assert.equal(isPrivateHost('example.com'), false);
  assert.equal(isPrivateHost(''), true); // empty treated as not-remote
  assert.equal(isPrivateHost('::1'), true);
});

test('isAllowedCloneUrl rejects unsafe schemes/hosts, allows safe ones', () => {
  assert.equal(isAllowedCloneUrl('file:///etc/passwd'), false);
  assert.equal(isAllowedCloneUrl('https://192.168.0.5/repo.git'), false);
  assert.equal(isAllowedCloneUrl('https://github.com/org/repo.git'), true);
  assert.equal(isAllowedCloneUrl('git@github.com:org/repo.git'), true); // scp-style
  assert.equal(isAllowedCloneUrl('ftp://example.com/repo.git'), false);
  assert.equal(isAllowedCloneUrl(''), false);
});

test('assertContainedWithin keeps in-workspace paths (incl. sibling-confusable)', () => {
  const root = mkdtempSync(join(tmpdir(), 'policy-test-'));
  const nested = join(root, 'a', 'b');
  mkdirSync(nested, { recursive: true });
  writeFileSync(join(root, 'x.txt'), 'x');

  // relative path inside
  assert.deepEqual(assertContainedWithin(root, 'a/b'), { resolved: nested, rel: 'a' + sep + 'b' });
  // absolute path inside
  assert.deepEqual(assertContainedWithin(root, nested), { resolved: nested, rel: 'a' + sep + 'b' });
  // exact file
  const file = join(root, 'x.txt');
  assert.deepEqual(assertContainedWithin(root, file), { resolved: file, rel: 'x.txt' });
});

test('assertContainedWithin rejects paths outside the workspace', () => {
  const root = mkdtempSync(join(tmpdir(), 'policy-test2-'));
  const outside = tmpdir();
  assert.throws(() => assertContainedWithin(root, outside), /outside workspace/);
  assert.throws(() => assertContainedWithin(root, '..'), /outside workspace/);
});

test('assertContainedWithin rejects prefix-confusable sibling paths (Windows drive-aware)', () => {
  // Simulate the C:\proj vs C:\proj-other boundary bug: a path whose first
  // segment is a *different directory* whose name merely shares a prefix with
  // the workspace must never be treated as inside.
  const root = mkdtempSync(join(tmpdir(), 'proj-'));
  const sibling = root + '-other'; // e.g. C:\...\proj-abc vs C:\...\proj-abc-other
  mkdirSync(sibling, { recursive: true });
  assert.throws(() => assertContainedWithin(root, join(sibling, 'secret.txt')), /outside workspace/);
});
