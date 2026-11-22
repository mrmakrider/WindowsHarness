import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { autoVerify } from '../server/lib/verify.js';

function makeProjectWithPackageJson() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-test-'));
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({
      name: 'verify-test',
      version: '1.0.0',
      scripts: {
        test: 'node -e "process.exit(0)"',
        lint: 'node -e "process.exit(1)"',
        build: 'node -e "process.exit(0)"',
      },
    }),
  );
  return dir;
}

test('autoVerify runs test/lint/build and reports outcomes', async () => {
  const dir = makeProjectWithPackageJson();
  try {
    const checks = await autoVerify(dir);
    const kinds = checks.map(c => c.kind);
    assert.ok(kinds.includes('test'));
    assert.ok(kinds.includes('lint'));
    assert.ok(kinds.includes('build'));

    const testCheck = checks.find(c => c.kind === 'test');
    const lintCheck = checks.find(c => c.kind === 'lint');
    const buildCheck = checks.find(c => c.kind === 'build');

    assert.equal(testCheck.passed, true);
    assert.equal(lintCheck.passed, false); // our lint script intentionally exits 1
    assert.equal(buildCheck.passed, true);
    assert.ok(lintCheck.exitCode !== null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('autoVerify respects only filter', async () => {
  const dir = makeProjectWithPackageJson();
  try {
    const lintOnly = await autoVerify(dir, { only: 'lint' });
    assert.deepEqual(
      lintOnly.map(c => c.kind),
      ['lint'],
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
