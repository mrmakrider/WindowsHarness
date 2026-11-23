/**
 * router.js — LLM provider factory.
 *
 * Part of the Neon P1-2 (llm/router+adapters) decoupling. Maps a provider type
 * string to the concrete adapter instance. Extracted verbatim from
 * server/llm/providers.js.
 */
import { AnthropicProvider, GeminiProvider, OpenAiCompatProvider } from './adapters/index.js';

/**
 * Resolve a provider instance for the given provider type.
 *
 * @param {string} providerType - 'ANTHROPIC' | 'GEMINI' | 'OPENAI_COMPAT'
 * @returns {import('./adapters/base.js').LlmProvider}
 */
export function getProviderInstance(providerType) {
  switch (providerType) {
    case 'ANTHROPIC':
      return new AnthropicProvider();
    case 'GEMINI':
      return new GeminiProvider();
    case 'OPENAI_COMPAT':
    default:
      return new OpenAiCompatProvider();
  }
}
