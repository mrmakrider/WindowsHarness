/**
 * parseSse.js — Universal OpenAI-compatible SSE Stream Parser.
 *
 * Extracted verbatim from server/llm/providers.js (Neon P1-2
 * llm/router+adapters decoupling). Shared by the keyless (Kilo/Pollinations)
 * and OpenAI-compatible adapters.
 */
/**
 * Parse an OpenAI-compatible SSE response, emitting text / reasoning / tool calls
 * and usage events through the supplied onEvent callback.
 *
 * @param {Response} res - fetch Response with a streamable body
 * @param {Function} onEvent
 */
export async function parseOpenAiSseStream(res, onEvent) {
  const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase();
  if (contentType.includes('application/json') && typeof res.json === 'function') {
    const parsed = await res.json();
    if (parsed?.error) {
      const msg =
        parsed.error.message || (typeof parsed.error === 'string' ? parsed.error : JSON.stringify(parsed.error));
      throw new Error(`Provider error: ${msg}`);
    }
    const choice = parsed?.choices?.[0];
    const msg = choice?.message || {};
    const reasoning = msg.reasoning_content || msg.reasoning;
    if (reasoning) onEvent({ type: 'thinking', delta: reasoning });
    if (msg.content) onEvent({ type: 'text', delta: msg.content });
    if (Array.isArray(msg.tool_calls)) {
      for (let i = 0; i < msg.tool_calls.length; i++) {
        const tc = msg.tool_calls[i];
        let parsedArgs = {};
        let malformed = false;
        if (typeof tc.function?.arguments === 'string') {
          try {
            parsedArgs = JSON.parse(tc.function.arguments || '{}');
          } catch {
            malformed = true;
            parsedArgs = { raw: tc.function.arguments };
          }
        } else if (tc.function?.arguments && typeof tc.function.arguments === 'object') {
          parsedArgs = tc.function.arguments;
        }
        onEvent({
          type: 'tool_call',
          call: {
            id: tc.id || `call_${i}`,
            name: tc.function?.name || '',
            arguments: parsedArgs,
            ...(malformed ? { _malformedArguments: true, _rawArguments: tc.function?.arguments } : {}),
          },
        });
      }
    }
    if (parsed?.usage) {
      onEvent({
        type: 'usage',
        inputTokens: parsed.usage.prompt_tokens,
        outputTokens: parsed.usage.completion_tokens,
        totalTokens: parsed.usage.total_tokens,
      });
    }
    if (choice?.finish_reason === 'error') {
      throw new Error('Provider response terminated with finish_reason=error');
    }
    onEvent({ type: 'done', finishReason: choice?.finish_reason || null, inThinkTag: false });
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  const toolCallsAcc = {};

  let inThinkTag = false;
  let finishReason = null;

  const processLine = line => {
    const trimmed = line.trim();
    if (!trimmed || trimmed === 'data: [DONE]') return;
    if (!trimmed.startsWith('data:')) return;
    const jsonStr = trimmed.slice(5).trim();
    if (!jsonStr || jsonStr === '[DONE]') return;

    let parsed;
    try {
      parsed = JSON.parse(jsonStr);
    } catch {
      // Ignore malformed/keepalive SSE chunk
      return;
    }

    if (parsed.error) {
      const msg =
        parsed.error.message || (typeof parsed.error === 'string' ? parsed.error : JSON.stringify(parsed.error));
      throw new Error(`Provider stream error: ${msg}`);
    }

    const choice = parsed.choices?.[0];
    if (choice?.finish_reason) {
      finishReason = choice.finish_reason;
    }
    const delta = choice?.delta;

    if (delta) {
      // DeepSeek / Qwen / OpenRouter reasoning content
      const reasoningDelta = delta.reasoning_content || delta.reasoning;
      if (reasoningDelta) {
        onEvent({ type: 'thinking', delta: reasoningDelta });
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

  // Flush accumulated tool calls
  for (const idx in toolCallsAcc) {
    const tc = toolCallsAcc[idx];
    let parsedArgs = {};
    let malformed = false;
    try {
      parsedArgs = JSON.parse(tc.arguments || '{}');
    } catch {
      malformed = true;
      parsedArgs = { raw: tc.arguments };
    }
    onEvent({
      type: 'tool_call',
      call: {
        id: tc.id,
        name: tc.name,
        arguments: parsedArgs,
        ...(malformed ? { _malformedArguments: true, _rawArguments: tc.arguments } : {}),
      },
    });
  }

  if (finishReason === 'error') {
    throw new Error('Provider stream terminated with finish_reason=error');
  }

  onEvent({
    type: 'done',
    finishReason,
    inThinkTag,
  });
}
