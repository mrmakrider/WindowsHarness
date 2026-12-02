/**
 * openai-compat.js — OpenAiCompatProvider adapter.
 *
 * Extracted verbatim from server/llm/providers.js (Neon P1-2
 * llm/router+adapters decoupling). Handles OpenAI-compatible endpoints including
 * Cloudflare Workers AI, Microsoft MAI/Foundry, OpenRouter, Kilo, and local
 * (Ollama/LM Studio) servers.
 */
import { LlmProvider } from './base.js';
import { parseOpenAiSseStream } from './parseSse.js';
import { isImageModel, isVideoModel } from '../catalog.js';
import { formatOpenAiMessages } from '../format.js';
import { formatProviderHttpError } from '../providerErrors.js';
import { isFreeRateLimitFailure, parseRetryAfterSeconds } from '../../lib/streamRetry.js';

export class OpenAiCompatProvider extends LlmProvider {
  async streamChat(params, onEvent) {
    const { config, systemPrompt, messages, tools, options, signal } = params;
    let baseUrl = config.baseUrl || 'https://api.openai.com/v1';
    const isCloudflare = config.id === 'cloudflare' || baseUrl.includes('cloudflare.com');
    if (isCloudflare) {
      const accountId = (config.accountId || '').trim();
      if (accountId) {
        baseUrl = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1`;
      }
    }
    // Microsoft MAI (Foundry / Azure AI Inference) — OpenAI-compatible /mai/v1.
    const isMai =
      config.isMicrosoftMai ||
      config.id === 'microsoftMai' ||
      baseUrl.includes('services.ai.azure.com') ||
      baseUrl.includes('/mai/v1');
    if (isMai) {
      const envEndpoint = (process.env.MAI_FOUNDRY_ENDPOINT || '').trim();
      if ((!config.baseUrl || !config.baseUrl.trim()) && envEndpoint) baseUrl = envEndpoint;
      if (!baseUrl.includes('/mai/v1')) {
        baseUrl = baseUrl.replace(/\/+$/, '') + '/mai/v1';
      }
    }
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const url = cleanBase.endsWith('/chat/completions') ? cleanBase : `${cleanBase}/chat/completions`;
    const model = options?.model || config.defaultModel;

    // Pre-emptive smart routing: If the model is an image or video model, route directly to the generator
    if (isImageModel(model)) {
      return await this.handleImageGeneration(params, onEvent);
    }
    if (isVideoModel(model)) {
      return await this.handleVideoGeneration(params, onEvent);
    }

    const formattedMessages = formatOpenAiMessages(systemPrompt, messages);

    const body = {
      model,
      messages: formattedMessages,
      stream: config.stream !== false,
    };

    if (config.temperature !== undefined && config.temperature !== '' && !Number.isNaN(Number(config.temperature))) {
      body.temperature = Number(config.temperature);
    }
    if (config.topP !== undefined && config.topP !== '' && !Number.isNaN(Number(config.topP))) {
      body.top_p = Number(config.topP);
    }
    if (config.maxTokens !== undefined && config.maxTokens !== '' && !Number.isNaN(Number(config.maxTokens))) {
      body.max_tokens = Number(config.maxTokens);
    }

    // MAI reasoning models (Thinking, Cyber) use max_completion_tokens rather
    // than max_tokens; leave max_tokens for plain chat models.
    if (isMai && typeof body.max_tokens === 'number') {
      body.max_completion_tokens = body.max_tokens;
      delete body.max_tokens;
    }

    const thinkingLevel = options?.thinkingLevel || config?.thinkingLevel;
    const modelMeta = Array.isArray(config?.models) ? config.models.find(m => m && m.id === model) : null;
    const supportsEffort =
      /^o1|^o3|^o4|gpt-5/i.test(model) ||
      Boolean(modelMeta?.reasoning) ||
      (Array.isArray(modelMeta?.supportedEfforts) && modelMeta.supportedEfforts.length > 0);
    if (thinkingLevel && thinkingLevel !== 'off' && supportsEffort) {
      body.reasoning_effort = thinkingLevel;
    }

    if (config.supportsTools !== false && tools && tools.length > 0) {
      body.tools = tools.map(t => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        },
      }));
    }

    const headers = {
      'Content-Type': 'application/json',
      'User-Agent': 'WindowsHarness/1.0',
      'HTTP-Referer': 'https://github.com/Sanuu7/AndroidHarness',
      'X-Title': 'WindowsHarness',
    };

    if (isMai) {
      // Azure AI Foundry / MAI authenticates with an `api-key` header, or a
      // Microsoft Entra ID bearer token. Prefer env over saved config so a user
      // can wire keys without touching the settings UI.
      const maiKey = (config.apiKey || '').trim() || (process.env.MAI_FOUNDRY_KEY || '').trim();
      const entraToken = (process.env.AZURE_ENTRA_TOKEN || '').trim();
      if (entraToken) {
        headers['Authorization'] = `Bearer ${entraToken}`;
      } else if (maiKey) {
        headers['api-key'] = maiKey;
      }
    } else if (isCloudflare) {
      // Cloudflare Workers AI authenticates with a Bearer API Token.
      const token = (config.apiToken || config.apiKey || '').trim();
      if (token) {
        headers['Authorization'] = token.startsWith('Bearer ') ? token : `Bearer ${token}`;
      }
    } else if (baseUrl.includes('api.kilo.ai')) {
      // Upstream Kilo Gateway sentinel
      headers['Authorization'] = `Bearer ${config.apiKey || 'harness-keyless'}`;
    } else if (baseUrl.includes('openrouter.ai')) {
      if (config.apiKey && config.apiKey.trim()) {
        const key = config.apiKey.trim();
        headers['Authorization'] = key.startsWith('Bearer ') ? key : `Bearer ${key}`;
      }
    } else if (baseUrl.includes('localhost') || baseUrl.includes('127.0.0.1')) {
      // Local models (Ollama, LM Studio) don't require keys, but send if provided
      if (config.apiKey && config.apiKey.trim()) {
        const key = config.apiKey.trim();
        headers['Authorization'] = key.startsWith('Bearer ') ? key : `Bearer ${key}`;
      }
    } else if (config.apiKey && config.apiKey.trim()) {
      const key = config.apiKey.trim();
      headers['Authorization'] = key.startsWith('Bearer ') ? key : `Bearer ${key}`;
    }

    // Merge any user-defined custom headers (JSON string or object)
    if (config.customHeaders) {
      let extra = config.customHeaders;
      if (typeof extra === 'string') {
        try {
          extra = JSON.parse(extra);
        } catch {}
      }
      if (typeof extra === 'object' && extra !== null) {
        Object.assign(headers, extra);
      }
    }

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });

    if (!res.ok) {
      // Read + parse the error body once, so we can surface provider-specific
      // messages instead of opaque HTML/text dumps.
      let errBody = '';
      let errMessage = '';
      try {
        errBody = await res.text();
        const parsed = JSON.parse(errBody);
        errMessage = parsed?.error?.message || parsed?.message || errBody;
      } catch {
        errMessage = errBody || `HTTP ${res.status}`;
      }

      // If rate limit or allocation cap is hit, notify clearly
      if (res.status === 429) {
        if (isCloudflare) {
          throw new Error(
            `Cloudflare Workers AI daily free allocation reached (10,000 neurons limit per day). Switch to Harness Keyless (Kilo / Pollinations) or another provider in Settings.`,
          );
        }
        throw new Error(
          `Rate limit reached for ${model} on ${config.name || 'provider'}. Try switching to Pollinations Fast or another keyless model in Settings.`,
        );
      }

      // OpenRouter gates some free models (e.g. thinkingmachines/inkling:free)
      // to approved "agentic harnesses". Present a clear, actionable message
      // instead of the raw 403 payload.
      if (baseUrl.includes('openrouter.ai') && (res.status === 403 || res.status === 400)) {
        if (/agentic|harness|only available on|:free/i.test(errMessage)) {
          throw new Error(
            `OpenRouter rejected "${model}" (HTTP ${res.status}).\n` +
              `Reason: ${errMessage}\n` +
              `This free model is restricted by OpenRouter to approved coding agents / productivity apps (see https://openrouter.ai/apps), so it cannot be used directly through WindowsHarness.\n` +
              `Fix: switch to a non-restricted OpenRouter free model — e.g. deepseek/deepseek-r1:free, ` +
              `meta-llama/llama-3.3-70b-instruct:free, qwen/qwen-2.5-coder-32b-instruct:free — ` +
              `or add an OpenRouter API key and use a full (paid) model.`,
          );
        }
      }

      // Reactive self-healing: If provider rejected /chat/completions because the model is an image or video model
      const isImageModelRejection =
        (res.status === 400 || res.status === 404 || res.status === 422) &&
        /is an image model|Use \/v1\/images|images\/generations|use image endpoint|requires images\/generations|not a text model/i.test(
          errMessage,
        );
      if (isImageModelRejection) {
        onEvent({
          type: 'thinking',
          delta: `⚡ [Auto-Adjust] Provider reported: "${errMessage.trim()}". Automatically self-adjusting endpoint to /v1/images/generations...\n`,
        });
        return await this.handleImageGeneration(params, onEvent, { detectedFromError: true });
      }

      const isVideoModelRejection =
        (res.status === 400 || res.status === 404 || res.status === 422) &&
        /is a video model|Use video endpoint|generateVideos|not a text model/i.test(errMessage);
      if (isVideoModelRejection) {
        onEvent({
          type: 'thinking',
          delta: `⚡ [Auto-Adjust] Provider reported: "${errMessage.trim()}". Automatically self-adjusting endpoint to video generator...\n`,
        });
        return await this.handleVideoGeneration(params, onEvent, { detectedFromError: true });
      }

      const formattedError = formatProviderHttpError({
        status: res.status,
        statusText: res.statusText,
        body: errBody,
        model,
        namesModel: true,
      });
      const prefixedError = formattedError
        ? (formattedError.startsWith('HTTP ') ? `Provider ${formattedError}` : formattedError)
        : `Provider HTTP ${res.status}: ${errMessage}`;
      const err = new Error(prefixedError);
      err.status = res.status;
      const retryAfterHdr = res.headers?.get?.('retry-after');
      const retryAfterSec = retryAfterHdr ? parseInt(retryAfterHdr, 10) : parseRetryAfterSeconds(errBody);
      if (Number.isFinite(retryAfterSec) && retryAfterSec > 0) err.retryAfterSeconds = retryAfterSec;
      err.isFreeRateLimit = isFreeRateLimitFailure({
        status: res.status,
        message: err.message,
        providerId: config?.id,
        model,
      });
      throw err;
    }

    await parseOpenAiSseStream(res, onEvent);
  }
}
