/**
 * ws/originPolicy.js
 *
 * Pure, unit-testable WebSocket origin policy. Extracted from the inline
 * verifyClient logic in server/index.js so the security decision is isolated
 * and verifiable.
 *
 * The threat model: a malicious web page open in the user's browser can attempt
 * to open a WebSocket to the local harness (browsers do not enforce Same-Origin
 * Policy on WS upgrades). We only accept connections whose Origin is a genuine
 * loopback hostname (or absent, for non-browser local clients), and only when
 * the Host / is also loopback.
 */

import { URL } from 'node:url';

const LOOPBACK_HOST_RE = /^(127\.0\.0\.1|localhost|\[::1\]|::1)(:\d+)?$/;
const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1']);

/**
 * True if the HTTP Host header points at a loopback host (with optional port).
 * @param {string} [host]
 * @returns {boolean}
 */
export function isLoopbackHost(host) {
  return LOOPBACK_HOST_RE.test(host || '');
}

/**
 * Resolve the hostname of an Origin header value, or null if unparsable.
 * @param {string} [origin]
 * @returns {string|null}
 */
export function originHostname(origin) {
  if (!origin) return null;
  try {
    // WHATWG URL returns IPv6 hostnames with brackets, e.g. "[::1]".
    const hn = new URL(origin).hostname;
    return hn.startsWith('[') && hn.endsWith(']') ? hn.slice(1, -1) : hn;
  } catch {
    return null;
  }
}

/**
 * True if the Origin is acceptable for a local WebSocket connection: either
 * absent (non-browser client) or a loopback hostname. Parsing as a URL blocks
 * spoofed origins like "http://localhost.evil.com" that naive substring checks
 * would accept.
 * @param {string} [origin]
 * @returns {boolean}
 */
export function isAllowedWsOrigin(origin) {
  if (!origin) return true;
  return LOOPBACK_HOSTNAMES.has(originHostname(origin));
}
