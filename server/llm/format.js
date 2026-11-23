/**
 * format.js — Shared LLM message formatting helpers.
 *
 * Extracted from server/llm/providers.js as part of the Neon P1-2
 * (llm/router+adapters) decoupling.
 */

/**
 * Format chat history into OpenAI-style messages.
 *
 * Chat history can legitimately carry system notes (compaction summaries, run notices),
 * so fold them into the leading prompt and keep exactly one system message, at index 0.
 * Ref: Upstream commit 2c7cb66b / PR #91.
 *
 * @param {string} systemPrompt
 * @param {Array} messages
 */
export function formatOpenAiMessages(systemPrompt, messages) {
  const systemNotes = messages
    .filter(m => m.role === 'system')
    .map(m => (typeof m.content === 'string' ? m.content.trim() : JSON.stringify(m.content)))
    .filter(Boolean);

  const fullSystemPrompt = [
    (systemPrompt || '').trim(),
    systemNotes.length > 0
      ? `\n\n[Notes recorded by the app earlier in this conversation]\n${systemNotes.join('\n\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('');

  const history = messages.filter(m => m.role !== 'system');

  return [
    ...(fullSystemPrompt ? [{ role: 'system', content: fullSystemPrompt }] : []),
    ...history.map(m => {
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
}
