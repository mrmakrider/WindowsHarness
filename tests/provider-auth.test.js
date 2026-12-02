import test from 'node:test';
import assert from 'node:assert/strict';
import { providerAuthHeaders, resolveProviderApiKey } from '../server/llm/auth.js';
import { ConfigManager, REDACTED_SECRET } from '../server/config.js';

test('saved provider key is reused when the settings form omits or redacts it', () => {
  assert.equal(resolveProviderApiKey(undefined, 'saved-token'), 'saved-token');
  assert.equal(resolveProviderApiKey('', 'saved-token'), 'saved-token');
  assert.equal(resolveProviderApiKey(REDACTED_SECRET, 'saved-token'), 'saved-token');
});

test('explicit key replaces saved key while keyless placeholders are not sent', () => {
  assert.equal(resolveProviderApiKey('new-token', 'saved-token'), 'new-token');
  assert.equal(resolveProviderApiKey('harness-keyless', 'saved-token'), 'saved-token');
  assert.equal(resolveProviderApiKey(REDACTED_SECRET, ''), '');
});

test('provider auth headers use Anthropic API-key scheme and Bearer for OpenAI-compatible providers', () => {
  assert.deepEqual(providerAuthHeaders('anthropic', 'anthropic-secret'), {
    'x-api-key': 'anthropic-secret',
    'anthropic-version': '2023-06-01',
  });
  assert.deepEqual(providerAuthHeaders('openai', 'openai-secret'), { Authorization: 'Bearer openai-secret' });
  assert.deepEqual(providerAuthHeaders('custom', 'Bearer custom-secret'), { Authorization: 'Bearer custom-secret' });
});

test('saving redacted provider settings preserves the previously saved API key', () => {
  const manager = new ConfigManager();
  manager.saveSettings({ providers: { openai: { ...manager.getSettings().providers.openai, apiKey: 'saved-token' } } });
  manager.saveSettings({ providers: { openai: { ...manager.getRedactedSettings().providers.openai, apiKey: REDACTED_SECRET } } });
  assert.equal(manager.getSettings().providers.openai.apiKey, 'saved-token');
});
