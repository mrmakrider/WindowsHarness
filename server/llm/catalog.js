/**
 * catalog.js — LLM model classification helpers.
 *
 * Extracted from server/llm/providers.js as part of the Neon P1-2
 * (llm/router+adapters) decoupling. Pure, dependency-free functions.
 */

/** Matches model names that generate images. */
export function isImageModel(modelName) {
  if (!modelName || typeof modelName !== 'string') return false;
  return /image|flux|sdxl|diffusion|dreamshaper|leonardo|kolors|playground|stable-diffusion|dall-e|imagen|midjourney|ideogram|aurora|recraft|klein|schnell|agnes-image/i.test(
    modelName,
  );
}

/** Matches model names that generate video. */
export function isVideoModel(modelName) {
  if (!modelName || typeof modelName !== 'string') return false;
  return /video|veo|ltx|sora|cogvideo|runway|kling|minimax-video/i.test(modelName);
}

/** Matches any media-generation model (image or video). */
export function isMediaModel(modelName) {
  return isImageModel(modelName) || isVideoModel(modelName);
}
