/**
 * streamRetry.js — Free-model rate-limit backoff & named stall messages.
 *
 * Ported from Sanuu7/AndroidHarness RetryPolicy.kt (#142) and StreamRetrier.kt (fcfae1ec):
 * - Free shared gateways (Kilo, Pollinations, OpenRouter `:free`) throttle in
 *   ~1-minute bursts; give them a longer 6-step schedule instead of failing after 3s.
 * - Stream stall errors name the model/provider/subagent that went quiet and clarify
 *   that tool execution never counts toward the stall window.
 */

export const FREE_RATE_RETRIES = 6;
const FREE_RATE_DELAYS_MS = [2000, 4000, 8000, 12000, 15000, 20000];
const MAX_FREE_RATE_DELAY_MS = 30000;

/**
 * Detect whether a stream failure represents a temporary free-model gateway limit.
 */
export function isFreeRateLimitFailure({ status = null, message = '', providerId = '', model = '' } = {}) {
  const msg = String(message || '').toLowerCase();
  const isFreeProvider =
    providerId === 'harness' ||
    providerId === 'kilo' ||
    providerId === 'pollinations' ||
    String(model || '').endsWith(':free') ||
    msg.includes('kilo') ||
    msg.includes('pollinations') ||
    msg.includes('free model') ||
    msg.includes('free allowance') ||
    msg.includes('temporarily limited');

  if (!isFreeProvider) return false;
  return status === 429 || /\b429\b|rate limit|temporarily limited|too many requests|try again in/i.test(msg);
}

/**
 * Extract `Try again in N seconds` or `Retry-After` seconds from an error message.
 */
export function parseRetryAfterSeconds(message) {
  const m = String(message || '').match(/try again in\s+(\d+)\s*s(?:ec(?:ond)?s?)?/i);
  if (m) return parseInt(m[1], 10);
  const h = String(message || '').match(/retry[-_ ]after[:=\s]+(\d+)/i);
  if (h) return parseInt(h[1], 10);
  return null;
}

/**
 * Compute retry delay in ms for attempt (1-based).
 */
export function getRetryDelayMs({ attempt = 1, isFreeRate = false, retryAfterSeconds = null } = {}) {
  if (isFreeRate) {
    const idx = Math.min(Math.max(attempt - 1, 0), FREE_RATE_DELAYS_MS.length - 1);
    const planned = FREE_RATE_DELAYS_MS[idx];
    const asked =
      retryAfterSeconds && retryAfterSeconds > 0
        ? Math.min(Number(retryAfterSeconds), MAX_FREE_RATE_DELAY_MS / 1000) * 1000
        : 0;
    return Math.max(planned, asked);
  }
  return 1000 * Math.pow(2, Math.max(0, attempt - 1));
}

/**
 * Format a clear stall notification naming the model/provider/subagent that went quiet.
 */
export function formatStallMessage({ timeoutSec = 120, model = '', providerName = '', isSubagent = false } = {}) {
  const sec = Number(timeoutSec) || 120;
  const target = isSubagent
    ? "The subagent's model"
    : model
      ? `"${model}"${providerName ? ` (${providerName})` : ''}`
      : providerName || 'The model';
  return `${target} sent nothing for ${sec}s mid-reply. Time spent running tools, commands, or subagents never counts toward this window.`;
}
