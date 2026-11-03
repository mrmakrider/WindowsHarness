import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assessCommandSafety, maskSecrets, maskSecretsInObject } from '../server/lib/security.js';

test('assessCommandSafety flags destructive rm -rf', () => {
  const r = assessCommandSafety('rm -rf ./node_modules');
  assert.equal(r.blocked, true);
  assert.ok(r.reasons.includes('destructive'));
});

test('assessCommandSafety flags recursive Remove-Item', () => {
  const r = assessCommandSafety('Remove-Item -Path .\\dist -Recurse -Force');
  assert.equal(r.blocked, true);
});

test('assessCommandSafety flags format/diskpart', () => {
  assert.equal(assessCommandSafety('format C:').blocked, true);
  assert.equal(assessCommandSafety('diskpart').blocked, true);
});

test('assessCommandSafety flags fork bomb syntax', () => {
  const r = assessCommandSafety(':(){ :|:& };:');
  assert.equal(r.blocked, true);
});

test('assessCommandSafety flags git push as risky (not blocked)', () => {
  const r = assessCommandSafety('git push origin main');
  assert.equal(r.blocked, false);
  assert.equal(r.risky, true);
  assert.ok(r.reasons.includes('risky-operational'));
});

test('assessCommandSafety allows benign commands', () => {
  const r = assessCommandSafety('npm run build');
  assert.equal(r.blocked, false);
  assert.equal(r.risky, false);
  assert.equal(r.reasons.length, 0);
});

test('assessCommandSafety handles non-string input', () => {
  assert.equal(assessCommandSafety(null).blocked, false);
  assert.equal(assessCommandSafety(undefined).risky, false);
  assert.equal(assessCommandSafety(42).blocked, false);
});

test('maskSecrets masks OpenAI-style key keeping tail', () => {
  const masked = maskSecrets('key=sk-abcdef1234567890abcdef1234567890abcdef12');
  assert.equal(masked.includes('sk-abcdef1234567890abcdef1234567890abcdef12'), false);
  assert.ok(masked.includes('•'), 'masked value should carry the mask marker');
  assert.ok(
    masked.length < 'sk-abcdef1234567890abcdef1234567890abcdef12'.length,
    'masked value should be shorter than the source',
  );
  assert.ok(masked.includes('...') || masked.includes('…'), 'masked value should carry an ellipsis');
});

test('maskSecrets masks GitHub token', () => {
  const token = 'ghp_1234567890abcdefghijklmnopqrstuvwxyzAB';
  const masked = maskSecrets(`token ${token}`);
  assert.equal(masked.includes(token), false);
});

test('maskSecrets leaves short ordinary strings intact', () => {
  assert.equal(maskSecrets('hello world'), 'hello world');
});

test('maskSecretsInObject recurses into nested strings only', () => {
  const input = {
    provider: 'openai',
    apiKey: 'sk-abcdef1234567890abcdef1234567890abcdef12',
    nested: { tokens: ['ghp_1234567890abcdefghijklmnopqrstuvwxyzAB'] },
    count: 3,
  };
  const out = maskSecretsInObject(input);
  assert.equal(out.apiKey.includes('sk-abcdef1234567890abcdef1234567890abcdef12'), false);
  assert.equal(out.nested.tokens[0].includes('ghp_1234567890abcdefghijklmnopqrstuvwxyzAB'), false);
  assert.equal(out.count, 3, 'numbers must pass through unchanged');
  assert.equal(out.provider, 'openai');
});
