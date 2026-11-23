/**
 * providers.js — Compatibility barrel for the LLM provider layer.
 *
 * The concrete provider classes now live in ./adapters/ and the provider
 * factory in ./router.js (Neon P1-2 llm/router+adapters decoupling). This
 * module re-exports the historical public surface so existing importers (the
 * agent engine, ai-utils routes, and tests) continue to work unchanged.
 */
export {
  LlmProvider,
  HarnessKeylessProvider,
  OpenAiCompatProvider,
  AnthropicProvider,
  GeminiProvider,
} from './adapters/index.js';
export { getProviderInstance } from './router.js';
export { isImageModel, isVideoModel, isMediaModel } from './catalog.js';
export { formatOpenAiMessages } from './format.js';
