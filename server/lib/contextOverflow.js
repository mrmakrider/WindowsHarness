/**
 * contextOverflow.js — Reactive context-overflow detection and recovery.
 *
 * Ported from Sanuu7/AndroidHarness ContextOverflow.kt (#143 / 51759312):
 * when an upstream provider rejects a prompt as exceeding its context window,
 * extracts the reported window + counted tokens, learns the real ceiling per
 * `provider|model`, scales the token estimator, compacts, and retries.
 */

const RATE_LIMIT_MARKERS = ['tokens per minute', 'rate limit', 'tpm', 'requests per minute'];

const OVERFLOW_MARKERS = [
  'maximum context length',
  'context length exceeded',
  'context_length_exceeded',
  'context window',
  'too many tokens',
  'prompt is too long',
  'exceeds the maximum',
  'exceeds context',
  'input is too long',
  'tokens >',
  'maximum number of tokens allowed',
  'available context size',
  'request too large',
  'reduce the length',
  'max_prompt_tokens',
];

const LIMIT_PATTERNS = [
  /maximum context length is (\d+)\s*tokens/i,
  /context length of (\d+)\s*tokens/i,
  /context window(?:\s+of)?\s+(\d+)/i,
  /tokens\s*>\s*(\d+)\s*maximum/i,
  /maximum number of tokens allowed\s*\((\d+)\)/i,
  /available context size\s*\((\d+)\s*tokens?\)/i,
  /context (?:window|length) (?:is|of)\s+(\d+)/i,
  /max(?:imum)?\s+(?:input\s+)?tokens?(?:\s+is|\s*[:=])\s*(\d+)/i,
];

const COUNTED_PATTERNS = [
  /"estimated_tokens"\s*:\s*(\d+)/,
  /messages (?:are|resulted in) (?:about\s+)?(\d+)\s*tokens/i,
  /requested (?:about\s+)?(\d+)\s*tokens/i,
  /prompt is too long:\s*(\d+)\s*tokens/i,
  /input token count\s*\((\d+)\)/i,
  /you requested (\d+)\s*tokens/i,
];

const MIN_WINDOW_LIMIT = 4096;
const MAX_SCALE = 4.0;
export const MAX_OVERFLOW_RECOVERIES = 2;

export function isContextOverflowError(message) {
  if (!message || typeof message !== 'string') return false;
  const lower = message.toLowerCase();
  if (RATE_LIMIT_MARKERS.some(m => lower.includes(m))) return false;
  return OVERFLOW_MARKERS.some(m => lower.includes(m));
}

export function parseReportedContextLimit(message) {
  if (!isContextOverflowError(message)) return null;
  for (const re of LIMIT_PATTERNS) {
    const m = re.exec(message);
    if (m && m[1]) {
      const n = parseInt(m[1], 10);
      if (Number.isFinite(n) && n >= MIN_WINDOW_LIMIT) return n;
    }
  }
  return null;
}

export function parseReportedPromptTokens(message) {
  if (!isContextOverflowError(message)) return null;
  for (const re of COUNTED_PATTERNS) {
    const m = re.exec(message);
    if (m && m[1]) {
      const n = parseInt(m[1], 10);
      if (Number.isFinite(n) && n > 0) return n;
    }
  }
  return null;
}

export function modelContextKey(providerId, modelId) {
  return `${String(providerId || 'default').trim()}|${String(modelId || 'default').trim()}`;
}

export class ContextOverflowBudget {
  constructor(initialLimit = 128000) {
    this.limit = Math.max(MIN_WINDOW_LIMIT, Number(initialLimit) || 128000);
    this.attempts = 0;
    this.learnedLimit = null;
    this.estimateScale = 1.0;
    this.forceCompaction = false;
    this.key = '';
  }

  /**
   * Evaluate a provider failure; if it is an overflow and retries remain,
   * updates `limit`, `learnedLimit`, `estimateScale`, and returns true.
   */
  recover(errorMessage, estimatedTokens, key) {
    if (!errorMessage || this.attempts >= MAX_OVERFLOW_RECOVERIES) return false;
    if (!isContextOverflowError(errorMessage)) return false;

    const reported = parseReportedContextLimit(errorMessage);
    const counted = parseReportedPromptTokens(errorMessage);

    if (counted && estimatedTokens > 0 && counted > estimatedTokens) {
      this.estimateScale = Math.min(MAX_SCALE, Math.max(this.estimateScale, counted / estimatedTokens));
    }
    if (reported && reported < this.limit) {
      this.learnedLimit = reported;
      this.limit = reported;
    }
    this.attempts += 1;
    this.forceCompaction = true;
    this.key = key || this.key;
    return true;
  }

  scaledThreshold(threshold) {
    return Math.max(1024, Math.floor(Number(threshold) / (this.estimateScale || 1.0)));
  }

  settle() {
    this.forceCompaction = false;
  }

  notice() {
    if (this.learnedLimit) {
      return `The provider accepts at most ${this.learnedLimit.toLocaleString('en-US')} tokens of context for this model. Compacting earlier messages and retrying.`;
    }
    return 'The provider reported the conversation is too long for this model. Compacting earlier messages and retrying.';
  }
}
