/**
 * anthropic.js — AnthropicProvider adapter.
 *
 * Extracted verbatim from server/llm/providers.js (Neon P1-2
 * llm/router+adapters decoupling). Talks to the Anthropic Messages API.
 */
import { LlmProvider } from './base.js';
import { isImageModel, isVideoModel } from '../catalog.js';

export class AnthropicProvider extends LlmProvider {
  async streamChat(params, onEvent) {
    const { config, systemPrompt, messages, tools, options, signal } = params;
    const baseUrl = config.baseUrl || 'https://api.anthropic.com/v1';
    const url = `${baseUrl.replace(/\/+$/, '')}/messages`;
    const model = options?.model || config.defaultModel || 'claude-3-7-sonnet-20250219';

    if (isImageModel(model)) {
      return await this.handleImageGeneration(params, onEvent);
    }
    if (isVideoModel(model)) {
      return await this.handleVideoGeneration(params, onEvent);
    }

    // Format Anthropic messages
    const formattedMessages = [];
    for (const m of messages) {
      if (m.role === 'user') {
        formattedMessages.push({ role: 'user', content: m.content || '' });
      } else if (m.role === 'assistant') {
        const content = [];
        if (m.content) {
          content.push({ type: 'text', text: m.content });
        }
        if (m.toolCalls) {
          for (const tc of m.toolCalls) {
            content.push({
              type: 'tool_use',
              id: tc.id,
              name: tc.name,
              input: typeof tc.arguments === 'string' ? JSON.parse(tc.arguments || '{}') : tc.arguments,
            });
          }
        }
        formattedMessages.push({ role: 'assistant', content });
      } else if (m.role === 'tool') {
        formattedMessages.push({
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: m.toolCallId,
              content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content),
            },
          ],
        });
      }
    }

    const configuredMax = Number(config.maxTokens);
    const maxTokens = !Number.isNaN(configuredMax) && configuredMax > 0 ? configuredMax : 8192;

    const body = {
      model,
      max_tokens: maxTokens,
      messages: formattedMessages,
      stream: true,
    };
    if (systemPrompt) {
      body.system = systemPrompt;
    }
    if (tools && tools.length > 0) {
      body.tools = tools.map(t => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters,
      }));
    }

    const headers = {
      'Content-Type': 'application/json',
      'x-api-key': config.apiKey,
      'anthropic-version': '2023-06-01',
    };

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });

    if (!res.ok) {
      const err = await res.text();
      throw new Error(`Anthropic HTTP ${res.status}: ${err}`);
    }

    // Read Anthropic SSE
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let currentToolCall = null;
    let stopReason = null;

    const flushCurrentToolCall = () => {
      if (!currentToolCall) return;
      try {
        const parsedArgs = JSON.parse(currentToolCall.arguments || '{}');
        onEvent({
          type: 'tool_call',
          call: {
            id: currentToolCall.id,
            name: currentToolCall.name,
            arguments: parsedArgs,
          },
        });
      } catch {
        onEvent({
          type: 'tool_call',
          call: {
            id: currentToolCall.id,
            name: currentToolCall.name,
            arguments: currentToolCall.arguments,
            _malformedArguments: true,
          },
        });
      }
      currentToolCall = null;
    };

    const processLine = line => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) return;
      const jsonStr = trimmed.slice(5).trim();
      if (!jsonStr) return;

      let event;
      try {
        event = JSON.parse(jsonStr);
      } catch {
        // ignore parsing error for non-json ping
        return;
      }

      if (event.type === 'error') {
        const msg = event.error?.message || JSON.stringify(event.error || event);
        throw new Error(`Anthropic stream error: ${msg}`);
      } else if (event.type === 'message_start') {
        if (event.message?.stop_reason) stopReason = event.message.stop_reason;
        if (event.message?.usage?.input_tokens) {
          onEvent({ type: 'usage', inputTokens: event.message.usage.input_tokens });
        }
      } else if (event.type === 'content_block_start') {
        if (event.content_block?.type === 'thinking') {
          onEvent({ type: 'thinking_start' });
        } else if (event.content_block?.type === 'tool_use') {
          currentToolCall = {
            id: event.content_block.id,
            name: event.content_block.name,
            arguments: '',
          };
        }
      } else if (event.type === 'content_block_delta') {
        if (event.delta?.type === 'text_delta') {
          onEvent({ type: 'text', delta: event.delta.text });
        } else if (event.delta?.type === 'thinking_delta') {
          onEvent({ type: 'thinking', delta: event.delta.thinking });
        } else if (event.delta?.type === 'input_json_delta' && currentToolCall) {
          currentToolCall.arguments += event.delta.partial_json;
        }
      } else if (event.type === 'content_block_stop') {
        flushCurrentToolCall();
      } else if (event.type === 'message_delta') {
        if (event.delta?.stop_reason) {
          stopReason = event.delta.stop_reason;
        }
        if (event.usage) {
          onEvent({
            type: 'usage',
            outputTokens: event.usage.output_tokens,
          });
        }
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        if (buffer.trim()) {
          for (const rem of buffer.split('\n')) {
            processLine(rem);
          }
        }
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        processLine(line);
      }
    }

    flushCurrentToolCall();
    onEvent({ type: 'done', finishReason: stopReason });
  }
}
