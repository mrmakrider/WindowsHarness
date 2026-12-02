/**
 * lib/image-models.js
 *
 * Shared image-model catalogs + discovery cache, relocated from server/index.js.
 * These are referenced by the media/routes handlers (img-models discovery and
 * image generation). Keeping them in one module lets the route extraction reuse
 * them without duplicating hundreds of lines in index.js.
 */

// Live model cache: provider -> { at, data } (reused by discovery + generation)
export const imgModelsCacheMap = new Map();

export const STATIC_IMAGE_MODELS = [
  { id: 'flux-2-dev', name: 'FLUX.2 dev', author: 'Black Forest Labs', provider: 'cloudflare' },
  { id: 'flux-1-schnell', name: 'FLUX.1 schnell', author: 'Black Forest Labs', provider: 'cloudflare' },
  { id: 'flux-2-klein-4b', name: 'FLUX.2 klein 4B', author: 'Black Forest Labs', provider: 'cloudflare' },
  { id: 'flux-2-klein-9b', name: 'FLUX.2 klein 9B', author: 'Black Forest Labs', provider: 'cloudflare' },
  { id: 'sdxl-lightning', name: 'SDXL-Lightning', author: 'ByteDance', provider: 'cloudflare' },
  {
    id: '@cf/stabilityai/stable-diffusion-xl-base-1.0',
    name: 'SDXL base 1.0',
    author: 'Stability AI',
    provider: 'cloudflare',
  },
  { id: 'dreamshaper-8-lcm', name: 'DreamShaper 8 LCM', author: 'Lykon', provider: 'cloudflare' },
  {
    id: '@cf/runwayml/stable-diffusion-v1-5-inpainting',
    name: 'SD 1.5 inpainting',
    author: 'Runway',
    provider: 'cloudflare',
  },
  { id: '@cf/leonardo/lucid-origin', name: 'Lucid Origin', author: 'Leonardo.AI', provider: 'cloudflare' },
  { id: '@cf/leonardo/phoenix-1.0', name: 'Phoenix 1.0', author: 'Leonardo.AI', provider: 'cloudflare' },
];

export const POLLINATIONS_IMAGE_MODELS = [
  {
    id: 'flux',
    name: 'FLUX.1 Schnell (Default)',
    author: 'Black Forest Labs · High Quality',
    note: '100% Free · Keyless',
  },
  { id: 'flux-realism', name: 'FLUX Realism', author: 'Pollinations · Photorealistic', note: '100% Free · Keyless' },
  { id: 'flux-anime', name: 'FLUX Anime', author: 'Pollinations · Anime & Manga', note: '100% Free · Keyless' },
  { id: 'flux-3d', name: 'FLUX 3D', author: 'Pollinations · 3D Render', note: '100% Free · Keyless' },
  { id: 'flux-pro', name: 'FLUX.1 Pro', author: 'Black Forest Labs', note: '100% Free · Keyless' },
  { id: 'turbo', name: 'SDXL Turbo', author: 'Stability AI · Fast', note: '100% Free · Keyless' },
  { id: 'any-dark', name: 'Any Dark', author: 'Pollinations · Dark/Gothic Style', note: '100% Free · Keyless' },
  { id: 'sana', name: 'Sana (Efficient 4K)', author: 'NVidia · Sana', note: '100% Free · Keyless' },
];

export const GEMINI_IMAGE_MODELS = [
  {
    id: 'gemini-2.5-flash-image',
    name: 'Gemini 2.5 Flash Image (Nano Banana)',
    author: 'Google DeepMind',
    note: 'Fast & High Res',
  },
  {
    id: 'imagen-3.0-generate-002',
    name: 'Imagen 3.0 Generate 002',
    author: 'Google DeepMind',
    note: 'Photorealistic SOTA',
  },
  {
    id: 'imagen-3.0-fast-generate-001',
    name: 'Imagen 3.0 Fast Generate 001',
    author: 'Google DeepMind',
    note: 'Fast Generation',
  },
  {
    id: 'imagen-3.0-capability-001',
    name: 'Imagen 3.0 Capability 001',
    author: 'Google DeepMind',
    note: 'Creative Multimodal',
  },
];

export const HUGGINGFACE_IMAGE_MODELS = [
  { id: 'black-forest-labs/FLUX.1-dev', name: 'FLUX.1 Dev', author: 'Black Forest Labs', note: 'Community SOTA' },
  {
    id: 'black-forest-labs/FLUX.1-schnell',
    name: 'FLUX.1 Schnell',
    author: 'Black Forest Labs',
    note: 'Ultra-Fast 4-Step',
  },
  {
    id: 'stabilityai/stable-diffusion-xl-base-1.0',
    name: 'Stable Diffusion XL Base 1.0',
    author: 'Stability AI',
    note: 'High Definition',
  },
  {
    id: 'stabilityai/stable-diffusion-3.5-large',
    name: 'Stable Diffusion 3.5 Large',
    author: 'Stability AI',
    note: 'Latest Architecture',
  },
  { id: 'ByteDance/SDXL-Lightning', name: 'SDXL-Lightning', author: 'ByteDance', note: 'Lightning Fast' },
  { id: 'runwayml/stable-diffusion-v1-5', name: 'Stable Diffusion v1.5', author: 'Runway', note: 'Classic Versatile' },
];

export const MAI_IMAGE_MODELS = [
  {
    id: 'microsoft/mai-image-2.7',
    name: 'MAI Image 2.7',
    author: 'Microsoft AI',
    note: 'Web · uses your signed-in Microsoft browser session',
    provider: 'mai',
    mode: 'web',
  },
  {
    id: 'microsoft/mai-image-2.7-flash',
    name: 'MAI Image 2.7 Flash (fast)',
    author: 'Microsoft AI',
    note: 'Web · uses your signed-in Microsoft browser session',
    provider: 'mai',
    mode: 'web',
  },
  {
    id: 'microsoft/mai-image-2.6',
    name: 'MAI Image 2.6',
    author: 'Microsoft AI',
    note: 'Web · uses your signed-in Microsoft browser session',
    provider: 'mai',
    mode: 'web',
  },
  {
    id: 'microsoft/mai-image-2.5',
    name: 'MAI Image 2.5',
    author: 'Microsoft AI',
    note: 'Web · uses your signed-in Microsoft browser session',
    provider: 'mai',
    mode: 'web',
  },
];

export const EZMAKER_IMAGE_MODELS = [
  {
    id: 'ezmaker/default',
    name: 'EzMaker AI Image (Default)',
    author: 'EzMaker AI',
    note: 'Web · free, no sign-up, no API key',
    provider: 'ezmaker',
    mode: 'web',
  },
  {
    id: 'ezmaker/photorealistic',
    name: 'EzMaker AI Image (Photorealistic)',
    author: 'EzMaker AI',
    note: 'Web · free, no sign-up, no API key',
    provider: 'ezmaker',
    mode: 'web',
  },
  {
    id: 'ezmaker/anime',
    name: 'EzMaker AI Image (Anime)',
    author: 'EzMaker AI',
    note: 'Web · free, no sign-up, no API key',
    provider: 'ezmaker',
    mode: 'web',
  },
  {
    id: 'ezmaker/3d',
    name: 'EzMaker AI Image (3D)',
    author: 'EzMaker AI',
    note: 'Web · free, no sign-up, no API key',
    provider: 'ezmaker',
    mode: 'web',
  },
  {
    id: 'ezmaker/cyberpunk',
    name: 'EzMaker AI Image (Cyberpunk)',
    author: 'EzMaker AI',
    note: 'Web · free, no sign-up, no API key',
    provider: 'ezmaker',
    mode: 'web',
  },
];

export const OPENAI_IMAGE_MODELS = [
  { id: 'dall-e-3', name: 'DALL-E 3', author: 'OpenAI', note: 'High Detail & Prompt Adherence' },
  { id: 'dall-e-2', name: 'DALL-E 2', author: 'OpenAI', note: 'Fast Standard' },
  { id: 'agnes-image-2.5-flash', name: 'Agnes Image 2.5 Flash', author: 'Agnes Gateway', note: 'Adaptive High-Speed' },
  { id: 'agnes-image-2.1-flash', name: 'Agnes Image 2.1 Flash', author: 'Agnes Gateway', note: 'Fast' },
  { id: 'agnes-image-2.0-flash', name: 'Agnes Image 2.0 Flash', author: 'Agnes Gateway', note: 'Fast' },
  { id: 'flux-2-dev', name: 'FLUX.2 Dev Gateway', author: 'OpenAI-Compatible Gateway', note: 'Custom Endpoint' },
  {
    id: 'sdxl-lightning',
    name: 'SDXL Lightning Gateway',
    author: 'OpenAI-Compatible Gateway',
    note: 'Custom Endpoint',
  },
];

export const AUTO_IMAGE_MODELS = [
  {
    id: 'flux',
    name: 'FLUX.1 Schnell (Pollinations Free)',
    author: 'Black Forest Labs',
    note: '✨ Recommended · 100% Free',
  },
  { id: 'flux-2-dev', name: 'FLUX.2 Dev (Cloudflare / Gateway)', author: 'Black Forest Labs', note: '✨ High Quality' },
  {
    id: 'imagen-3.0-generate-002',
    name: 'Imagen 3 (Google Gemini)',
    author: 'Google DeepMind',
    note: 'Photorealistic',
  },
  { id: 'dall-e-3', name: 'DALL-E 3 (OpenAI)', author: 'OpenAI', note: 'High Detail' },
  {
    id: 'flux-1-schnell',
    name: 'FLUX.1 Schnell (Cloudflare)',
    author: 'Cloudflare Workers AI',
    note: 'Fast Free Tier',
  },
  { id: 'sdxl-lightning', name: 'SDXL-Lightning (Fast SDXL)', author: 'ByteDance', note: 'Ultra-Fast' },
  { id: 'agnes-image-2.5-flash', name: 'Agnes Image 2.5 Flash', author: 'Adaptive Gateway', note: 'Adaptive' },
  { id: 'agnes-image-2.1-flash', name: 'Agnes Image 2.1 Flash', author: 'Adaptive Gateway', note: 'Fast' },
  { id: 'agnes-image-2.0-flash', name: 'Agnes Image 2.0 Flash', author: 'Adaptive Gateway', note: 'Fast' },
  {
    id: 'microsoft/mai-image-2.7',
    name: 'MAI Image 2.7 (Microsoft AI Web)',
    author: 'Microsoft AI',
    note: '✨ Photorealistic · Keyless Web',
  },
  {
    id: 'microsoft/mai-image-2.7-flash',
    name: 'MAI Image 2.7 Flash (Microsoft AI Web)',
    author: 'Microsoft AI',
    note: '✨ Ultra-Fast · Keyless Web',
  },
];

/**
 * Uncensored AI text-to-image models (api.uncensored.com).
 * Curated from the public catalog (`GET /v1/models?type=image`). These are
 * generation models only — kept separate from chat/video so nothing overlaps.
 */
export const UNCENSORED_IMAGE_MODELS = [
  { id: 'seedream-v5.5', name: 'Seedream v5.5', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I' },
  { id: 'h3-image', name: 'H3 Image', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I · 1K/2K/4K' },
  { id: 'z-image-uncensored', name: 'Z Image Uncensored', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I · prompt_extend' },
  { id: 'z-image-turbo', name: 'Z Image Turbo', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I · negative_prompt' },
  { id: 'wan-2.7-text-to-image-pro', name: 'Wan 2.7 Text-to-Image Pro', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I' },
  { id: 'wan-2.7-text-to-image', name: 'Wan 2.7 Text-to-Image', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I' },
  { id: 'nano-banana-pro-ultra', name: 'Nano Banana Pro Ultra', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I · 4K/8K' },
  { id: 'nano-banana-2', name: 'Nano Banana 2', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I · web/image search' },
  { id: 'nano-banana-pro', name: 'Nano Banana Pro', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I' },
  { id: 'gpt-image-2', name: 'GPT Image 2 Text-to-Image', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I' },
  { id: 'seedream-v5', name: 'Seedream v5', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I' },
  { id: 'flux-2-pro', name: 'Flux 2 Pro', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I' },
  { id: 'flux-2', name: 'Flux 2', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I' },
  { id: 'realism-2', name: 'Realism 2.0', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I · negative_prompt' },
  { id: 'wan-2.6', name: 'Wan 2.6', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I' },
  { id: 'seedream-v4.5', name: 'Seedream v4.5', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I' },
  { id: 'lustify-v7', name: 'Lustify v7', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I · negative_prompt' },
  { id: 'prefect-pony-xl', name: 'Prefect Pony XL', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I' },
  { id: 'nano-banana', name: 'Nano Banana', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I · web/image search' },
  { id: 'gpt-image', name: 'GPT Image', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I' },
  { id: 'realism', name: 'Realism', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I · negative_prompt' },
  { id: 'model-1.2', name: 'Wan v2.2', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I' },
  { id: 'model-1.1', name: 'Flux Pro v1.1', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I' },
  { id: 'model-pro', name: 'Flux Pro', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I' },
  { id: 'model-dev', name: 'Flux Dev', author: 'Uncensored AI', provider: 'uncensored', note: 'T2I · default' },
];
