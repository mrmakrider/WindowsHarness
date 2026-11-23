import test from 'node:test';
import assert from 'node:assert/strict';

// Canonical modules (the new home after the Neon P1-2 split)
import { getProviderInstance } from '../server/llm/router.js';
import {
  LlmProvider,
  HarnessKeylessProvider,
  OpenAiCompatProvider,
  AnthropicProvider,
  GeminiProvider,
} from '../server/llm/adapters/index.js';

// Legacy barrel — must re-export the same class identities
import {
  LlmProvider as BarrelLlmProvider,
  HarnessKeylessProvider as BarrelHarnessKeylessProvider,
  OpenAiCompatProvider as BarrelOpenAiCompatProvider,
  AnthropicProvider as BarrelAnthropicProvider,
  GeminiProvider as BarrelGeminiProvider,
  getProviderInstance as BarrelGetProviderInstance,
  isImageModel,
  isVideoModel,
  isMediaModel,
  formatOpenAiMessages,
} from '../server/llm/providers.js';

test('getProviderInstance maps provider types to the correct adapters', () => {
  const anthropic = getProviderInstance('ANTHROPIC');
  const gemini = getProviderInstance('GEMINI');
  const openai = getProviderInstance('OPENAI_COMPAT');
  const fallback = getProviderInstance('UNKNOWN_TYPE');

  assert.ok(anthropic instanceof AnthropicProvider);
  assert.ok(gemini instanceof GeminiProvider);
  assert.ok(openai instanceof OpenAiCompatProvider);
  assert.ok(fallback instanceof OpenAiCompatProvider, 'unknown type should default to OpenAI-compat');
});

test('all adapters extend the base LlmProvider and implement streamChat', () => {
  for (const ctor of [HarnessKeylessProvider, OpenAiCompatProvider, AnthropicProvider, GeminiProvider]) {
    const instance = new ctor();
    assert.ok(instance instanceof LlmProvider, `${ctor.name} should extend LlmProvider`);
    assert.equal(typeof instance.streamChat, 'function', `${ctor.name}.streamChat should exist`);
  }
});

test('providers.js barrel re-exports identical class identities (no divergent copies)', () => {
  assert.equal(BarrelLlmProvider, LlmProvider);
  assert.equal(BarrelHarnessKeylessProvider, HarnessKeylessProvider);
  assert.equal(BarrelOpenAiCompatProvider, OpenAiCompatProvider);
  assert.equal(BarrelAnthropicProvider, AnthropicProvider);
  assert.equal(BarrelGeminiProvider, GeminiProvider);
});

test('providers.js barrel re-exports factory + helper modules', () => {
  assert.equal(typeof BarrelGetProviderInstance, 'function');
  assert.equal(BarrelGetProviderInstance('GEMINI') instanceof GeminiProvider, true);
  assert.equal(typeof isImageModel, 'function');
  assert.equal(typeof isVideoModel, 'function');
  assert.equal(typeof isMediaModel, 'function');
  assert.equal(typeof formatOpenAiMessages, 'function');
});

test('classifiers still behave as before through the barrel', () => {
  assert.equal(isImageModel('agnes-image-2.5-flash'), true);
  assert.equal(isVideoModel('veo-3.0-generate-001'), true);
  assert.equal(isMediaModel('sora-2'), true);
  assert.equal(isImageModel('gpt-4o'), false);
  assert.equal(isVideoModel('gpt-4o'), false);
});
