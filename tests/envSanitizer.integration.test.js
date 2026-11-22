import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { sanitizeChildEnv } from '../server/lib/envSanitizer.js';

// Real end-to-end proof: a child process spawned with the sanitized
// environment must NOT see API secrets, but must still get normal variables.
test('spawned child process does not inherit API secrets', () => {
  const childEnv = sanitizeChildEnv({
    ...process.env,
    GEMINI_API_KEY: 'sk-should-not-leak',
    OPENROUTER_API_KEY: 'or-should-not-leak',
    FAL_KEY: 'fal-should-not-leak',
    KEEP_FLAG: 'keep-me',
  });

  const script =
    "console.log(JSON.stringify({gemini: process.env.GEMINI_API_KEY || null, " +
    "fal: process.env.FAL_KEY || null, keep: process.env.KEEP_FLAG || null, " +
    "path: process.env.PATH !== undefined}));";

  const r = spawnSync(process.execPath, ['-e', script], {
    encoding: 'utf8',
    env: childEnv,
    windowsHide: true,
  });

  assert.equal(r.status, 0, `child exited ${r.status}: ${r.stderr}`);
  const out = JSON.parse(r.stdout);
  assert.equal(out.gemini, null, 'GEMINI_API_KEY leaked to child');
  assert.equal(out.fal, null, 'FAL_KEY leaked to child');
  assert.equal(out.keep, 'keep-me', 'benign var should be preserved');
  assert.equal(out.path, true, 'PATH should be preserved so the child can run');
});
