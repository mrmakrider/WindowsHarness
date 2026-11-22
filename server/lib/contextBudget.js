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

/** @typedef {Object} ChatMessage
 * @property {string} role - message role (system, user, assistant, tool)
 * @property {string} [content] - message text content
 * @property {string} [thinking] - model thinking/reasoning text
 * @property {Array<{name:string, arguments:object|string}>} [toolCalls] - tool invocations
 */

/** Rough token estimate for a single text string (~1 token per 4 chars).
 * @param {string|null|undefined} text
 * @returns {number}
 */
export function estimateTokens(text) {
  if (text === null || text === undefined) return 0;
  return Math.ceil(String(text).length / CHARS_PER_TOKEN);
}

/** Rough token estimate for an array of chat messages.
 * @param {Array<ChatMessage>} messages
 * @returns {number}
 */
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

/** @typedef {Object} PerMessageToken
 * @property {number} index
 * @property {string} role
 * @property {number} tokens
 */

/**
 * Measure context usage breakdown per message.
 * @returns {Array<PerMessageToken>}
 */
export function perMessageTokens(messages) {
  return (messages || []).map((m, i) => ({
    index: i,
    role: m && m.role ? m.role : 'unknown',
    tokens: estimateMessagesTokens([m]),
  }));
}

/** @typedef {Object} CompactOptions
 * @property {number} [softLimit=120000] - target max estimated tokens
 * @property {number} [keepRecent=6] - messages to always retain at the tail
 * @property {number} [hardLimit=180000] - absolute never-exceed ceiling
 */

/** @typedef {Object} CompactResult
 * @property {Array<ChatMessage>} messages - compacted message list
 * @property {number} originalTokens - estimated tokens before compaction
 * @property {number} compactedTokens - estimated tokens after compaction
 * @property {number} dropped - count of messages removed
 */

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
 * @param {Array<ChatMessage>} messages - chat messages (role/content)
 * @param {CompactOptions} [opts]
 * @returns {CompactResult}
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
  const status = tokens > hardLimit ? 'OVER_HARD_LIMIT' : tokens > softLimit ? 'OVER_SOFT_LIMIT' : 'HEALTHY';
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

/**
 * AutoCompaction policy matching upstream AndroidHarness #16 specification.
 * Parses user strings ('auto', '64k', '120k', '1m', 'default', 'reset')
 * and calculates the effective compaction trigger threshold.
 */
export const AutoCompaction = {
  /**
   * Parse a user or config compaction threshold.
   * @param {string|number} str
   * @returns {number} 0 means auto (80% default), >0 means explicit token count.
   */
  parse(str) {
    if (str === null || str === undefined) return 0;
    const s = String(str).trim().toLowerCase();
    if (!s || s === 'auto' || s === 'default' || s === 'reset' || s === '0') return 0;

    let multiplier = 1;
    let numStr = s;
    if (numStr.endsWith('million') || numStr.endsWith('m')) {
      multiplier = 1000000;
      numStr = numStr.replace(/(million|m)$/, '').trim();
    } else if (numStr.endsWith('thousand') || numStr.endsWith('k')) {
      multiplier = 1000;
      numStr = numStr.replace(/(thousand|k)$/, '').trim();
    }

    const n = parseFloat(numStr);
    if (isNaN(n) || n <= 0) {
      throw new Error(`Invalid autocompact value "${str}". Use e.g. 64k, 120k, 1m, or auto.`);
    }

    const tokens = Math.floor(n * multiplier);
    if (tokens < 1024) {
      throw new Error(`Autocompact threshold too low (${tokens}). Minimum is 1,024 tokens.`);
    }
    return tokens;
  },

  /**
   * Compute the effective trigger threshold.
   * @param {number} configured - Configured value (0 = auto).
   * @param {number} [contextLimit=128000] - Total context window limit.
   * @param {number} [outputTokens=4096] - Model output reserve tokens.
   * @returns {number} The token count at which compaction should trigger.
   */
  threshold(configured = 0, contextLimit = 128000, outputTokens = 4096) {
    const limit = contextLimit > 0 ? contextLimit : 128000;
    if (!configured || configured <= 0) {
      return Math.floor(limit * 0.8);
    }
    const reserve = Math.min(Math.floor(limit / 2), Math.max(Math.floor(limit / 20), outputTokens));
    return Math.min(configured, limit - reserve);
  },
};

/**
 * Detailed 4-bucket token estimation matching upstream AndroidHarness.
 * (messagesTokens, systemTokens, toolsTokens, metaTokens = 256).
 */
export function estimateContext(messages = [], systemPrompt = '', toolSchemas = [], maxLimit = 128000) {
  const messagesTokens = estimateMessagesTokens(messages);
  const systemTokens = estimateTokens(systemPrompt);
  const toolsTokens = estimateTokens(typeof toolSchemas === 'string' ? toolSchemas : JSON.stringify(toolSchemas || []));
  const metaTokens = 256;
  const total = messagesTokens + systemTokens + toolsTokens + metaTokens;
  const limit = maxLimit > 0 ? maxLimit : 128000;
  const utilizationPct = Math.min(100, Math.round((total / limit) * 1000) / 10);
  return {
    messagesTokens,
    systemTokens,
    toolsTokens,
    metaTokens,
    total,
    limit,
    utilizationPct,
  };
}

export default {
  estimateTokens,
  estimateMessagesTokens,
  compactMessages,
  summarizeContext,
  estimateContext,
  AutoCompaction,
};
