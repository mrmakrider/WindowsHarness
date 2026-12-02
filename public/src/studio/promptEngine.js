/**
 * promptEngine.js — Intelligent 3D Scene-to-Prompt Compiler, Template-Aware
 * Remix Engine & Single-Focus Prompt Analyzer.
 *
 * Preserves the full variety of curated prompts from imageprompts.co while
 * populating editable fields, template variables, default selections, custom
 * user text, and live 3D Stage camera/personality/lighting telemetry.
 */
import {
  ART_STYLES,
  COMPOSITION_STYLES,
  LIGHTING_PRESETS,
  MOOD_OPTIONS,
  QUALITY_PRESETS,
} from './studioData.js';

const STYLE_MAP_FROM_SITE = {
  realistic: 'realistic',
  filmic: 'filmic',
  editorial: 'editorial',
  illustration: 'illustration',
  '3d': '3d',
  anime: 'anime',
  graphic: 'graphic',
  retro: 'retro',
};

const MODEL_TO_DIALECT = {
  midjourney: 'midjourney',
  'stable diffusion': 'stable',
  'gemini omni': 'gemini',
  seedance: 'video',
  kling: 'video',
  veo: 'video',
  minimax: 'video',
  'gpt image': 'auto',
  'nano banana': 'auto',
  'grok imagine': 'auto',
};

const SECTION_HEADER_RE = /^(STYLE|CAMERA|ATMOSPHERE|LIGHTING|SUBJECT|COMPOSITION|LAYOUT|FORMAT|SCENE|NOTE|OUTPUT|VISUAL STYLE|AUDIO|DIALOGUE|TIMELINE|\d+[–-]\d+\s*seconds?)/i;

export function extractPromptVariables(rawPrompt) {
  const text = String(rawPrompt || '');
  const vars = [];
  const seen = new Set();

  // 1. {{variable}} placeholders (including multilingual instructions)
  for (const m of text.matchAll(/\{\{([^}]{1,80})\}\}/g)) {
    const inner = m[1].trim();
    if (!inner) continue;
    const key = `curly:${inner}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const label = inner.replace(/^未入力なら[、,]?\s*/, '').replace(/_/g, ' ').slice(0, 36);
    vars.push({
      token: m[0],
      key: inner,
      label: label || 'Variable',
      defaultValue: inner,
      value: '',
      kind: 'curly',
    });
  }

  // 2. [placeholder] tokens (skipping section headers like [STYLE + CAMERA])
  for (const m of text.matchAll(/\[([A-Za-z][A-Za-z0-9 _/-]{1,36})\]/g)) {
    const inner = m[1].trim();
    if (!inner || SECTION_HEADER_RE.test(inner) || inner.includes('+')) continue;
    const key = `bracket:${inner.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    vars.push({
      token: m[0],
      key: inner,
      label: inner.replace(/_/g, ' '),
      defaultValue: inner,
      value: '',
      kind: 'bracket',
    });
  }

  return vars.slice(0, 12);
}

function tryExtractFromJsonPrompt(text) {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const obj = JSON.parse(trimmed);
    const flat = obj.prompt || obj.scene || obj.subject || obj;
    const subject =
      (typeof obj.subject === 'string' && obj.subject) ||
      (typeof flat.subject === 'string' && flat.subject) ||
      (typeof obj.main_subject === 'string' && obj.main_subject) ||
      (typeof obj.character === 'string' && obj.character) ||
      (typeof obj.instruction === 'string' && obj.instruction.slice(0, 140)) ||
      '';
    const environment =
      (typeof obj.environment === 'string' && obj.environment) ||
      (typeof obj.background === 'string' && obj.background) ||
      (typeof obj.setting === 'string' && obj.setting) ||
      (typeof flat.setting === 'string' && flat.setting) ||
      '';
    const details =
      (typeof obj.details === 'string' && obj.details) ||
      (typeof obj.pose === 'string' && obj.pose) ||
      (typeof obj.clothing === 'string' && obj.clothing) ||
      '';
    if (subject || environment || details) {
      return { subject, details, environment };
    }
  } catch {
    /* non-JSON or malformed JSON */
  }
  return null;
}

function buildStageDirectionCue(telemetry, studioState) {
  const parts = [];
  if (telemetry) {
    if (telemetry.shotDistance) parts.push(telemetry.shotDistance);
    if (telemetry.elevationLabel) parts.push(telemetry.elevationLabel);
    if (telemetry.subjectFacingLabel) parts.push(`subject ${telemetry.subjectFacingLabel}`);
    if (telemetry.subjectPlacementLabel && telemetry.subjectPlacementLabel !== 'centered in frame') {
      parts.push(telemetry.subjectPlacementLabel);
    }
    if (telemetry.lensLabel) parts.push(telemetry.lensLabel);
  } else if (studioState?.focalLength) {
    parts.push(`${studioState.focalLength}mm lens`);
  }

  const lightDef = LIGHTING_PRESETS[studioState?.lightingPreset];
  if (lightDef) parts.push(`${lightDef.label.toLowerCase()} lighting`);
  if (telemetry?.lightingDirectionLabel) parts.push(telemetry.lightingDirectionLabel);

  const keyInt = Number(studioState?.lights?.key?.intensity ?? 1.4);
  const fillInt = Math.max(0.05, Number(studioState?.lights?.fill?.intensity ?? 0.45));
  const backInt = Number(studioState?.lights?.back?.intensity ?? 0.75);
  if (keyInt / fillInt >= 4.5) parts.push('high-contrast chiaroscuro shadows');
  if (backInt >= 1.15) parts.push('strong rim-light separation');

  const mat = studioState?.material || {};
  const metal = Number(mat.metalness ?? 0.75);
  const rough = Number(mat.roughness ?? 0.18);
  if (mat.emissive) parts.push('luminous emissive accents');
  else if (metal >= 0.85 && rough <= 0.18 && studioState?.materialTouched) {
    parts.push('polished metallic reflections');
  } else if (rough >= 0.78 && studioState?.materialTouched) {
    parts.push('soft matte finish');
  }

  return parts.filter(Boolean).join(', ');
}

function replaceCaseInsensitiveOnce(haystack, needle, replacement) {
  if (!needle || !replacement || needle === replacement) return { text: haystack, replaced: false };
  const idx = haystack.toLowerCase().indexOf(needle.toLowerCase());
  if (idx < 0) return { text: haystack, replaced: false };
  return {
    text: haystack.slice(0, idx) + replacement + haystack.slice(idx + needle.length),
    replaced: true,
  };
}

export function compilePrompt(studioState, telemetry = null) {
  const {
    mediaType = 'image',
    subject = '',
    details = '',
    mood = 'confident',
    environment = '',
    additionalElements = '',
    customText = '',
    style = 'photorealistic',
    quality = 'professional',
    composition = 'rule-of-thirds',
    targetModel = 'auto',
    aspectRatio = '1:1',
    includeNegative = true,
    enhanceWithAI = false,
    material = {},
    lightingPreset = 'three-point',
    lights = {},
    focalLength = 50,
    baseTemplate = null,
    preserveTemplate = true,
    variables = [],
  } = studioState || {};

  const stageCue = buildStageDirectionCue(telemetry, {
    lightingPreset,
    lights,
    material,
    focalLength,
    materialTouched: Boolean(studioState?.materialTouched),
  });

  // ── Template-Aware Remix Mode (preserves full variety of imageprompts.co prompts) ──
  if (baseTemplate && baseTemplate.rawPrompt && preserveTemplate !== false) {
    let compiled = String(baseTemplate.rawPrompt);

    // 1. Apply variable substitutions ({{...}} / [...])
    if (Array.isArray(variables)) {
      for (const v of variables) {
        const val = String(v?.value || '').trim();
        if (val && v.token) {
          compiled = compiled.split(v.token).join(val);
        }
      }
    }

    // 2. Apply direct field modifications cleanly
    const edits = [];
    const subj = String(subject || '').trim();
    const origSubj = String(baseTemplate.extractedSubject || '').trim();
    if (subj && subj !== origSubj) {
      const r = replaceCaseInsensitiveOnce(compiled, origSubj, subj);
      if (r.replaced) compiled = r.text;
      else edits.push(`Subject focus: ${subj}`);
    }

    const det = String(details || '').trim();
    const origDet = String(baseTemplate.extractedDetails || '').trim();
    if (det && det !== origDet) {
      const r = replaceCaseInsensitiveOnce(compiled, origDet, det);
      if (r.replaced) compiled = r.text;
      else edits.push(`Details: ${det}`);
    }

    const env = String(environment || '').trim();
    const origEnv = String(baseTemplate.extractedEnvironment || '').trim();
    if (env && env !== origEnv) {
      const r = replaceCaseInsensitiveOnce(compiled, origEnv, env);
      if (r.replaced) compiled = r.text;
      else edits.push(`Environment: ${env}`);
    }

    const extra = String(additionalElements || '').trim();
    const origExtra = String(baseTemplate.extractedExtra || '').trim();
    if (extra && extra !== origExtra) {
      edits.push(extra);
    }

    // Reflect changed style / mood / composition if user switched them from template defaults
    if (style && baseTemplate.initialStyle && style !== baseTemplate.initialStyle && ART_STYLES[style]) {
      edits.push(`Style shift: ${ART_STYLES[style].tokens}`);
    }
    if (mood && baseTemplate.initialMood && mood !== baseTemplate.initialMood) {
      const moodObj = MOOD_OPTIONS.find(m => m.id === mood);
      if (moodObj) edits.push(`${moodObj.label.toLowerCase()} mood`);
    }
    if (composition && baseTemplate.initialComposition && composition !== baseTemplate.initialComposition) {
      const compDef = COMPOSITION_STYLES[composition];
      if (compDef) edits.push(compDef.tokens);
    }

    const own = String(customText || '').trim();
    if (own) edits.push(own);

    if (edits.length) {
      compiled += `\n\n[Custom Direction: ${edits.join(' | ')}]`;
    }

    // 3. Always weave live 3D Stage camera, personality facing/placement & lighting telemetry
    if (stageCue) {
      compiled += `\n[3D Stage Direction: ${stageCue}]`;
    }

    if (enhanceWithAI) {
      compiled += ', physically based global illumination, nuanced color harmony, razor-sharp focal plane';
    }

    if (targetModel === 'midjourney' && !/--ar\s+\d+:\d+/.test(compiled)) {
      compiled += ` --ar ${aspectRatio || '1:1'} --v 6`;
    }

    const styleDef = ART_STYLES[style];
    let negativePrompt = '';
    if (includeNegative) {
      const styleNeg = styleDef?.negatives || 'blurry, distorted, deformed';
      const baseNeg =
        mediaType === 'video'
          ? 'flickering, jitter, frame tearing, morphing artifacts, watermark, text'
          : 'low quality, jpeg artifacts, noise, grainy, watermark, signature, cropped, out of frame, extra limbs';
      negativePrompt = `${styleNeg}, ${baseNeg}`;
    }

    const telemetrySummary = telemetry
      ? `${telemetry.lensLabel} · ${telemetry.subjectFacingLabel || telemetry.elevationLabel} · ${telemetry.lightingRatio}`
      : `${focalLength || 50}mm lens`;

    return { prompt: compiled, negativePrompt, telemetrySummary };
  }

  // ── Standard Studio Compiler (From Scratch / Clean Rewrite) ──
  const parts = [];

  // 1. Core Subject
  const subj = String(subject || '').trim();
  const det = String(details || '').trim();
  if (subj) {
    parts.push(det ? `${subj}, ${det}` : subj);
  } else {
    parts.push('A sculpted studio centerpiece subject');
  }

  // 2. Environment, Additional Elements & User's Own Text
  const env = String(environment || '').trim();
  if (env) parts.push(`set in ${env}`);
  const extra = String(additionalElements || '').trim();
  if (extra) parts.push(extra);
  const own = String(customText || '').trim();
  if (own) parts.push(own);

  // 3. Art Style & Mood
  const styleDef = ART_STYLES[style];
  if (styleDef) parts.push(styleDef.tokens);
  const moodObj = MOOD_OPTIONS.find(m => m.id === mood);
  if (moodObj) parts.push(`${moodObj.label.toLowerCase()} atmosphere`);

  // 4. Composition & 3D Camera / Personality Telemetry
  const compDef = COMPOSITION_STYLES[composition];
  if (compDef) parts.push(compDef.tokens);

  if (telemetry) {
    const camCues = [
      telemetry.shotDistance,
      telemetry.elevationLabel,
      telemetry.azimuthLabel,
      telemetry.subjectFacingLabel,
      telemetry.subjectPlacementLabel && telemetry.subjectPlacementLabel !== 'centered in frame'
        ? telemetry.subjectPlacementLabel
        : null,
      telemetry.lensLabel,
    ]
      .filter(Boolean)
      .join(', ');
    if (camCues) parts.push(camCues);
  } else {
    parts.push(`${focalLength || 50}mm lens`);
  }

  // 5. Material & Surface Physics
  const metal = Number(material.metalness ?? 0.5);
  const rough = Number(material.roughness ?? 0.3);
  if (metal >= 0.75 && rough <= 0.25) parts.push('highly reflective polished metallic surfaces');
  else if (metal >= 0.5) parts.push('brushed metallic finish with anisotropic highlights');
  else if (rough >= 0.7) parts.push('soft matte textured surface');
  else if (rough <= 0.2) parts.push('sleek glossy reflective surface');
  if (material.emissive) parts.push('subtle luminous emissive glow');

  // 6. Lighting Setup & Telemetry
  const lightDef = LIGHTING_PRESETS[lightingPreset];
  if (lightDef) {
    parts.push(`${lightDef.label.toLowerCase()} lighting`);
  }
  if (telemetry?.lightingDirectionLabel) parts.push(telemetry.lightingDirectionLabel);
  const keyInt = Number(lights.key?.intensity ?? 1.2);
  const fillInt = Number(lights.fill?.intensity ?? 0.4);
  const backInt = Number(lights.back?.intensity ?? 0.6);
  if (keyInt > 1.6 && fillInt < 0.25) {
    parts.push('high-contrast dramatic shadows');
  } else if (backInt >= 1.0) {
    parts.push('strong rim-light edge separation');
  }

  // 7. Quality & Media Dialect
  const qualDef = QUALITY_PRESETS[quality];
  if (qualDef) parts.push(qualDef.tokens);

  if (mediaType === 'video' || targetModel === 'video') {
    parts.push('smooth cinematic camera dolly motion, fluid natural physics, 24fps temporal coherence');
  }

  if (enhanceWithAI) {
    parts.push('physically based global illumination, nuanced color harmony, razor-sharp focal plane');
  }

  let compiled = parts.filter(Boolean).join(', ');

  // Dialect-specific tail formatting
  if (targetModel === 'midjourney') {
    compiled += ` --ar ${aspectRatio || '1:1'} --v 6 --style raw`;
  } else if (targetModel === 'stable') {
    compiled = `(masterpiece:1.2), (best quality:1.15), ${compiled}`;
  } else if (targetModel === 'dalle') {
    compiled = `${compiled}. Rendered with cohesive photographic realism and balanced tonal depth.`;
  }

  // Negative Prompt
  let negativePrompt = '';
  if (includeNegative) {
    const styleNeg = styleDef?.negatives || 'blurry, distorted, deformed';
    const baseNeg =
      mediaType === 'video'
        ? 'flickering, jitter, frame tearing, morphing artifacts, watermark, text'
        : 'low quality, jpeg artifacts, noise, grainy, watermark, signature, cropped, out of frame, extra limbs';
    negativePrompt = `${styleNeg}, ${baseNeg}`;
  }

  const telemetrySummary = telemetry
    ? `${telemetry.lensLabel} · ${telemetry.elevationLabel} · ${telemetry.subjectFacingLabel || telemetry.azimuthLabel} · ${telemetry.lightingRatio}`
    : `${focalLength || 50}mm lens`;

  return {
    prompt: compiled,
    negativePrompt,
    telemetrySummary,
  };
}

export function decomposePromptToFields(input) {
  const isObj = input && typeof input === 'object' && typeof input.prompt === 'string';
  const text = String(isObj ? input.prompt : input || '').trim();
  const low = text.toLowerCase();
  // Skip pure "format header" tokens (e.g. [STYLE + CAMERA + ATMOSPHERE], [LIGHTING],
  // [SCENE], [TIMELINE 0-14s]) ? these are section markers, not real subjects.
  const isFormatHeader = s =>
    s.startsWith('[') &&
    s.endsWith(']') &&
    /(STYLE|CAMERA|ATMOSPHERE|LIGHTING|SUBJECT|COMPOSITION|LAYOUT|FORMAT|SCENE|NOTE|OUTPUT|TIMELINE|VISUAL|AUDIO|DIALOGUE|[0-9]+[?-][0-9]+\s*seconds?)/i.test(s);
  const clauses = text
    .split(/[,.;\n]+/)
    .map(s => s.trim())
    .filter(s => s.length > 1 && !/^[\[\]{}]+$/.test(s))
    .filter(s => !isFormatHeader(s));

  const siteStyleKey = isObj && input.style ? STYLE_MAP_FROM_SITE[String(input.style).toLowerCase()] : null;
  const style =
    siteStyleKey ||
    (/cyberpunk|neon|synthwave|futuristic/.test(low)
      ? 'cyberpunk'
      : /anime|manga/.test(low)
        ? 'anime'
        : /isometric|3d render|octane|blender/.test(low)
          ? '3d'
          : /fantasy|magic|arcane/.test(low)
            ? 'fantasy'
            : /retro|1980s|1970s|vintage|kodak|analog/.test(low)
              ? 'retro'
              : /editorial|fashion|magazine|vogue/.test(low)
                ? 'editorial'
                : /illustration|watercolor|sketch|comic/.test(low)
                  ? 'illustration'
                  : /graphic|poster|typography|logo/.test(low)
                    ? 'graphic'
                    : /minimal|clean/.test(low)
                      ? 'minimalist'
                      : /chiaroscuro|noir|dramatic/.test(low)
                        ? 'dramatic'
                        : /cinematic|film/.test(low)
                          ? 'filmic'
                          : /painting|painterly|artistic/.test(low)
                            ? 'artistic'
                            : 'photorealistic');

  const mood = /myster|fog|mist|shadow/.test(low)
    ? 'mysterious'
    : /cyber|futur|neon/.test(low)
      ? 'futuristic'
      : /peace|serene|calm|cozy/.test(low)
        ? 'peaceful'
        : /joy|happy|bright|vibrant/.test(low)
          ? 'joyful'
          : /eleg|luxur|sleek|premium/.test(low)
            ? 'elegant'
            : /melanchol|rain|lonely/.test(low)
              ? 'melancholic'
              : /dramat|epic|intense/.test(low)
                ? 'dramatic'
                : 'confident';

  const lightingPreset = /cyber|neon/.test(low)
    ? 'cyberpunk'
    : /golden hour|sunset|sunrise|warm ambient/.test(low)
      ? 'golden-hour'
      : /rim light|backlit|silhouette/.test(low)
        ? 'rim'
        : /chiaroscuro|dramatic|noir/.test(low)
          ? 'dramatic'
          : /outdoor|sunlight|daylight|forest|mountain|beach|palm/.test(low)
            ? 'natural'
            : /softbox|product/.test(low)
              ? 'softbox'
              : /studio/.test(low)
                ? 'studio'
                : 'three-point';

  const focalMatch = low.match(/(\d{2,3})\s*mm/);
  let focalLength = focalMatch ? Math.max(12, Math.min(200, Number(focalMatch[1]))) : 50;
  let camPos = [7.5, 4.2, 7.5];
  let camTarget = [0, 0.4, 0];
  if (/low[- ]angle|hero shot|looking up/.test(low)) {
    camPos = [3.5, -0.6, 6.8];
    camTarget = [0, 1.0, 0];
    if (!focalMatch) focalLength = 35;
  } else if (/overhead|top[- ]down|flat[- ]lay|45°/.test(low)) {
    camPos = [0.1, 10.5, 1.2];
    camTarget = [0, 0, 0];
  } else if (/macro|close[- ]up|portrait|headshot/.test(low)) {
    camPos = [2.8, 1.6, 3.8];
    if (!focalMatch) focalLength = 85;
  } else if (/wide|landscape|establishing|full[- ]body/.test(low)) {
    camPos = [10.5, 5.5, 10.5];
    if (!focalMatch) focalLength = 24;
  }

  const metalness = /chrome|gold|silver|steel|titanium|metallic/.test(low)
    ? 0.9
    : /matte|clay|ceramic|stone/.test(low)
      ? 0.08
      : 0.45;
  const roughness = /polished|chrome|mirror|glossy|wet|glass/.test(low)
    ? 0.1
    : /matte|stone|clay|concrete/.test(low)
      ? 0.82
      : 0.35;
  const emissive = /glow|neon|emissive|luminous|hologram/.test(low);
  const color = /gold|amber/.test(low)
    ? '#f59e0b'
    : /cyan|teal/.test(low)
      ? '#22d3ee'
      : /obsidian|black|dark/.test(low)
        ? '#334155'
        : '#e2e8f0';

  // Single main personality / focus object ONLY — never clutter with background props
  const category = (isObj && (input.category || input.categories?.[0])) || '';
  const isPersonalityCategory = /Portraits|Fashion|Characters|Cinematic/i.test(category);
  const isPersonalityText =
    /\b(person|woman|man|girl|boy|portrait|model|character|athlete|hero|warrior|fashion|face|headshot|lady|gentleman|couple|samurai|cosplay|singer|actor|actress|queen|king|knight|player|traveler|traveller|explorer|human|figure|protagonist|dancer|chef|artist)\b/i.test(
      low,
    );
  const isProductText =
    /\b(bottle|cup|mug|wristwatch|watch|perfume|flacon|flask|jar|lipstick|sneaker|shoe|product|canister|goblet)\b/i.test(
      low,
    ) || /Product Ads/i.test(category);

  let focusType = 'personality';
  let focusName = 'Main Personality';
  let focusPos = [0, 0.4, 0];
  let focusScale = [1.0, 1.0, 1.0];

  if (!isPersonalityText && (!isPersonalityCategory || isProductText)) {
    if (isProductText) {
      focusType = 'cylinder';
      focusName = 'Focus Product';
      focusPos = [0, 0.5, 0];
      focusScale = [0.95, 1.35, 0.95];
    } else if (/\b(ring|halo|portal|donut|wheel|wreath|bracelet)\b/.test(low)) {
      focusType = 'torus';
      focusName = 'Focus Subject';
      focusPos = [0, 0.8, 0];
      focusScale = [1.3, 1.3, 1.3];
    } else if (/\b(crystal|mountain|peak|pyramid|prism)\b/.test(low)) {
      focusType = 'pyramid';
      focusName = 'Focus Subject';
      focusPos = [0, 0.7, 0];
      focusScale = [1.2, 1.6, 1.2];
    } else if (/\b(building|architecture|interior|logo|poster|infographic|box|cube|monolith)\b/.test(low + ' ' + category)) {
      focusType = 'cube';
      focusName = 'Focus Subject';
      focusPos = [0, 0.5, 0];
      focusScale = [1.2, 1.3, 1.0];
    } else if (/\b(sphere|orb|planet|moon|helmet|ball|apple)\b/.test(low)) {
      focusType = 'sphere';
      focusName = 'Focus Subject';
      focusPos = [0, 0.7, 0];
      focusScale = [1.25, 1.25, 1.25];
    }
  }

  const objects = [
    {
      id: 'hero-1',
      type: focusType,
      name: focusName,
      position: focusPos,
      scale: focusScale,
      rotation: [0, 0, 0],
      visible: true,
      isPrimary: true,
    },
  ];

  const jsonExtracted = tryExtractFromJsonPrompt(text);
  const envClause =
    jsonExtracted?.environment ||
    clauses.find(
      c =>
        /\b(in|on|at|inside|under|against|background|studio|city|street|forest|room|ocean|beach|palace)\b/i.test(c) &&
        c !== clauses[0],
    ) ||
    '';
  const subject = jsonExtracted?.subject || clauses[0] || text.slice(0, 120);
  const details = jsonExtracted?.details || clauses[1] || '';
  const additionalElements = clauses.slice(2, 5).join(', ');
  const quality = /8k|masterpiece|ultra|4k/.test(low) ? 'masterpiece' : 'professional';
  const composition = /symmetr/.test(low)
    ? 'symmetrical'
    : /center/.test(low)
      ? 'centered'
      : /golden/.test(low)
        ? 'golden-ratio'
        : 'rule-of-thirds';
  const aspectRatio =
    (isObj && input.aspectRatio) || (low.match(/\b(21:9|16:9|9:16|4:3|3:4|1:1)\b/) || [])[1] || '1:1';
  const mediaType = isObj && input.mediaType === 'video' ? 'video' : 'image';
  const targetModel =
    mediaType === 'video'
      ? 'video'
      : (isObj && input.model && MODEL_TO_DIALECT[String(input.model).toLowerCase()]) || 'auto';
  const variables = extractPromptVariables(text);

  return {
    subject,
    details,
    mood,
    environment: envClause,
    additionalElements,
    style,
    quality,
    composition,
    aspectRatio,
    mediaType,
    targetModel,
    variables,
    negativePrompt: 'blurry, low quality, distorted, watermark, text',
    scene: {
      backgroundType: /outdoor|sky|forest|mountain|beach|street/.test(low)
        ? 'outdoor'
        : /studio/.test(low)
          ? 'studio'
          : 'gradient',
      bgColor: /cyber|neon|dark|night/.test(low) ? '#080b18' : '#111522',
      objects,
    },
    camera: { position: camPos, target: camTarget, focalLength },
    material: { color, metalness, roughness, emissive, emissiveColor: '#818cf8' },
    lighting: {
      preset: lightingPreset,
      ambient: lightingPreset === 'dramatic' ? 0.14 : 0.35,
      key: { intensity: 1.4, position: [5, 7, 5], color: '#fff7ed' },
      fill: { intensity: 0.45, position: [-5, 3, 4], color: '#93c5fd' },
      back: { intensity: 0.75, position: [0, 5, -7], color: '#a855f7' },
    },
    baseTemplate: {
      id: isObj ? input.id : null,
      title: isObj ? input.title : subject.slice(0, 80),
      rawPrompt: text,
      originalCategory: category || 'Custom',
      originalCategories: isObj && Array.isArray(input.categories) ? input.categories : category ? [category] : [],
      originalStyle: (isObj && input.style) || style,
      originalModel: (isObj && input.model) || 'Custom',
      originalMediaType: mediaType,
      initialStyle: style,
      initialMood: mood,
      initialComposition: composition,
      extractedSubject: subject,
      extractedDetails: details,
      extractedEnvironment: envClause,
      extractedExtra: additionalElements,
    },
    source: isObj ? 'library' : 'heuristic',
  };
}

export function analyzePromptLocal(rawPrompt) {
  return decomposePromptToFields(rawPrompt);
}

export async function analyzePromptWithAI(rawPrompt) {
  const prompt = String(rawPrompt || '').trim();
  if (!prompt) throw new Error('Enter a prompt to analyze.');

  try {
    const res = await fetch('/api/studio/analyze-prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.ok && data.analysis) {
        // Ensure single-focus object and template metadata
        const local = decomposePromptToFields(prompt);
        const analysis = data.analysis;
        if (!analysis.baseTemplate) analysis.baseTemplate = local.baseTemplate;
        if (!analysis.variables) analysis.variables = local.variables;
        if (Array.isArray(analysis.scene?.objects) && analysis.scene.objects.length > 1) {
          const primary = analysis.scene.objects.find(o => o.isPrimary) || analysis.scene.objects[0];
          analysis.scene.objects = [{ ...primary, isPrimary: true }];
        }
        return analysis;
      }
    }
  } catch {
    /* fall through to local analyzer */
  }
  return analyzePromptLocal(prompt);
}

export async function refinePromptWithAI(payload) {
  try {
    const res = await fetch('/api/studio/refine-prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      if (data?.ok && data.refinedPrompt) return data;
    }
    if (res.status === 404) {
      const fastRes = await fetch('/api/models/fast-route', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemPrompt:
            'You are an expert AI image/video prompt engineer. Rewrite and enhance the user prompt with concrete lighting, lens, and surface physics details. Return only the improved prompt text.',
          prompt: `${payload.currentPrompt || payload.subject}\nCamera: ${payload.cameraTelemetry || ''}\nLighting: ${payload.lightingTelemetry || ''}`,
          maxTokens: 400,
          temperature: 0.5,
        }),
      });
      if (fastRes.ok) {
        const fastData = await fastRes.json().catch(() => ({}));
        if (fastData?.ok && fastData.text?.trim()) {
          return {
            ok: true,
            refinedPrompt: fastData.text.trim(),
            negativePrompt: 'blurry, low quality, distorted, watermark, text',
            model: fastData.model,
            source: 'llm',
          };
        }
      }
    }
  } catch {
    /* fall through to deterministic telemetry enhancement */
  }

  const base = String(payload.currentPrompt || payload.subject || '')
    .replace(/^\[[A-Z0-9 _-]+\]\s*/i, '')
    .trim();
  const extras = [
    payload.cameraTelemetry,
    payload.lightingTelemetry,
    payload.materialTelemetry,
    'intricate micro-textures, physically accurate global illumination',
  ]
    .filter(Boolean)
    .join(', ');
  return {
    ok: true,
    refinedPrompt: base ? `${base}, ${extras}` : extras,
    negativePrompt: 'blurry, low resolution, jpeg artifacts, deformed anatomy, watermark, signature',
    source: 'heuristic',
  };
}
