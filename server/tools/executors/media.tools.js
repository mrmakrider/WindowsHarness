/**
 * media.tools.js — Binary media header parsing.
 *
 * Extracted from server/tools/index.js as part of the Neon P0-2 decomposition.
 *
 * Reads PNG/JPEG/GIF/WebP/BMP pixel dimensions by parsing the binary header.
 * This is a pure, side-effect-free function (reads a file synchronously) so it
 * can be unit-tested / fuzzed in isolation. (Moving to worker_threads for the
 * hot path is a follow-up tuning step; the function itself is isolated here.)
 */
import fs from 'fs';

/**
 * Read PNG/JPEG/GIF/WebP/BMP pixel dimensions by parsing the binary header.
 * Returns { width, height, format } (or default 0s / unknown format).
 */
export function readImageDimensions(filePath) {
  const out = { width: null, height: null, format: null };
  let buf;
  try {
    buf = fs.readFileSync(filePath);
  } catch {
    return out;
  }
  if (buf.length < 24) return out;

  // PNG (8-byte signature, then IHDR chunk: W(4) H(4))
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    out.format = 'png';
    out.width = buf.readUInt32BE(16);
    out.height = buf.readUInt32BE(20);
    return out;
  }

  // JPEG (scan markers: SOF0-SOF15, excluding SOF1 used in JPEG 2000)
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    out.format = 'jpeg';
    let i = 2;
    while (i < buf.length - 9) {
      if (buf[i] !== 0xff) { i += 1; continue; }
      const marker = buf[i + 1];
      if (marker === 0xd8 || marker === 0xd9) { i += 2; continue; }
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc && marker !== 0xc6 && marker !== 0xca && marker !== 0xce) {
        out.height = buf.readUInt16BE(i + 5);
        out.width = buf.readUInt16BE(i + 7);
        return out;
      }
      i += 2 + len;
    }
    return out;
  }

  // GIF ("GIF87a"/"GIF89a")
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) {
    out.format = 'gif';
    out.width = buf.readUInt16LE(6);
    out.height = buf.readUInt16LE(8);
    return out;
  }

  // BMP ("BM")
  if (buf[0] === 0x42 && buf[1] === 0x4d) {
    out.format = 'bmp';
    out.width = buf.readInt32LE(18);
    out.height = Math.abs(buf.readInt32LE(22));
    return out;
  }

  // WebP (RIFF....WEBP)
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    out.format = 'webp';
    const vp8x = buf.indexOf(Buffer.from('VP8X'));
    if (vp8x > 0) {
      out.width = 1 + buf.readUIntLE(vp8x + 4, 3);
      out.height = 1 + buf.readUIntLE(vp8x + 7, 3);
    } else {
      const vp8 = buf.indexOf(Buffer.from('VP8 '));
      if (vp8 > 0) {
        out.width = buf.readUInt16LE(vp8 + 26) & 0x3fff;
        out.height = buf.readUInt16LE(vp8 + 28) & 0x3fff;
      }
    }
    return out;
  }

  return out;
}
