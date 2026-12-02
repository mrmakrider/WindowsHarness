/**
 * harness-keyless.js — HarnessKeylessProvider adapter.
 *
 * Extracted verbatim from server/llm/providers.js (Neon P1-2
 * llm/router+adapters decoupling). Routes through Kilo Gateway by default, with
 * Pollinations fallback for keyless operation.
 */
/* eslint-disable no-console */
import { LlmProvider } from './base.js';
import { parseOpenAiSseStream } from './parseSse.js';
import { isImageModel, isVideoModel } from '../catalog.js';
import { formatOpenAiMessages } from '../format.js';

export class HarnessKeylessProvider extends LlmProvider {
  async streamChat(params, onEvent) {
    const { config, systemPrompt, messages, tools, options, signal } = params;
    const model = options?.model || config.defaultModel || 'kilo-auto/free';

    if (isImageModel(model)) {
      return await this.handleImageGeneration(params, onEvent);
    }
    if (isVideoModel(model)) {
      return await this.handleVideoGeneration(params, onEvent);
    }

    // If model is Pollinations
    if (model.includes('pollinations') || model === 'openai-fast') {
      return this.streamPollinations(params, onEvent);
    }

    // Default: Kilo Gateway
    const url = 'https://api.kilo.ai/api/gateway/chat/completions';
    const formattedMessages = formatOpenAiMessages(systemPrompt, messages);

    const body = {
      model: model,
      messages: formattedMessages,
      stream: true,
      temperature: 0.2,
    };

    if (tools && tools.length > 0) {
      body.tools = tools.map(t => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        },
      }));
    }

    let emittedOutput = false;
    const trackedOnEvent = event => {
      if (event && (event.type === 'text' || event.type === 'thinking' || event.type === 'tool_call')) {
        emittedOutput = true;
      }
      onEvent(event);
    };

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'WindowsHarness/1.0',
          Authorization: 'Bearer harness-keyless',
        },
        body: JSON.stringify(body),
        signal,
      });

      if (!res.ok) {
        const errText = await res.text();
        if (signal?.aborted) {
          throw new DOMException('The operation was aborted.', 'AbortError');
        }
        console.warn(`Kilo gateway failed (${res.status}): ${errText}. Falling back to Pollinations...`);
        return this.streamPollinations(params, onEvent);
      }

      await parseOpenAiSseStream(res, trackedOnEvent);
    } catch (err) {
      // Cancellation or mid-stream partial failure should let AgentEngine handle
      // continuation-aware retry/failover instead of silently restarting on a second provider.
      if (signal?.aborted || err?.name === 'AbortError' || emittedOutput) {
        throw err;
      }
      console.warn(`Kilo stream exception: ${err.message}. Trying Pollinations fallback...`);
      return this.streamPollinations(params, onEvent);
    }
  }

  async streamPollinations(params, onEvent) {
    const { systemPrompt, messages, tools, signal } = params;
    const url = 'https://text.pollinations.ai/openai/chat/completions';
    const formattedMessages = [
      ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
      ...messages.map(m => ({
        role: m.role === 'tool' ? 'user' : m.role,
        content: m.role === 'tool' ? `[Tool Result ${m.toolCallId}]: ${m.content}` : m.content || '',
      })),
    ];

    const body = {
      model: 'openai-fast',
      messages: formattedMessages,
      stream: true,
    };

    if (tools && tools.length > 0) {
      body.tools = tools.map(t => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        },
      }));
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'WindowsHarness/1.0',
      },
      body: JSON.stringify(body),
      signal,
    });

    if (!res.ok) {
      const err = await res.text();
      throw new Error(`Pollinations HTTP ${res.status}: ${err}`);
    }

    await parseOpenAiSseStream(res, onEvent, signal);
  }
}
