export class LlmProvider {
  /**
   * @param {Object} params
   * @param {Object} params.config
   * @param {string} params.systemPrompt
   * @param {Array} params.messages
   * @param {Array} params.tools
   * @param {Object} params.options
   * @param {Function} onEvent - callback for stream events
   */
  async streamChat(params, onEvent) {
    throw new Error('Not implemented');
  }
}

export class HarnessKeylessProvider extends LlmProvider {
  async streamChat(params, onEvent) {
    const { config, systemPrompt, messages, tools, options, signal } = params;
    const model = options?.model || config.defaultModel || 'kilo-auto/free';

    // If model is Pollinations
    if (model.includes('pollinations') || model === 'openai-fast') {
      return this.streamPollinations(params, onEvent);
    }

    // Default: Kilo Gateway
    const url = 'https://api.kilo.ai/api/gateway/chat/completions';
    const formattedMessages = [
      ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
      ...messages.map(m => {
        if (m.role === 'tool') {
          return {
            role: 'tool',
            tool_call_id: m.toolCallId || 'call_0',
            content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content),
          };
        }
        if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
          return {
            role: 'assistant',
            content: m.content || '',
            tool_calls: m.toolCalls.map(tc => ({
              id: tc.id,
              type: 'function',
              function: {
                name: tc.name,
                arguments: typeof tc.arguments === 'string' ? tc.arguments : JSON.stringify(tc.arguments),
              },
            })),
          };
        }
        return {
          role: m.role,
          content: m.content || '',
        };
      }),
    ];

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

      await parseOpenAiSseStream(res, onEvent, signal);
    } catch (err) {
      // Cancellation should never trigger the fallback provider.
      if (signal?.aborted || err?.name === 'AbortError') {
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
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const url = cleanBase.endsWith('/chat/completions') ? cleanBase : `${cleanBase}/chat/completions`;
    const model = options?.model || config.defaultModel;

    const formattedMessages = [
      ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
      ...messages.map(m => {
        if (m.role === 'tool') {
          return {
            role: 'tool',
            tool_call_id: m.toolCallId || 'call_0',
            content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content),
          };
        }
        if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
          return {
            role: 'assistant',
            content: m.content || '',
            tool_calls: m.toolCalls.map(tc => ({
              id: tc.id,
              type: 'function',
              function: {
                name: tc.name,
                arguments: typeof tc.arguments === 'string' ? tc.arguments : JSON.stringify(tc.arguments),
              },
            })),
          };
        }
        return {
          role: m.role,
          content: m.content || '',
        };
      }),
    ];

    const body = {
      model,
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

    const headers = {
      'Content-Type': 'application/json',
      'User-Agent': 'WindowsHarness/1.0',
      'HTTP-Referer': 'https://github.com/Sanuu7/AndroidHarness',
      'X-Title': 'WindowsHarness',
    };

    if (isCloudflare) {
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
        } catch (e) {}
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
      } catch (e) {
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

      throw new Error(`Provider HTTP ${res.status}: ${errMessage}`);
    }

    await parseOpenAiSseStream(res, onEvent);
  }
}

export class AnthropicProvider extends LlmProvider {
  async streamChat(params, onEvent) {
    const { config, systemPrompt, messages, tools, options } = params;
    const baseUrl = config.baseUrl || 'https://api.anthropic.com/v1';
    const url = `${baseUrl.replace(/\/+$/, '')}/messages`;
    const model = options?.model || config.defaultModel || 'claude-3-7-sonnet-20250219';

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

    const body = {
      model,
      max_tokens: 4096,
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

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const jsonStr = trimmed.slice(5).trim();
        if (!jsonStr) continue;

        try {
          const event = JSON.parse(jsonStr);
          if (event.type === 'content_block_start') {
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
            if (currentToolCall) {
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
              } catch (e) {
                onEvent({
                  type: 'tool_call',
                  call: {
                    id: currentToolCall.id,
                    name: currentToolCall.name,
                    arguments: currentToolCall.arguments,
                  },
                });
              }
              currentToolCall = null;
            }
          } else if (event.type === 'message_delta') {
            if (event.usage) {
              onEvent({
                type: 'usage',
                outputTokens: event.usage.output_tokens,
              });
            }
          }
        } catch (e) {
          // ignore parsing error for non-json ping
        }
      }
    }
  }
}

export class GeminiProvider extends LlmProvider {
  async streamChat(params, onEvent) {
    const { config, systemPrompt, messages, tools, options } = params;
    const model = options?.model || config.defaultModel || 'gemini-2.5-flash';
    const apiKey = config.apiKey;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?key=${apiKey}&alt=sse`;

    const contents = messages.map(m => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content || '' }],
    }));

    const body = {
      contents,
      generationConfig: {
        temperature: 0.2,
      },
    };

    if (systemPrompt) {
      body.systemInstruction = {
        parts: [{ text: systemPrompt }],
      };
    }

    if (tools && tools.length > 0) {
      body.tools = [
        {
          functionDeclarations: tools.map(t => ({
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          })),
        },
      ];
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const err = await res.text();
      throw new Error(`Gemini HTTP ${res.status}: ${err}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const jsonStr = trimmed.slice(5).trim();
        if (!jsonStr) continue;

        try {
          const payload = JSON.parse(jsonStr);
          const candidate = payload.candidates?.[0];
          if (candidate?.content?.parts) {
            for (const part of candidate.content.parts) {
              if (part.text) {
                if (part.thought) {
                  onEvent({ type: 'thinking', delta: part.text });
                } else {
                  onEvent({ type: 'text', delta: part.text });
                }
              }
              if (part.functionCall) {
                onEvent({
                  type: 'tool_call',
                  call: {
                    id: `call_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
                    name: part.functionCall.name,
                    arguments: part.functionCall.args || {},
                  },
                });
              }
            }
          }
        } catch (e) {
          // ignore
        }
      }
    }
  }
}

/**
 * Universal OpenAI-compatible SSE Stream Parser (handles text, reasoning_content, tool_calls, usage)
 */
async function parseOpenAiSseStream(res, onEvent) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  const toolCallsAcc = {};

  let inThinkTag = false;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed === 'data: [DONE]') continue;
      if (!trimmed.startsWith('data:')) continue;
      const jsonStr = trimmed.slice(5).trim();

      try {
        const parsed = JSON.parse(jsonStr);
        const choice = parsed.choices?.[0];
        const delta = choice?.delta;

        if (delta) {
          // DeepSeek / Qwen reasoning content
          if (delta.reasoning_content) {
            onEvent({ type: 'thinking', delta: delta.reasoning_content });
          }

          // Content delta (may contain <think> tags)
          if (delta.content) {
            let content = delta.content;
            while (content.length > 0) {
              if (!inThinkTag) {
                const thinkStartIdx = content.indexOf('<think>');
                if (thinkStartIdx !== -1) {
                  if (thinkStartIdx > 0) {
                    onEvent({ type: 'text', delta: content.slice(0, thinkStartIdx) });
                  }
                  inThinkTag = true;
                  content = content.slice(thinkStartIdx + 7);
                } else {
                  onEvent({ type: 'text', delta: content });
                  break;
                }
              } else {
                const thinkEndIdx = content.indexOf('</think>');
                if (thinkEndIdx !== -1) {
                  if (thinkEndIdx > 0) {
                    onEvent({ type: 'thinking', delta: content.slice(0, thinkEndIdx) });
                  }
                  inThinkTag = false;
                  content = content.slice(thinkEndIdx + 8);
                } else {
                  onEvent({ type: 'thinking', delta: content });
                  break;
                }
              }
            }
          }

          // Tool calls
          if (delta.tool_calls) {
            for (const tc of delta.tool_calls) {
              const idx = tc.index ?? 0;
              if (!toolCallsAcc[idx]) {
                toolCallsAcc[idx] = {
                  id: tc.id || `call_${idx}`,
                  name: tc.function?.name || '',
                  arguments: '',
                };
              }
              if (tc.id) toolCallsAcc[idx].id = tc.id;
              if (tc.function?.name) toolCallsAcc[idx].name = tc.function.name;
              if (tc.function?.arguments) toolCallsAcc[idx].arguments += tc.function.arguments;
            }
          }
        }

        if (parsed.usage) {
          onEvent({
            type: 'usage',
            inputTokens: parsed.usage.prompt_tokens,
            outputTokens: parsed.usage.completion_tokens,
            totalTokens: parsed.usage.total_tokens,
          });
        }
      } catch (err) {
        // SSE parsing chunk
      }
    }
  }

  // Flush accumulated tool calls
  for (const idx in toolCallsAcc) {
    const tc = toolCallsAcc[idx];
    let parsedArgs = {};
    try {
      parsedArgs = JSON.parse(tc.arguments || '{}');
    } catch (e) {
      parsedArgs = { raw: tc.arguments };
    }
    onEvent({
      type: 'tool_call',
      call: {
        id: tc.id,
        name: tc.name,
        arguments: parsedArgs,
      },
    });
  }
}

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
