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
      if (buf[i] !== 0xff) {
        i += 1;
        continue;
      }
      const marker = buf[i + 1];
      if (marker === 0xd8 || marker === 0xd9) {
        i += 2;
        continue;
      }
      const len = buf.readUInt16BE(i + 2);
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc &&
        marker !== 0xc6 &&
        marker !== 0xca &&
        marker !== 0xce
      ) {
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

const POLLINATIONS_MODEL_IDS = new Set([
  'flux',
  'flux-realism',
  'flux-anime',
  'flux-3d',
  'flux-pro',
  'turbo',
  'any-dark',
  'sana',
]);

const UNCENSORED_MODEL_IDS = new Set([
  'seedream-v5.5', 'h3-image', 'z-image-uncensored', 'z-image-turbo',
  'wan-2.7-text-to-image-pro', 'wan-2.7-text-to-image', 'nano-banana-pro-ultra', 'nano-banana-2',
  'nano-banana-pro', 'gpt-image-2', 'seedream-v5', 'flux-2-pro', 'flux-2', 'realism-2',
  'wan-2.6', 'seedream-v4.5', 'lustify-v7', 'prefect-pony-xl', 'nano-banana', 'gpt-image',
  'realism', 'model-1.2', 'model-1.1', 'model-pro', 'model-dev',
]);

function stripRedacted(cfg, fallbackSecret = '•••set•••') {
  if (!cfg || typeof cfg !== 'object') return {};
  const out = { ...cfg };
  if (out.apiKey === fallbackSecret) delete out.apiKey;
  if (out.apiToken === fallbackSecret) delete out.apiToken;
  return out;
}

function promptExplicitlyMentions(userPrompt, value) {
  const hay = String(userPrompt || '').toLowerCase();
  const needle = String(value || '').trim().toLowerCase();
  if (!hay || !needle || needle === 'auto') return false;
  if (hay.includes(needle)) return true;
  const slug = needle.split('/').pop();
  return Boolean(slug && slug.length >= 4 && hay.includes(slug));
}

/**
 * Authoritatively resolve the effective media provider, model, dimensions,
 * and credentials for image/video generation across Settings, per-chat
 * overrides (`mediaOptions`), and tool arguments.
 */
export function resolveMediaSelection({
  args = {},
  settings = {},
  mediaOptions = null,
  userPrompt = '',
  fromAgentRun = false,
  video = false,
  redactedPlaceholder = '•••set•••',
} = {}) {
  const baseSection = (video ? settings.videoGen : settings.imageGen) || {};
  const overrideSection = (video ? mediaOptions?.videoGen : mediaOptions?.imageGen) || {};
  const cfg = {
    ...baseSection,
    ...stripRedacted(overrideSection, redactedPlaceholder),
  };

  const configuredProvider = String(cfg.provider || 'auto').trim() || 'auto';
  const configuredModel = String(cfg.model || '').trim();
  const argProvider = typeof args.provider === 'string' ? args.provider.trim() : '';
  const argModel = typeof args.model === 'string' ? args.model.trim() : '';

  let effProvider;
  let effModel;

  if (fromAgentRun) {
    const userAskedProvider = promptExplicitlyMentions(userPrompt, argProvider);
    const userAskedModel = promptExplicitlyMentions(userPrompt, argModel);
    const explicitUserOverride = userAskedProvider || userAskedModel;

    if (argModel && (explicitUserOverride || !configuredModel)) {
      effModel = argModel;
    } else {
      effModel = configuredModel || argModel || '';
    }

    if (
      argProvider &&
      argProvider.toLowerCase() !== 'auto' &&
      (explicitUserOverride || (configuredProvider.toLowerCase() === 'auto' && !configuredModel))
    ) {
      effProvider = argProvider;
    } else {
      effProvider = configuredProvider;
    }
  } else {
    effProvider = argProvider || configuredProvider || 'auto';
    effModel = argModel || configuredModel || '';
  }

  // Infer concrete provider when configured as 'auto' and a provider-specific model is chosen
  if (!video && String(effProvider).toLowerCase() === 'auto' && effModel) {
    const low = effModel.toLowerCase();
    if (/^(?:microsoft\/)?mai-/.test(low)) {
      effProvider = 'mai';
    } else if (low.startsWith('ezmaker/')) {
      effProvider = 'ezmaker';
    } else if (POLLINATIONS_MODEL_IDS.has(low)) {
      effProvider = 'pollinations';
    } else if (UNCENSORED_MODEL_IDS.has(low)) {
      effProvider = 'uncensored';
    }
  }

  const width = args.width || cfg.width || undefined;
  const height = args.height || cfg.height || undefined;

  return {
    provider: effProvider,
    model: effModel,
    width,
    height,
    cfg,
  };
}
