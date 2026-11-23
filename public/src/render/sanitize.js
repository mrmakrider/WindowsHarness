/**
 * sanitize.js — The SINGLE boundary for raw HTML in the Phase 2 render system.
 *
 * All HTML that reaches the DOM from untrusted input MUST pass through this
 * module (either `sanitize` directly for the component layer, or the classic
 * scripts' escapeHtml which is the fail-closed path).
 *
 * Hardening is pluggable so the D2 decision (install/configure DOMPurify) can
 * land without rewriting callers:
 *   - If an implementation was injected via configureSanitizer(...), it wins.
 *   - Otherwise a global `DOMPurify` (browser) is used if present.
 *   - Otherwise the module fails CLOSED: it escapes everything, which is always
 *     safe but loses allowed markup. This is the Node/test baseline.
 */
import { escapeHtml } from './escape.js';

let _impl = null;

/** Inject a sanitizer implementation: `(html, opts) => safeHtml`. Pass null to clear. */
export function configureSanitizer(impl) {
  _impl = typeof impl === 'function' ? impl : null;
  return _impl;
}

/** Resolve the active implementation, or null if none is available. */
export function getSanitizer() {
  if (_impl) return _impl;
  if (
    typeof window !== 'undefined' &&
    window.DOMPurify &&
    typeof window.DOMPurify.sanitize === 'function'
  ) {
    return (input, opts) => window.DOMPurify.sanitize(String(input), opts || {});
  }
  return null;
}

/**
 * Sanitize raw HTML through the single boundary.
 * @param {string} input raw, untrusted HTML
 * @param {object} [opts] sanitizer options (e.g. { ADD_ATTR, ALLOWED_TAGS })
 * @returns {string} safe HTML
 */
export function sanitize(input, opts = {}) {
  const impl = getSanitizer();
  if (impl) return impl(String(input), opts);
  return escapeHtml(input); // fail-closed
}
