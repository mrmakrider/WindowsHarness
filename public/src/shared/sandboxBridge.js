/**
 * sandboxBridge.js — Strict postMessage protocol for sandboxed artifact iframes
 * (Phase 5 · T5.6).
 *
 * Runnable HTML/SVG/Mermaid/JS blocks run inside `<iframe sandbox>`. All
 * communication with the host crosses a validated, allow-listed envelope so a
 * hostile artifact cannot spoof or escalate messages.
 *
 * Envelope: { __sb: 1, type, id, data }
 */

export const ENVELOPE_FLAG = '__sb';

export function isValidSandboxMessage(msg) {
  if (!msg || typeof msg !== 'object') return false;
  if (msg[ENVELOPE_FLAG] !== 1) return false;
  if (typeof msg.type !== 'string' || !msg.type) return false;
  if (typeof msg.id !== 'string' || !msg.id) return false;
  return true;
}

export function createSandboxBridge({ allowedTypes = null, post = null, onMessage = null } = {}) {
  const allow = allowedTypes ? new Set(allowedTypes) : null;

  function typeAllowed(type) {
    return allow ? allow.has(type) : true;
  }

  let seq = 1;

  return {
    post(type, data = {}) {
      if (!typeAllowed(type)) return { ok: false, reason: 'type-forbidden' };
      if (typeof post !== 'function') return { ok: false, reason: 'no-post' };
      const envelope = { [ENVELOPE_FLAG]: 1, type, id: `sb-${seq++}`, data };
      try {
        post(envelope);
        return { ok: true, id: envelope.id };
      } catch (error) {
        return { ok: false, reason: 'post-error', error };
      }
    },
    handle(raw) {
      if (!isValidSandboxMessage(raw)) return { ok: false, reason: 'invalid-envelope' };
      if (!typeAllowed(raw.type)) return { ok: false, reason: 'type-forbidden' };
      if (typeof onMessage === 'function') onMessage(raw.type, raw.data, { id: raw.id });
      return { ok: true, type: raw.type, id: raw.id, data: raw.data };
    },
    allowed(type) {
      return typeAllowed(type);
    },
  };
}
