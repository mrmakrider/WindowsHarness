/**
 * context-manager.js
 * ------------------------------------------------------------------
 * The heart of ChatBridge: the "no-loss handoff" engine.
 *
 * Problem: when you jump to another account/provider, you must re-seed the
 * conversation. The naive approach pastes the whole transcript, which often
 * exceeds the new model's context window (or wastes most of it).
 *
 * Solution (Adaptive Continuity):
 *   - A SINGLE canonical transcript is the source of truth.
 *   - When continuing, we "pin" the most recent turns verbatim inside the
 *     target model's context budget.
 *   - Everything older is compressed into a running summary. Nothing is
 *     deleted — it is compressed, and the full history stays on disk.
 *   - The output is a ResumeBlock: summary + recent turns, formatted to seed
 *     a fresh session seamlessly.
 *
 * Token estimation uses a lightweight ~4 bytes/token heuristic. It is a
 * rough budgeter, not a perfect tokenizer — documented as such.
 */

export function estimateTokens(text) {
  if (!text) return 0;
  return Math.ceil(String(text).length / 4);
}

const PER_TURN_OVERHEAD = 16;

/**
 * Build the context required to continue a conversation on a (possibly
 * different) profile/provider, fitting within `windowTokens`.
 *
 * @param {object} opts
 * @param {Array<{role:string, content:string}>} opts.history - canonical transcript
 * @param {number} [opts.windowTokens] - target model context window (tokens)
 * @param {number} [opts.reserveForCompletion] - headroom left for the reply
 * @param {number} [opts.recentTurns] - max recent turns to keep verbatim
 * @param {string} [opts.existingSummary] - previously computed running summary
 * @param {Function} [opts.summarize] - async (olderTurns) => summaryString
 * @returns {Promise<object>} resume block + budget stats
 */
export async function buildContinueContext({
  history = [],
  windowTokens = 200000,
  reserveForCompletion = 4096,
  recentTurns = 14,
  existingSummary = "",
  summarize,
} = {}) {
  const usable = windowTokens - reserveForCompletion;
  const pinned = [];
  let budget = usable;

  // Pin most-recent turns verbatim, working backwards until budget is spent
  // or we have kept as many recent turns as requested.
  let keptRecent = 0;
  for (let i = history.length - 1; i >= 0 && keptRecent < recentTurns && budget > 0; i--) {
    const turn = history[i];
    const cost = estimateTokens(turn.content) + PER_TURN_OVERHEAD;
    if (cost <= budget) {
      pinned.unshift(turn);
      budget -= cost;
      keptRecent++;
    } else if (pinned.length === 0) {
      // Even a single turn doesn't fit; keep it anyway and let the caller
      // know they should raise the window.
      pinned.unshift(turn);
      budget = 0;
      keptRecent++;
    } else {
      break;
    }
  }

  const olderIndex = history.length - pinned.length;
  const older = history.slice(0, olderIndex);

  let summaryText = existingSummary || "";
  if (older.length > 0) {
    const chunkSummary = summarize ? await summarize(older) : fallbackSummary(older);
    summaryText = summaryText
      ? `${summaryText}\n${chunkSummary}`
      : chunkSummary;
  }

  const usedTokens = usable - Math.max(budget, 0);
  const resumeBlock = renderResumeBlock(summaryText, pinned, older.length > 0);

  return {
    resumeBlock,
    summaryText,
    pinnedCount: pinned.length,
    summarizedCount: older.length,
    usedTokens,
    remainingTokens: Math.max(budget, 0),
    fitsInWindow: older.length === 0 && existingSummary === "",
  };
}

/** Extractive fallback summarizer (no LLM required). Every older turn is
 * preserved on disk; only the *injected summary* is reduced. */
export function fallbackSummary(older) {
  const parts = [];
  for (const t of older ?? []) {
    const rawRole = typeof t?.role === "string" ? t.role.trim() : "";
    const role =
      rawRole === "user" ? "User"
      : rawRole === "assistant" ? "Assistant"
      : rawRole || "Unknown";
    const content = typeof t?.content === "string" ? t.content : "";
    const normalized = content.replace(/\s+/g, " ").trim();
    if (!normalized) continue;
    const chars = Array.from(normalized);
    const snippet = chars.slice(0, 140).join("");
    const truncated = chars.length > 140;
    parts.push(`${role}: ${snippet}${truncated ? " …" : ""}`);
  }
  return parts.join("\n");
}

function renderResumeBlock(summaryText, pinned, hadOlder) {
  const lines = [];
  lines.push("CONTINUING A PREVIOUS CONVERSATION (restored by ChatBridge).");
  lines.push("Please reply in the same voice and continue seamlessly; do not greet me.");
  if (summaryText && hadOlder) {
    lines.push("");
    lines.push("=== Earlier part (compressed summary) ===");
    lines.push(summaryText);
  }
  if (pinned.length) {
    lines.push("");
    lines.push("=== Most recent exchange (verbatim) ===");
    for (const t of pinned) {
      const role = t.role === "user" ? "User" : "Assistant";
      lines.push(`<${role}> ${t.content}`);
    }
  }
  return lines.join("\n");
}
