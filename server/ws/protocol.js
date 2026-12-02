/**
 * protocol.js — Validation/parse helpers for inbound/outbound WS frames.
 *
 * Extracted from server/index.js as part of the Neon P0-1 decomposition.
 * Keeps the gateway thin and gives a single choke point for frame shape.
 */

/** Known inbound message types the gateway handles. */
export const KNOWN_INBOUND_TYPES = new Set([
  'start_run',
  'reattach_run',
  'inject_message',
  'steer_run',
  'cancel_run',
  'resolve_approval',
  'resolve_question',
  'term_input',
  'term_resize',
  'browser_start_screencast',
  'browser_stop_screencast',
  'browser_mouse_event',
  'browser_mouse_move',
  'browser_drag',
  'browser_wait_popup',
  'browser_oauth_approve',
  'browser_key_event',
  'browser_paste',
  'browser_set_viewport',
]);

const OPEN_STATE = 1; // WebSocket.OPEN

/**
 * Parse + validate an inbound frame buffer.
 * @param {Buffer|string} raw
 * @returns {{ type: string, payload: any }}
 * @throws on malformed JSON or unknown type.
 */
export function parseInbound(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error('Malformed WebSocket frame (invalid JSON).');
  }
  const type = data && data.type;
  if (typeof type !== 'string' || !KNOWN_INBOUND_TYPES.has(type)) {
    throw new Error(`Unknown WebSocket message type: ${String(type)}`);
  }
  const payload = data && data.payload !== undefined ? data.payload : {};
  return { type, payload };
}

/**
 * Send a {type, payload} frame if the socket is open.
 * Returns true when sent.
 */
export function sendFrame(ws, type, payload) {
  if (!ws || ws.readyState !== OPEN_STATE) return false;
  ws.send(JSON.stringify({ type, payload }));
  return true;
}

export { OPEN_STATE };
