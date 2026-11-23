/**
 * escape.js — Pure, dependency-free string escaping for HTML / attributes /
 * JS string literals. Used by the classic scripts until they migrate onto the
 * render module, and by the single-boundary sanitizer as its fail-closed mode.
 *
 * These functions NEVER touch the DOM and are fully unit-testable in Node.
 */
const HTML_ENTITIES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escape a string for safe insertion into HTML text/interpolation. */
export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, ch => HTML_ENTITIES[ch]);
}

/** Escape a string for use inside an HTML attribute value (double-quoted). */
export function escapeAttr(value) {
  return escapeHtml(value);
}

/**
 * Escape a string for embedding inside a single-quoted JS string literal (used
 * in inline `onclick="..."` handlers that the classic UI still generates).
 */
export function escapeJs(value) {
  return String(value).replace(/[\\'"\r\n\u2028\u2029]/g, ch => {
    switch (ch) {
      case '\\':
        return '\\\\';
      case "'":
        return "\\'";
      case '"':
        return '\\"';
      case '\r':
        return '\\r';
      case '\n':
        return '\\n';
      case '\u2028':
        return '\\u2028';
      case '\u2029':
        return '\\u2029';
      default:
        return ch;
    }
  });
}
