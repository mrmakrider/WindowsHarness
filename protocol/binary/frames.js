// protocol/binary/frames.js — Multiplexed binary frame spec (T5).
//
// High-bandwidth streams (browser screencast WebP/JPEG blobs and terminal
// bytes) are carried on the WebSocket as binary frames so they never
// head-of-line block the JSON control channel. Each binary frame is:
//
//   byte 0        : channel id (see CHANNEL_*)
//   bytes 1..4    : session/tab id (Uint32BE)
//   bytes 5..     : payload bytes
//
// JSON control messages keep using the existing { type, payload } text frame.

export const CHANNEL_BROWSER_FRAME = 0x01;
export const CHANNEL_TERMINAL_BYTES = 0x02;

export const HEADER_BYTES = 5;

/** Build a binary frame (Uint8Array) with the shared 5-byte header. */
export function buildBinaryFrame(channelId, sessionTabId, payload) {
  const body = payload instanceof Uint8Array ? payload : new Uint8Array(payload);
  const frame = new Uint8Array(HEADER_BYTES + body.length);
  frame[0] = channelId;
  const view = new DataView(frame.buffer);
  view.setUint32(1, sessionTabId >>> 0, false); // big-endian
  frame.set(body, HEADER_BYTES);
  return frame;
}

/** Parse a binary frame. Throws on malformed input. */
export function parseBinaryFrame(frame) {
  if (!(frame instanceof Uint8Array)) {
    throw new TypeError('binary frame must be a Uint8Array');
  }
  if (frame.byteLength < HEADER_BYTES) {
    throw new RangeError(`binary frame too short: ${frame.byteLength} < ${HEADER_BYTES}`);
  }
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  const channelId = frame[0];
  const sessionTabId = view.getUint32(1, false);
  const payload = frame.slice(HEADER_BYTES);
  return { channelId, sessionTabId, payload };
}

/** Validate a channel id is one of the known channels. */
export function isKnownChannel(channelId) {
  return channelId === CHANNEL_BROWSER_FRAME || channelId === CHANNEL_TERMINAL_BYTES;
}
