import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGitHubRemote, getGitContext, createPullRequest } from '../server/lib/github.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('parseGitHubRemote: https with .git', () => {
  assert.deepEqual(parseGitHubRemote('https://github.com/Sanuu7/AndroidHarness.git'), {
    owner: 'Sanuu7',
    repo: 'AndroidHarness',
  });
});

test('parseGitHubRemote: ssh form', () => {
  assert.deepEqual(parseGitHubRemote('git@github.com:sanuj/test-repo.git'), {
    owner: 'sanuj',
    repo: 'test-repo',
  });
});

test('parseGitHubRemote: non-GitHub remote returns null', () => {
  assert.equal(parseGitHubRemote('https://gitlab.com/a/b.git'), null);
  assert.equal(parseGitHubRemote(''), null);
});

test('getGitContext resolves current branch without throwing', async () => {
  const ctx = await getGitContext(ROOT);
  assert.ok(ctx.head && ctx.head.length > 0, 'head branch should resolve');
  assert.ok(typeof ctx.owner === 'string' || ctx.owner === null);
});

test('createPullRequest without token fails safely before any network call', async () => {
  const r = await createPullRequest({ token: '', cwd: ROOT });
  assert.match(r.error, /token/i);
});
