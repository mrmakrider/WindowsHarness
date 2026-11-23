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
      } catch {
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
    } catch {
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
