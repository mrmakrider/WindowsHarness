/**
 * providerErrors.js — Actionable provider HTTP error formatting.
 *
 * Ported from Sanuu7/AndroidHarness ProviderErrorText.kt (#138):
 * extracts RFC 7807 `detail`/`title` and rewrites bare 404 / 410 responses
 * into clear guidance (retired model vs. mistyped ID vs. wrong base URL).
 */

const BARE_NOT_FOUND_RE = /^(?:404\s*)?(?:page\s+)?not\s+found\.?$/i;

/**
 * Extract the provider's own error reason from JSON (OpenAI, Anthropic, RFC 7807)
 * or plain-text response bodies. Returns null for HTML error pages.
 * @param {string} body
 * @returns {string|null}
 */
export function extractProviderErrorReason(body) {
  const raw = String(body || '').trim();
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      const err = parsed.error;
      if (err && typeof err === 'object' && typeof err.message === 'string' && err.message.trim()) {
        return err.message.trim();
      }
      if (typeof err === 'string' && err.trim()) {
        return err.trim();
      }
      for (const key of ['message', 'detail', 'title']) {
        if (typeof parsed[key] === 'string' && parsed[key].trim()) {
          return parsed[key].trim();
        }
      }
    }
  } catch {
    // Plain text fallback below
  }

  if (raw.startsWith('<')) return null;
  return raw;
}

/**
 * Return plain-word guidance for HTTP 404 or 410 responses when the raw
 * provider message does not already explain what to do, or null otherwise.
 * @param {{ status: number, body: string, model?: string|null, namesModel?: boolean }} opts
 * @returns {string|null}
 */
export function formatMissingOrRetiredModelError({ status, body, model = null, namesModel = Boolean(model && String(model).trim()) }) {
  if (status !== 404 && status !== 410) return null;
  const reason = extractProviderErrorReason(body);
  const named = model && String(model).trim() ? `"${String(model).trim()}"` : 'this model';

  if (status === 410) {
    const lead = reason || `The provider has retired ${named}.`;
    return `${lead} Refresh the model list and choose another model.`;
  }

  if (!reason || BARE_NOT_FOUND_RE.test(reason)) {
    if (!namesModel) {
      return 'The provider has nothing at this address. Check the base URL.';
    }
    return (
      `The provider does not serve ${named} here. It may have been retired or the ID may be mistyped. ` +
      'Refresh the model list and choose another model, or check the base URL.'
    );
  }

  return null;
}

/**
 * Build a concise, readable error message for a failed provider HTTP response.
 * @param {{ status: number, statusText?: string, body: string, model?: string|null, namesModel?: boolean }} opts
 * @returns {string}
 */
export function formatProviderHttpError({ status, statusText = '', body = '', model = null, namesModel = true }) {
  const friendly = formatMissingOrRetiredModelError({ status, body, model, namesModel });
  const reason = friendly || extractProviderErrorReason(body);
  const head = statusText && String(statusText).trim() ? `HTTP ${status} ${String(statusText).trim()}` : `HTTP ${status}`;
  return reason ? `${head}: ${reason.slice(0, 600)}` : head;
}
