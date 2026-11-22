import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveProvider } from '../src/api.js';

const PROVIDER = 'deepseek';
const mockProfile = {
  provider: PROVIDER,
  id: `${PROVIDER}@demo`,
  userDataDir: 'C:/tmp/deepseek'
};

test('resolveProvider for deepseek returns WebProvider', () => {
  const provider = resolveProvider(mockProfile);
  // Class name should be WebProvider (since deepseek uses base WebProvider)
  assert.equal(provider.constructor.name, 'WebProvider');
});

test('WebProvider spec for deepseek includes required selectors', () => {
  const provider = resolveProvider(mockProfile);
  const spec = provider.spec;
  assert.ok(spec.url.includes('chat.deepseek.com'), 'URL should point to chat.deepseek.com');
  assert.ok(spec.composer, 'composer selector should exist');
  assert.ok(spec.send, 'send selector should exist');
  assert.ok(spec.response, 'response selector should exist');
});
