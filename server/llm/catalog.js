/**
 * catalog.js — LLM model classification helpers.
 *
 * Extracted from server/llm/providers.js as part of the Neon P1-2
 * (llm/router+adapters) decoupling. Pure, dependency-free functions.
 */

/** Matches model names that generate images. */
export function isImageModel(modelName) {
  if (!modelName || typeof modelName !== 'string') return false;
  return /(?<![a-z])(?:image|flux|sdxl|diffusion|dreamshaper|leonardo|kolors|playground|stable-diffusion|dall-e|imagen|midjourney|ideogram|aurora|recraft|klein|schnell|agnes-image)(?![a-z])/i.test(
    modelName,
  );
}

/** Matches model names that generate video. */
export function isVideoModel(modelName) {
  if (!modelName || typeof modelName !== 'string') return false;
  return /(?<![a-z])(?:video|veo|ltx|sora|cogvideo|runway|kling|minimax-video)(?![a-z])/i.test(modelName);
}

/** Matches any media-generation model (image or video). */
export function isMediaModel(modelName) {
  return isImageModel(modelName) || isVideoModel(modelName);
}

const EFFORT_RANK = Object.freeze({
  none: 0,
  off: 0,
  disabled: 0,
  minimal: 1,
  low: 2,
  medium: 3,
  high: 4,
  xhigh: 5,
  max: 6,
});

/**
 * Sort reasoning effort names lowest-to-highest when every name is a known level.
 * Preserves the provider's order if any custom level name appears (#131 / 48768568).
 * @param {string[]} names
 * @returns {string[]}
 */
export function sortReasoningEfforts(names) {
  if (!Array.isArray(names)) return [];
  const clean = [];
  const seen = new Set();
  for (const raw of names) {
    if (typeof raw !== 'string') return [];
    const n = raw.trim().toLowerCase();
    if (!n || n.length > 32 || /[\x00-\x1f\x7f]/.test(n)) return [];
    if (!seen.has(n)) {
      seen.add(n);
      clean.push(n);
    }
  }
  if (clean.length <= 1) return clean;
  if (clean.every(n => Object.prototype.hasOwnProperty.call(EFFORT_RANK, n))) {
    return [...clean].sort((a, b) => EFFORT_RANK[a] - EFFORT_RANK[b]);
  }
  return clean;
}

/**
 * Parse OpenRouter / gateway reasoning capability fields (`reasoning.supported_efforts`,
 * `effort.supported_levels`, `supported_reasoning_efforts`, `default_effort`, etc.).
 * @param {object} modelObj
 * @returns {{ supportedEfforts: string[], defaultEffort: string|null, reasoning: boolean }}
 */
export function parseReasoningCatalogEntry(modelObj) {
  if (!modelObj || typeof modelObj !== 'object') {
    return { supportedEfforts: [], defaultEffort: null, reasoning: false };
  }
  const effortObj = modelObj.effort && typeof modelObj.effort === 'object' ? modelObj.effort : null;
  const reasoningObj = modelObj.reasoning && typeof modelObj.reasoning === 'object' ? modelObj.reasoning : null;

  const rawList =
    effortObj?.supported_levels ??
    reasoningObj?.supported_efforts ??
    modelObj.supported_reasoning_efforts ??
    modelObj.supported_reasoning_levels ??
    null;

  const supportedEfforts = Array.isArray(rawList) ? sortReasoningEfforts(rawList) : [];

  const rawDefault =
    effortObj?.default_level ??
    reasoningObj?.default_effort ??
    modelObj.default_reasoning_effort ??
    modelObj.default_reasoning_level ??
    null;
  const cleanDefault = typeof rawDefault === 'string' ? rawDefault.trim().toLowerCase() : null;
  const defaultEffort = cleanDefault && supportedEfforts.includes(cleanDefault) ? cleanDefault : null;

  const supportedParams = Array.isArray(modelObj.supported_parameters) ? modelObj.supported_parameters : [];
  const reasoning = Boolean(
    modelObj.reasoning === true ||
      reasoningObj?.default_enabled ||
      reasoningObj?.mandatory ||
      modelObj.capabilities?.reasoning === true ||
      supportedParams.includes('reasoning') ||
      supportedParams.includes('reasoning_effort') ||
      supportedEfforts.length > 0,
  );

  return { supportedEfforts, defaultEffort, reasoning };
}
