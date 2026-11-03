/**
 * ContextBudget
 *
 * A deterministic token/context budget manager for the agent loop.
 *
 * Modern agents must reason about their own context window: long tool-result
 * histories silently overflow context, inflate cost, and degrade quality.
 * This module estimates token counts, measures per-turn usage, and can
 * auto-compact history (dropping oldest non-essential turns) when a soft
 * threshold is exceeded.
 *
 * Estimation is heuristic (chars/4, ~1 token ≈ 4 chars) and dependency-free,
 * which keeps it testable and fast. No external tokenizer is required.
 */

const CHARS_PER_TOKEN = 4;

/** Rough token estimate for a single text string. */
export function estimateTokens(text) {
  if (text === null || text === undefined) return 0;
  return Math.ceil(String(text).length / CHARS_PER_TOKEN);
}

/** Rough token estimate for an array of chat messages. */
export function estimateMessagesTokens(messages) {
  if (!Array.isArray(messages)) return 0;
  let total = 0;
  for (const m of messages) {
    if (m && typeof m === 'object') {
      if (typeof m.content === 'string') total += estimateTokens(m.content);
      if (typeof m.thinking === 'string') total += estimateTokens(m.thinking);
      if (Array.isArray(m.toolCalls)) {
        for (const c of m.toolCalls) {
          if (c && c.name) total += estimateTokens(c.name);
          if (c && c.arguments) {
            total += estimateTokens(typeof c.arguments === 'string' ? c.arguments : JSON.stringify(c.arguments));
          }
        }
      }
    }
  }
  return total;
}

/**
 * Measure context usage breakdown per message.
 * @returns {Array<{index:number, role:string, tokens:number}>}
 */
export function perMessageTokens(messages) {
  return (messages || []).map((m, i) => ({
    index: i,
    role: m && m.role ? m.role : 'unknown',
    tokens: estimateMessagesTokens([m]),
  }));
}

/**
 * Compact a message list so its estimated total stays under `softLimit`.
 *
 * Strategy:
 *  - The system prompt is a separate string, so it is not in `messages`.
 *  - We always preserve the first turn (the first user instruction) and the
 *    most recent `keepRecent` messages (the active working set).
 *  - Old turns in the middle are compacted away first, oldest-first, but we
 *    never drop messages that are the latest user message for a continuation.
 *
 * @param {Array} messages - chat messages (role/content)
 * @param {object} [opts]
 * @param {number} [opts.softLimit=120000] - target max estimated tokens
 * @param {number} [opts.keepRecent=6] - messages to always retain at the tail
 * @param {number} [opts.hardLimit=180000] - absolute never-exceed ceiling
 * @returns {{messages:Array, originalTokens:number, compactedTokens:number,
 *            dropped:number}}
 */
export function compactMessages(messages, opts = {}) {
  const softLimit = opts.softLimit ?? 120000;
  const hardLimit = opts.hardLimit ?? 180000;
  const keepRecent = opts.keepRecent ?? 6;

  if (!Array.isArray(messages) || messages.length === 0) {
    return { messages: messages || [], originalTokens: 0, compactedTokens: 0, dropped: 0 };
  }

  const originalTokens = estimateMessagesTokens(messages);
  let dropped = 0;
  let working = [...messages];

  // First pass: enforce the hard ceiling by dropping oldest removable turns.
  if (originalTokens > hardLimit) {
    while (estimateMessagesTokens(working) > hardLimit && working.length > keepRecent + 1) {
      // Remove the oldest message that is NOT the first (index 0).
      const removableIdx = working.findIndex((_, i) => i > 0 && i < working.length - keepRecent);
      if (removableIdx === -1) break;
      working.splice(removableIdx, 1);
      dropped++;
    }
  }

  // Second pass: compact toward the soft target.
  const maxDroppable = Math.max(0, working.length - (keepRecent + 1));
  let guard = 0;
  while (estimateMessagesTokens(working) > softLimit && maxDroppable > 0 && guard < 200) {
    const removableIdx = working.findIndex((_, i) => i > 0 && i < working.length - keepRecent);
    if (removableIdx === -1) break;
    working.splice(removableIdx, 1);
    dropped++;
    guard++;
  }

  const compactedTokens = estimateMessagesTokens(working);
  return { messages: working, originalTokens, compactedTokens, dropped };
}

/**
 * A tiny summary of the context budget for a run, exposed via tools / UI.
 */
export function summarizeContext(messages, opts = {}) {
  const softLimit = opts.softLimit ?? 120000;
  const hardLimit = opts.hardLimit ?? 180000;
  const tokens = estimateMessagesTokens(messages);
  const perMessage = perMessageTokens(messages);
  const status =
    tokens > hardLimit ? 'OVER_HARD_LIMIT' : tokens > softLimit ? 'OVER_SOFT_LIMIT' : 'HEALTHY';
  return {
    estimatedTokens: tokens,
    softLimit,
    hardLimit,
    utilizationPct: Math.round((tokens / hardLimit) * 1000) / 10,
    status,
    messageCount: messages.length,
    largestMessage: perMessage.reduce((a, b) => (b.tokens > a.tokens ? b : a), perMessage[0] || { tokens: 0 }),
  };
}

export default { estimateTokens, estimateMessagesTokens, compactMessages, summarizeContext };
