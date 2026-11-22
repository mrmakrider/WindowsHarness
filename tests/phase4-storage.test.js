import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

import { StorageScanner, StorageCategory, formatBytes, isPathContained } from '../server/lib/storageScanner.js';

test('Storage: formatBytes helper formats byte values correctly', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1024), '1.0 KB');
  assert.equal(formatBytes(1024 * 1024), '1.0 MB');
  assert.equal(formatBytes(1024 * 1024 * 1024 * 2.5), '2.5 GB');
  assert.equal(formatBytes(null), '0 B');
});

test('Storage: isPathContained enforces strict tree containment and rejects escapes', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'storage-test-contained-'));
  try {
    const sub = path.join(tmp, 'sub');
    fs.mkdirSync(sub);
    const file = path.join(sub, 'test.txt');
    fs.writeFileSync(file, 'hello');

    // Valid child inside anchor
    assert.equal(isPathContained(tmp, sub), true);
    assert.equal(isPathContained(tmp, file), true);

    // Anchor itself cannot be target
    assert.equal(isPathContained(tmp, tmp), false);

    // Outside path rejected
    const outside = path.join(os.tmpdir(), 'other.txt');
    assert.equal(isPathContained(tmp, outside), false);

    // Symlinks inside or at target are rejected
    const symTarget = path.join(tmp, 'symlink-dir');
    try {
      fs.symlinkSync(sub, symTarget, 'junction');
      assert.equal(isPathContained(tmp, symTarget), false);
    } catch {
      // Junction/symlink might require admin on some Windows environments
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Storage: measurePath accurately calculates bytes and deduplicates file identities', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'storage-test-measure-'));
  try {
    const file1 = path.join(tmp, 'f1.txt');
    const file2 = path.join(tmp, 'f2.txt');
    fs.writeFileSync(file1, '1234567890'); // 10 bytes
    fs.writeFileSync(file2, '12345'); // 5 bytes

    const scanner = new StorageScanner({ workspaceRoot: tmp, dataDir: tmp });
    const res = await scanner.measurePath(tmp);

    assert.equal(res.exists, true);
    assert.equal(res.files, 2);
    assert.equal(res.bytes, 15);
    assert.equal(res.alreadyCounted, 0);

    // Deduplication check: measuring again with same identities set counts them as alreadyCounted
    const identities = new Set();
    const res1 = await scanner.measurePath(file1, { identities });
    assert.equal(res1.bytes, 10);
    assert.equal(res1.alreadyCounted, 0);

    const res2 = await scanner.measurePath(file1, { identities });
    assert.equal(res2.bytes, 0);
    assert.equal(res2.alreadyCounted, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Storage: measurePath handles non-existent paths gracefully', async () => {
  const scanner = new StorageScanner({ workspaceRoot: process.cwd() });
  const missing = path.join(process.cwd(), 'does-not-exist-' + Date.now());
  const res = await scanner.measurePath(missing);
  assert.equal(res.exists, false);
  assert.equal(res.bytes, 0);
  assert.equal(res.files, 0);
});

test('Storage: scan and getInventory aggregate categories, cache results, and identify candidates', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'storage-test-scan-'));
  const tmpData = path.join(tmpRoot, '.harness-data');
  fs.mkdirSync(tmpData, { recursive: true });

  try {
    // Populate dummy directories
    const browserCache = path.join(tmpData, 'browser-profile', 'Default', 'Cache');
    fs.mkdirSync(browserCache, { recursive: true });
    fs.writeFileSync(path.join(browserCache, 'data_0'), 'cached web payload');

    const benchTmp = path.join(tmpRoot, 'bench-tmp');
    fs.mkdirSync(benchTmp, { recursive: true });
    fs.writeFileSync(path.join(benchTmp, 'run1.json'), '{"benchmark": true}');

    const userSkills = path.join(tmpData, 'skills');
    fs.mkdirSync(userSkills, { recursive: true });
    fs.writeFileSync(path.join(userSkills, 'my-skill.md'), '# Skill');

    const scanner = new StorageScanner({
      workspaceRoot: tmpRoot,
      dataDir: tmpData,
      cacheTtlMs: 5000,
    });

    const inventory = await scanner.scan();
    assert.ok(inventory.totalBytes > 0);
    assert.ok(inventory.totalFiles >= 3);
    assert.ok(inventory.categories[StorageCategory.CACHES].bytes > 0);
    assert.ok(inventory.categories[StorageCategory.SKILLS].bytes > 0);

    // Verify candidates detected
    assert.ok(inventory.candidates.length >= 2);
    const candidateIds = inventory.candidates.map(c => c.id);
    assert.ok(candidateIds.includes('candidate_browser_cache'));
    assert.ok(candidateIds.includes('candidate_bench_tmp'));

    // Cache verification
    const inv2 = await scanner.getInventory({ refresh: false });
    assert.equal(inv2.timestamp, inventory.timestamp);

    // Clean candidates
    const cleanRes = await scanner.cleanCandidates(['candidate_bench_tmp']);
    assert.equal(cleanRes.success, true);
    assert.ok(cleanRes.reclaimedBytes > 0);
    assert.ok(cleanRes.deletedFiles >= 1);
    assert.equal(fs.existsSync(path.join(benchTmp, 'run1.json')), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
