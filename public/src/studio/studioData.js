/**
 * studioData.js — Presets, catalogs, batch variation matrix, and export formatters
 * for the Windows Harness Media Studio.
 */

export const MEDIA_MODES = [
  { id: 'image', label: 'Image Studio', icon: 'image' },
  { id: 'video', label: 'Video Studio', icon: 'video' },
  { id: 'audio', label: 'Audio & Voice', icon: 'audio' },
];

export const IMAGE_PROVIDERS = [
  { id: 'auto', label: '✨ Auto (Smart Adaptive)' },
  { id: 'pollinations', label: 'Pollinations (100% Free · Keyless)' },
  { id: 'mai', label: 'Microsoft MAI Image (Web · Keyless)' },
  { id: 'ezmaker', label: 'EzMaker AI Image (Web · Free)' },
  { id: 'gemini', label: 'Google Gemini (Nano Banana / Imagen)' },
  { id: 'cloudflare', label: 'Cloudflare Workers AI (Free Tier)' },
  { id: 'huggingface', label: 'Hugging Face Inference' },
  { id: 'openai-compat', label: 'OpenAI-Compatible Gateway' },
  { id: 'custom', label: 'Custom / Local (ComfyUI, A1111, vLLM)' },
];

export const VIDEO_PROVIDERS = [
  { id: 'auto', label: '✨ Auto (Adaptive Video)' },
  { id: 'gemini', label: 'Google DeepMind (Veo 3)' },
  { id: 'fal', label: 'fal.ai (LTX Video / Hunyuan)' },
  { id: 'replicate', label: 'Replicate (Wan / Kling / SVD)' },
  { id: 'custom', label: 'Custom / Local Video Endpoint' },
];

export const AUDIO_PROVIDERS = [
  { id: 'browser', label: 'Native Browser Speech (Offline)' },
  { id: 'mai', label: 'Microsoft MAI Voice' },
  { id: 'openai', label: 'OpenAI TTS' },
  { id: 'elevenlabs', label: 'ElevenLabs Voice' },
  { id: 'gemini', label: 'Google Gemini Audio' },
  { id: 'custom', label: 'Custom / Local (Kokoro, XTTS, Piper)' },
];

export const ASPECT_RATIOS = {
  '1:1': { label: '1:1 Square', width: 1024, height: 1024, ratio: 1 },
  '16:9': { label: '16:9 Cinema', width: 1792, height: 1024, ratio: 16 / 9 },
  '9:16': { label: '9:16 Vertical', width: 1024, height: 1792, ratio: 9 / 16 },
  '4:3': { label: '4:3 Classic', width: 1152, height: 864, ratio: 4 / 3 },
  '3:4': { label: '3:4 Editorial', width: 864, height: 1152, ratio: 3 / 4 },
  '21:9': { label: '21:9 Ultrawide', width: 1920, height: 820, ratio: 21 / 9 },
};

export const ART_STYLES = {
  photorealistic: {
    label: 'Photorealistic',
    tokens: 'photorealistic, ultra-detailed photography, authentic optical lens characteristics, natural film grain',
    negatives: 'cartoon, anime, illustration, painting, CGI plastic, blurry, distorted',
  },
  realistic: {
    label: 'Realistic',
    tokens: 'ultra-realistic live-action photography, true-to-life skin texture, natural optical physics',
    negatives: 'cartoon, anime, CGI plastic, oversaturated, blurry, deformed',
  },
  cinematic: {
    label: 'Cinematic Film',
    tokens: 'cinematic film still, anamorphic lens, atmospheric depth, rich color grading, dramatic storytelling',
    negatives: 'amateur snapshot, flat lighting, low budget, watermark, oversharpened',
  },
  filmic: {
    label: 'Filmic',
    tokens: '35mm filmic cinematography, subtle halation, shallow depth of field, atmospheric storytelling',
    negatives: 'flat smartphone snapshot, harsh digital sharpening, watermark',
  },
  editorial: {
    label: 'Editorial Fashion',
    tokens: 'high-fashion magazine editorial, crisp studio strobes, Vogue-caliber art direction, razor-sharp focus',
    negatives: 'amateur selfie, distorted hands, harsh flash glare',
  },
  illustration: {
    label: 'Illustration',
    tokens: 'crafted editorial illustration, expressive linework, cohesive color palette, print-ready artwork',
    negatives: 'muddy rendering, blurry, generic stock photo, artifacts',
  },
  '3d': {
    label: '3D Render',
    tokens: 'polished 3D Octane/Blender render, physically based shaders, soft global illumination, crisp silhouettes',
    negatives: '2D flat sketch, low-poly artifacts, noisy render, distorted perspective',
  },
  'isometric-3d': {
    label: '3D Isometric Render',
    tokens: 'stylized 3D Octane render, soft global illumination, subsurface scattering, miniature diorama craft',
    negatives: '2D flat sketch, noisy, distorted perspective',
  },
  anime: {
    label: 'Anime / Stylized',
    tokens: 'high-budget anime feature film art, crisp linework, vibrant cel-shaded lighting, Makoto Shinkai sky',
    negatives: 'photorealistic skin pores, 3D uncanny valley, muddy colors',
  },
  graphic: {
    label: 'Graphic Design',
    tokens: 'bold Swiss graphic design, crisp vector geometry, striking visual hierarchy, clean typographic balance',
    negatives: 'cluttered, blurry edges, muddy textures, amateur layout',
  },
  retro: {
    label: 'Retro / Analog',
    tokens: 'authentic retro analog aesthetic, nostalgic color palette, classic print/film grain, timeless styling',
    negatives: 'sterile modern CGI, harsh neon HDR, oversharpened',
  },
  vintage: {
    label: 'Vintage Analog',
    tokens: 'vintage analog film photography, Kodak Portra warmth, subtle halation, timeless nostalgic atmosphere',
    negatives: 'modern digital HDR, neon, synthetic CGI',
  },
  artistic: {
    label: 'Fine Art / Painterly',
    tokens: 'expressive fine art masterpiece, rich brushwork, museum gallery quality, harmonious palette',
    negatives: 'bland, stock photo, sterile, ugly, deformed',
  },
  minimalist: {
    label: 'Minimalist Design',
    tokens: 'minimalist aesthetic, clean negative space, deliberate geometry, refined modern composition',
    negatives: 'cluttered, chaotic, noisy, overcrowded, messy background',
  },
  dramatic: {
    label: 'Dramatic Chiaroscuro',
    tokens: 'dramatic high-contrast chiaroscuro, deep shadows, sculpted highlights, intense emotional tension',
    negatives: 'flat washed-out lighting, dull, low contrast',
  },
  cyberpunk: {
    label: 'Cyberpunk / Neon',
    tokens: 'cyberpunk sci-fi aesthetic, rain-slicked reflections, volumetric neon glow, high-tech dystopian detail',
    negatives: 'rustic, pastoral, washed out, muted monochrome',
  },
  fantasy: {
    label: 'Ethereal Fantasy',
    tokens: 'ethereal high-fantasy concept art, luminous magic particles, epic scale, painterly realism',
    negatives: 'mundane, modern office, sterile, flat',
  },
  abstract: {
    label: 'Abstract Sculpture',
    tokens: 'avant-garde abstract visual art, fluid sculptural forms, bold tonal interplay, gallery installation',
    negatives: 'literal stock imagery, mundane portrait, text',
  },
};

export const PROMPT_CATEGORIES = [
  { id: 'All', label: 'All Categories', icon: 'gallery' },
  { id: 'Cinematic Scenes', label: 'Cinematic Scenes', icon: 'video' },
  { id: 'Product Ads', label: 'Product Ads', icon: 'projects' },
  { id: 'Portraits & Headshots', label: 'Portraits & Headshots', icon: 'eye' },
  { id: 'Fashion & Beauty', label: 'Fashion & Beauty', icon: 'wand' },
  { id: 'Posters & Covers', label: 'Posters & Covers', icon: 'library' },
  { id: 'Illustration & Art', label: 'Illustration & Art', icon: 'studio' },
  { id: 'Characters & Concept Art', label: 'Characters & Concept Art', icon: 'star' },
  { id: 'Infographics & Diagrams', label: 'Infographics & Diagrams', icon: 'analytics' },
  { id: 'Logos & Branding', label: 'Logos & Branding', icon: 'edit' },
  { id: 'Architecture & Interiors', label: 'Architecture & Interiors', icon: 'stage' },
  { id: 'Landscapes & Environments', label: 'Landscapes & Environments', icon: 'image' },
  { id: 'Other', label: 'Other', icon: 'add' },
];

export const DEFAULT_FIELD_PRESETS = {
  subjects: [
    'Stylish young woman in tailored minimalist streetwear',
    'Confident editorial fashion model in structured coat',
    'Charismatic athlete in dramatic stadium spotlight',
    'Futuristic cyber-samurai warrior with neon visor',
    'Luxury brushed-titanium chronograph wristwatch',
    'Minimalist matte glass perfume flacon',
  ],
  environments: [
    'Seamless dark studio cyclorama with soft floor reflections',
    'Rain-slicked neon-lit Tokyo street at dusk',
    'Sunlit brutalist travertine architectural gallery',
    'Golden-hour coastal cliff overlooking misty ocean',
    'Cozy warm-lit modern loft apartment at night',
    'Clean editorial gradient backdrop with negative space',
  ],
  customTwists: [
    'warm golden-hour rim light',
    'shallow 85mm creamy bokeh',
    'Kodak Portra 400 analog film grain',
    'bold minimalist editorial typography',
    'wet reflective floor surface',
    'volumetric atmospheric mist',
    'no text, no watermark',
  ],
};

export const QUALITY_PRESETS = {
  draft: { label: 'Draft (Fast)', tokens: 'clean render, clear silhouette' },
  standard: { label: 'Standard', tokens: 'high quality, crisp detail, well-balanced exposure' },
  professional: {
    label: 'Professional Studio',
    tokens: 'studio-grade quality, sharp focus, intricate surface textures, physically accurate lighting',
  },
  masterpiece: {
    label: 'Masterpiece 8K',
    tokens: 'masterpiece, ultra-detailed, 8K UHD clarity, award-winning art direction, exquisite micro-detail',
  },
};

export const COMPOSITION_STYLES = {
  'rule-of-thirds': { label: 'Rule of Thirds', tokens: 'rule of thirds balanced framing' },
  centered: { label: 'Centered Hero', tokens: 'centered hero framing, commanding symmetry' },
  'golden-ratio': { label: 'Golden Ratio', tokens: 'golden ratio spiral composition, organic visual flow' },
  'leading-lines': { label: 'Leading Lines', tokens: 'strong leading lines drawing the eye to the focal subject' },
  symmetrical: { label: 'Architectural Symmetry', tokens: 'exact bilateral symmetry, balanced perspective' },
};

export const TARGET_DIALECTS = {
  auto: { label: 'Universal / Auto' },
  flux: { label: 'Flux (Pro / Schnell)' },
  midjourney: { label: 'Midjourney v6' },
  dalle: { label: 'DALL-E 3' },
  stable: { label: 'SDXL / SD 3.5' },
  gemini: { label: 'Gemini / Imagen' },
  mai: { label: 'Microsoft MAI Image' },
  video: { label: 'Video / Veo / LTX' },
};

export const MOOD_OPTIONS = [
  { id: 'confident', label: 'Confident & Bold' },
  { id: 'mysterious', label: 'Mysterious & Atmospheric' },
  { id: 'joyful', label: 'Joyful & Radiant' },
  { id: 'dramatic', label: 'Dramatic & Intense' },
  { id: 'peaceful', label: 'Peaceful & Serene' },
  { id: 'elegant', label: 'Elegant & Refined' },
  { id: 'futuristic', label: 'Futuristic & Sleek' },
  { id: 'melancholic', label: 'Melancholic & Poetic' },
];

export const LIGHTING_PRESETS = {
  'three-point': {
    label: 'Three-Point Studio',
    key: { intensity: 1.4, position: [5, 7, 5], color: '#fff7ed' },
    fill: { intensity: 0.45, position: [-5, 3, 4], color: '#93c5fd' },
    back: { intensity: 0.75, position: [0, 5, -7], color: '#f472b6' },
    ambient: 0.32,
  },
  studio: {
    label: 'Softbox Clean Studio',
    key: { intensity: 1.5, position: [4, 8, 6], color: '#ffffff' },
    fill: { intensity: 0.65, position: [-5, 5, 5], color: '#e2e8f0' },
    back: { intensity: 0.55, position: [0, 7, -6], color: '#c7d2fe' },
    ambient: 0.45,
  },
  dramatic: {
    label: 'Dramatic Chiaroscuro',
    key: { intensity: 2.1, position: [6, 8, 3], color: '#fde68a' },
    fill: { intensity: 0.12, position: [-6, 2, -3], color: '#38bdf8' },
    back: { intensity: 0.95, position: [-2, 6, -7], color: '#fb7185' },
    ambient: 0.12,
  },
  natural: {
    label: 'Natural Daylight',
    key: { intensity: 1.25, position: [8, 10, 6], color: '#fffbeb' },
    fill: { intensity: 0.5, position: [-6, 4, 4], color: '#bae6fd' },
    back: { intensity: 0.2, position: [0, 4, -6], color: '#e0f2fe' },
    ambient: 0.52,
  },
  rim: {
    label: 'Neon Rim Silhouette',
    key: { intensity: 0.65, position: [3, 6, 4], color: '#e0e7ff' },
    fill: { intensity: 0.25, position: [-5, 3, 2], color: '#22d3ee' },
    back: { intensity: 1.75, position: [0, 5, -6], color: '#a855f7' },
    ambient: 0.18,
  },
  'golden-hour': {
    label: 'Golden Hour Sunset',
    key: { intensity: 1.7, position: [8, 3.5, 4], color: '#fb923c' },
    fill: { intensity: 0.4, position: [-6, 5, 4], color: '#818cf8' },
    back: { intensity: 0.85, position: [-3, 4, -6], color: '#facc15' },
    ambient: 0.28,
  },
  cyberpunk: {
    label: 'Cyberpunk Dual-Neon',
    key: { intensity: 1.45, position: [5, 5, 5], color: '#22d3ee' },
    fill: { intensity: 0.75, position: [-6, 4, 3], color: '#f43f5e' },
    back: { intensity: 1.2, position: [0, 6, -6], color: '#a855f7' },
    ambient: 0.2,
  },
  softbox: {
    label: 'Product Overhead Softbox',
    key: { intensity: 1.6, position: [0, 9, 3], color: '#ffffff' },
    fill: { intensity: 0.6, position: [-5, 3, 5], color: '#f1f5f9' },
    back: { intensity: 0.7, position: [5, 3, -5], color: '#cbd5e1' },
    ambient: 0.48,
  },
};

export const CAMERA_ANGLES = {
  'three-quarter': { label: '3/4 Hero', position: [7.5, 4.2, 7.5], target: [0, 0.3, 0], focalLength: 50 },
  'eye-level': { label: 'Eye Level', position: [0, 1.2, 8.5], target: [0, 0.5, 0], focalLength: 50 },
  'low-angle': { label: 'Low Hero', position: [3.2, -0.6, 6.8], target: [0, 1.0, 0], focalLength: 35 },
  overhead: { label: 'Top Flat-Lay', position: [0.1, 10.5, 1.2], target: [0, 0, 0], focalLength: 50 },
  macro: { label: 'Macro 85mm', position: [2.8, 1.6, 3.8], target: [0, 0.3, 0], focalLength: 85 },
  'wide-establishing': { label: 'Wide 24mm', position: [10.5, 6.0, 10.5], target: [0, 0, 0], focalLength: 24 },
  'dutch-tilt': { label: 'Dynamic 35mm', position: [-6.2, 2.8, 6.8], target: [0, 0.4, 0], focalLength: 35 },
};

export const MATERIAL_SWATCHES = {
  chrome: { label: 'Polished Chrome', color: '#e2e8f0', metalness: 0.95, roughness: 0.08, emissive: false },
  'matte-clay': { label: 'Matte Ceramic', color: '#cbd5e1', metalness: 0.05, roughness: 0.85, emissive: false },
  'brushed-gold': { label: 'Brushed Gold', color: '#f59e0b', metalness: 0.88, roughness: 0.25, emissive: false },
  'frosted-glass': { label: 'Frosted Quartz', color: '#bae6fd', metalness: 0.2, roughness: 0.18, emissive: false },
  obsidian: { label: 'Dark Obsidian', color: '#334155', metalness: 0.6, roughness: 0.2, emissive: false },
  'neon-emissive': { label: 'Neon Core', color: '#818cf8', metalness: 0.4, roughness: 0.2, emissive: true },
  'pearl-ceramic': { label: 'Warm Pearl', color: '#fef3c7', metalness: 0.25, roughness: 0.3, emissive: false },
};

export const SCENE_PRESETS = {
  studio: {
    label: 'Studio Cyclorama',
    backgroundType: 'studio',
    bgColor: '#111522',
    lightingPreset: 'three-point',
    cameraAngle: 'three-quarter',
    materialSwatch: 'chrome',
    style: 'photorealistic',
    mood: 'elegant',
    environment: 'seamless dark cyclorama photography studio with subtle floor reflections',
    objects: [
      { id: 'hero-1', type: 'sphere', name: 'Hero Subject', position: [0, 0.7, 0], scale: [1.3, 1.3, 1.3], rotation: [0, 0, 0], isPrimary: true },
      { id: 'plinth-1', type: 'cylinder', name: 'Studio Plinth', position: [0, -1.0, 0], scale: [1.6, 0.7, 1.6], rotation: [0, 0, 0] },
    ],
  },
  product: {
    label: 'Luxury Product Shoot',
    backgroundType: 'gradient',
    bgColor: '#0f172a',
    lightingPreset: 'softbox',
    cameraAngle: 'macro',
    materialSwatch: 'brushed-gold',
    style: 'photorealistic',
    mood: 'elegant',
    environment: 'minimalist luxury product photography stage with brushed slate pedestal',
    objects: [
      { id: 'prod-1', type: 'cylinder', name: 'Product Bottle', position: [0, 0.6, 0], scale: [0.85, 1.45, 0.85], rotation: [0, 0, 0], isPrimary: true },
      { id: 'prod-cap', type: 'cube', name: 'Faceted Cap', position: [0, 2.25, 0], scale: [0.55, 0.45, 0.55], rotation: [0, 0.5, 0] },
      { id: 'prod-base', type: 'cube', name: 'Slate Pedestal', position: [0, -1.1, 0], scale: [2.2, 0.6, 2.2], rotation: [0, 0.2, 0] },
    ],
  },
  portrait: {
    label: 'Editorial Portrait Rig',
    backgroundType: 'studio',
    bgColor: '#171321',
    lightingPreset: 'dramatic',
    cameraAngle: 'eye-level',
    materialSwatch: 'pearl-ceramic',
    style: 'editorial',
    mood: 'confident',
    environment: 'softly lit portrait studio backdrop with subtle rim separation',
    objects: [
      { id: 'bust-head', type: 'sphere', name: 'Subject Head', position: [0, 1.35, 0], scale: [0.85, 1.0, 0.85], rotation: [0, 0, 0], isPrimary: true },
      { id: 'bust-torso', type: 'cylinder', name: 'Subject Shoulders', position: [0, -0.35, 0], scale: [1.2, 1.1, 0.75], rotation: [0, 0, 0] },
    ],
  },
  outdoor: {
    label: 'Golden Hour Outdoor',
    backgroundType: 'outdoor',
    bgColor: '#1e3a5f',
    lightingPreset: 'golden-hour',
    cameraAngle: 'wide-establishing',
    materialSwatch: 'matte-clay',
    style: 'cinematic',
    mood: 'peaceful',
    environment: 'expansive sunlit alpine ridge at golden hour with long atmospheric shadows',
    objects: [
      { id: 'mono-main', type: 'pyramid', name: 'Central Monolith', position: [0, 0.6, 0], scale: [1.6, 2.2, 1.6], rotation: [0, 0.4, 0], isPrimary: true },
      { id: 'mono-2', type: 'cube', name: 'Outcrop Left', position: [-3.1, -0.5, -1.4], scale: [1.1, 1.3, 1.1], rotation: [0.1, 0.3, 0] },
      { id: 'mono-3', type: 'cone', name: 'Spire Right', position: [3.2, -0.2, -2.0], scale: [1.0, 1.8, 1.0], rotation: [0, 0, 0] },
    ],
  },
  interior: {
    label: 'Architectural Interior',
    backgroundType: 'solid',
    bgColor: '#1f1d1a',
    lightingPreset: 'natural',
    cameraAngle: 'eye-level',
    materialSwatch: 'matte-clay',
    style: 'minimalist',
    mood: 'peaceful',
    environment: 'sunlit minimalist gallery interior with arched concrete alcove and warm travertine floor',
    objects: [
      { id: 'arch-1', type: 'arch', name: 'Gallery Arch', position: [0, 0.5, -1.8], scale: [2.4, 2.4, 1.2], rotation: [0, 0, 0] },
      { id: 'sculpt-1', type: 'torus', name: 'Centerpiece Sculpture', position: [0, 0.4, 0.4], scale: [1.1, 1.1, 1.1], rotation: [0.4, 0.5, 0], isPrimary: true },
    ],
  },
  'sci-fi': {
    label: 'Cyberpunk Sci-Fi',
    backgroundType: 'gradient',
    bgColor: '#070918',
    lightingPreset: 'cyberpunk',
    cameraAngle: 'low-angle',
    materialSwatch: 'obsidian',
    style: 'cyberpunk',
    mood: 'futuristic',
    environment: 'rain-slicked futuristic megacity plaza bathed in cyan and magenta holographic neon',
    objects: [
      { id: 'core-1', type: 'torus', name: 'Energy Halo', position: [0, 1.1, 0], scale: [1.6, 1.6, 1.6], rotation: [0.2, 0.3, 0], isPrimary: true },
      { id: 'tower-l', type: 'cube', name: 'Megastructure Left', position: [-3.4, 1.2, -2.5], scale: [1.2, 3.6, 1.2], rotation: [0, 0.2, 0] },
      { id: 'tower-r', type: 'cube', name: 'Megastructure Right', position: [3.5, 1.5, -3.0], scale: [1.3, 4.0, 1.3], rotation: [0, -0.3, 0] },
    ],
  },
  fantasy: {
    label: 'Mystic Fantasy Shrine',
    backgroundType: 'gradient',
    bgColor: '#120d26',
    lightingPreset: 'rim',
    cameraAngle: 'low-angle',
    materialSwatch: 'neon-emissive',
    style: 'fantasy',
    mood: 'mysterious',
    environment: 'ancient floating stone sanctuary surrounded by luminous arcane dust and twilight mist',
    objects: [
      { id: 'crystal-1', type: 'pyramid', name: 'Arcane Crystal', position: [0, 1.4, 0], scale: [1.1, 2.0, 1.1], rotation: [0.15, 0.7, 0.1], isPrimary: true },
      { id: 'ring-1', type: 'torus', name: 'Orbital Ring', position: [0, 1.3, 0], scale: [2.1, 2.1, 2.1], rotation: [1.2, 0.3, 0.2] },
      { id: 'altar-1', type: 'cylinder', name: 'Stone Altar', position: [0, -1.0, 0], scale: [1.8, 0.7, 1.8], rotation: [0, 0, 0] },
    ],
  },
  architectural: {
    label: 'Brutalist Architecture',
    backgroundType: 'outdoor',
    bgColor: '#1e293b',
    lightingPreset: 'dramatic',
    cameraAngle: 'wide-establishing',
    materialSwatch: 'matte-clay',
    style: 'minimalist',
    mood: 'dramatic',
    environment: 'monumental brutalist concrete pavilion casting razor-sharp geometric shadows across water',
    objects: [
      { id: 'pav-1', type: 'cube', name: 'Cantilever Wing', position: [0, 1.2, 0], scale: [3.6, 0.8, 1.6], rotation: [0, 0.25, 0], isPrimary: true },
      { id: 'pav-2', type: 'cube', name: 'Support Pier', position: [-1.2, -0.4, 0], scale: [0.9, 2.2, 1.2], rotation: [0, 0.25, 0] },
      { id: 'pav-3', type: 'arch', name: 'Portal Frame', position: [2.4, 0.2, -1.6], scale: [1.8, 2.4, 1.0], rotation: [0, -0.4, 0] },
    ],
  },
};

export function generateBatchMatrix(count, options, currentSettings) {
  const lightingKeys = Object.keys(LIGHTING_PRESETS);
  const angleKeys = Object.keys(CAMERA_ANGLES);
  const styleKeys = Object.keys(ART_STYLES);
  const compKeys = Object.keys(COMPOSITION_STYLES);

  const items = [];
  for (let i = 0; i < count; i++) {
    const seed = Math.floor(100000 + Math.random() * 899999);
    items.push({
      index: i + 1,
      seed,
      lighting: options.varyLighting ? lightingKeys[i % lightingKeys.length] : currentSettings.lightingPreset,
      angle: options.varyAngle ? angleKeys[i % angleKeys.length] : currentSettings.cameraAngle,
      style: options.varyStyle ? styleKeys[i % styleKeys.length] : currentSettings.style,
      composition: options.varyComposition ? compKeys[i % compKeys.length] : currentSettings.composition,
    });
  }
  return items;
}

export function buildPromptCollectionText(history = [], favorites = []) {
  const lines = [`Windows Harness Media Studio — Prompt Export (${new Date().toLocaleString()})`, ''];
  if (history.length) {
    lines.push(`PROMPT HISTORY (${history.length})`, '='.repeat(50), '');
    history.forEach((item, i) => {
      lines.push(`[#${i + 1}] ${new Date(item.timestamp).toLocaleString()} (${item.targetModel || 'auto'} · ${item.style || 'default'})`);
      lines.push(item.content || '');
      if (item.negativePrompt) lines.push(`Negative: ${item.negativePrompt}`);
      lines.push('');
    });
  }
  if (favorites.length) {
    lines.push(`FAVORITES (${favorites.length})`, '='.repeat(50), '');
    favorites.forEach((item, i) => {
      lines.push(`[★ #${i + 1}] ${new Date(item.timestamp).toLocaleString()}`);
      lines.push(item.content || '');
      lines.push('');
    });
  }
  return lines.join('\n');
}

export function buildTelemetryCsv(history = []) {
  const header = 'Timestamp,MediaType,Style,Quality,Composition,TargetModel,Prompt,NegativePrompt';
  const esc = v => `"${String(v || '').replace(/"/g, '""')}"`;
  const rows = history.map(item =>
    [
      esc(item.timestamp),
      esc(item.mediaType || 'image'),
      esc(item.style || ''),
      esc(item.quality || ''),
      esc(item.composition || ''),
      esc(item.targetModel || ''),
      esc(item.content || ''),
      esc(item.negativePrompt || ''),
    ].join(','),
  );
  return [header, ...rows].join('\n');
}

export function buildLookbookHtml(projectName, history = [], images = []) {
  const esc = s =>
    String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const cards = images
    .slice(0, 24)
    .map(
      img => `
      <figure style="break-inside:avoid;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;background:#fff;margin:0;">
        <img src="${esc(img.url)}" alt="${esc(img.name || 'Render')}" style="width:100%;height:240px;object-fit:cover;display:block;">
        <figcaption style="padding:12px;font-size:12px;color:#334155;">
          <strong>${esc(img.provider || 'Studio')} · ${esc(img.model || '')}</strong><br/>
          <span style="color:#64748b">${esc((img.prompt || img.name || '').slice(0, 160))}</span>
        </figcaption>
      </figure>`,
    )
    .join('\n');
  const prompts = history
    .slice(0, 20)
    .map(
      p => `<li style="margin-bottom:10px;"><code>${esc(p.targetModel || 'auto')}</code> — ${esc(p.content)}</li>`,
    )
    .join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${esc(projectName || 'Media Studio Lookbook')}</title>
<style>
  body { font-family: Inter, Segoe UI, sans-serif; margin: 40px; color: #0f172a; background: #f8fafc; }
  h1 { margin: 0 0 6px; }
  .meta { color: #64748b; margin-bottom: 24px; font-size: 13px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 16px; margin-bottom: 32px; }
  @media print { body { margin: 16px; background: #fff; } }
</style>
</head>
<body>
  <h1>${esc(projectName || 'Windows Harness Media Studio — Client Lookbook')}</h1>
  <div class="meta">Exported ${esc(new Date().toLocaleString())} · ${images.length} visual assets · ${history.length} prompts</div>
  <div class="grid">${cards}</div>
  <h2>Prompt Specifications</h2>
  <ol>${prompts}</ol>
</body>
</html>`;
}
