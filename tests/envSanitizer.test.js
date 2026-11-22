import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeChildEnv, isSecretKey } from '../server/lib/envSanitizer.js';

test('isSecretKey flags well-known provider credentials', () => {
  for (const key of [
    'GEMINI_API_KEY',
    'OPENROUTER_API_KEY',
    'ANTHROPIC_API_KEY',
    'OPENAI_API_KEY',
    'FAL_KEY',
    'HF_TOKEN',
    'CF_API_TOKEN',
    'IMAGE_API_KEY',
    'VIDEO_API_KEY',
    'AWS_SECRET_ACCESS_KEY',
    'AWS_ACCESS_KEY_ID',
    'GOOGLE_APPLICATION_CREDENTIALS',
    'DB_PASSWORD',
    'SOME_PRIVATE_KEY',
    'MY_TOKEN',
    'X_API_KEY',
  ]) {
    assert.equal(isSecretKey(key), true, `expected ${key} to be treated as a secret`);
  }
});

test('isSecretKey does not flag benign variables', () => {
  for (const key of ['PATH', 'HOME', 'NODE_ENV', 'LANG', 'USERNAME', 'SYSTEMROOT', 'EDITOR', 'SHELL']) {
    assert.equal(isSecretKey(key), false, `expected ${key} to be kept`);
  }
});

test('sanitizeChildEnv strips secrets but preserves the rest', () => {
  const env = {
    PATH: 'C:\\Windows\\System32',
    HOME: 'C:\\Users\\test',
    NODE_ENV: 'development',
    GEMINI_API_KEY: 'sk-test-123',
    OPENROUTER_API_KEY: 'or-test-abc',
    FAL_KEY: 'fal-test',
    HF_TOKEN: 'hf_test',
    AWS_SECRET_ACCESS_KEY: 'aws-secret',
    DB_PASSWORD: 'not-so-secret',
    KEEP_FLAG: '1',
  };
  const out = sanitizeChildEnv(env);
  assert.equal(out.PATH, env.PATH);
  assert.equal(out.HOME, env.HOME);
  assert.equal(out.NODE_ENV, 'development');
  assert.equal(out.KEEP_FLAG, '1');
  assert.equal('GEMINI_API_KEY' in out, false);
  assert.equal('OPENROUTER_API_KEY' in out, false);
  assert.equal('FAL_KEY' in out, false);
  assert.equal('HF_TOKEN' in out, false);
  assert.equal('AWS_SECRET_ACCESS_KEY' in out, false);
  assert.equal('DB_PASSWORD' in out, false);
});

test('sanitizeChildEnv does not mutate the input environment', () => {
  const env = { PATH: '/bin', GEMINI_API_KEY: 'x' };
  const before = JSON.stringify(env);
  sanitizeChildEnv(env);
  assert.equal(JSON.stringify(env), before);
});
