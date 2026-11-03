#!/usr/bin/env node
/**
 * bing-brief.mjs — Azure a "photography-grade" Bing Image Creator brief.
 *
 * Bing Image Creator runs on DALL·E 3: free and high-fidelity, but it has no
 * public API, so the working pattern is human-in-the-loop —
 *   1. generate a brief here (this script),
 *   2. copy the prompt into bing.com/images/create,
 *   3. download the best of the 4 variations into generated-images/<slug>.jpg,
 *   4. reference it from any doc/reply — the harness serves generated-images/
 *      statically, so `![title](generated-images/<slug>.jpg)` renders inline.
 *
 * Usage:
 *   node scripts/bing-brief.mjs --subject "a matte black vase with a tulip" \
 *     [--style photo|wildlife|product|editorial|cinematic|portrait|landscape|logo|concept|wallpaper] \
 *     [--ratio 1:1|3:2|2:3] \
 *     [--json] [--list-styles]
 *
 * NOTE on aspect ratio: Bing Image Creator's UI only exposes 1:1, 3:2 and
 * 2:3 (it does NOT offer 4:3 or 16:9). If you request one of those, they are
 * mapped to the nearest supported option and a note is emitted. Keep prompts
 * honest so the generated image's real ratio matches the brief.
 *
 * Output (text mode) is a copy-paste-ready brief. With --json it emits a
 * single machine-readable object with { prompt, style, ratio, filename, note }.
 */
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

// ── Style catalog ────────────────────────────────────────────────────────────
// Each style contributes photographic/art direction jargon that measurably
// improves DALL·E 3 adherence. Grouped: subject framing, lighting, lens,
// mood/grade, composition, and a render-quality booster.
const STYLES = {
  photo: {
    label: "Photorealistic",
    art: "hyperrealistic, natural color grading",
    lighting: "soft diffused daylight, gentle falloff",
    lens: "85mm lens, f/2.8, shallow depth of field",
    mood: "quiet, refined, editorial calm",
    comp: "centered subject, clean negative space",
  },
  wildlife: {
    label: "Wildlife Photography",
    art: "hyperrealistic wildlife photography, natural color grading, fine fur/feather detail",
    lighting: "soft diffused daylight filtering through canopy, gentle rim light",
    lens: "200mm telephoto lens, f/4, shallow depth of field, subject eye sharp",
    mood: "intimate, wild, undisturbed",
    comp: "subject in natural habitat, leaf/foliage framing, centered eye contact",
  },
  product: {
    label: "Product / Still Life",
    art: "professional commercial product photography, hyper-detailed texture reproduction",
    lighting: "single softbox key light with a subtle rim light, controlled specular highlights",
    lens: "100mm macro lens, f/8, deep focus on the product",
    mood: "premium, crisp, high-end catalog aesthetic",
    comp: "centered on a seamless reflective surface, generous copy space",
  },
  editorial: {
    label: "Editorial / Lifestyle",
    art: "magazine editorial photography, natural imperfect beauty, fine film grain",
    lighting: "large window light from camera-left, soft shadows",
    lens: "85mm lens, f/1.8, creamy bokeh background",
    mood: "warm muted tones, timeless documentary feel",
    comp: "candid composition with breathing room",
  },
  cinematic: {
    label: "Cinematic",
    art: "cinematic film still, anamorphic lens flare, teal-and-orange color grade",
    lighting: "dramatic motivated lighting, high contrast",
    lens: "24mm anamorphic wide lens, deep depth of field",
    mood: "epic, atmospheric, story-driven",
    comp: "rule-of-thirds, foreground framing for depth",
  },
  portrait: {
    label: "Portrait",
    art: "professional studio portrait, skin texture detail, retouched but realistic",
    lighting: "beauty dish key light with a subtle hair light",
    lens: "85mm lens, f/1.4, creamy background separation",
    mood: "confident, soft, flattering",
    comp: "head-and-shoulders framing, subject sharp on eyes",
  },
  landscape: {
    label: "Landscape",
    art: "large-format landscape photography, high dynamic range, tack-sharp detail",
    lighting: "golden hour warm directional light with long shadows",
    lens: "16mm wide lens, f/11, max depth of field",
    mood: "grand, serene, awe-inspiring",
    comp: "strong foreground interest leading into a layered mid and background",
  },
  logo: {
    label: "Minimal Logo",
    art: "minimal vector-style logo, flat color, crisp edges, scalable mark",
    lighting: "flat even lighting, no harsh shadows",
    lens: "flat orthographic rendering, centered composition",
    mood: "modern, strong, memorable",
    comp: "centered emblem with generous negative space, solid background",
  },
  concept: {
    label: "Concept Art",
    art: "cinematic concept art, painterly detail, strong silhouette",
    lighting: "moody atmospheric lighting with a clear focal glow",
    lens: "expressive perspective, dramatic camera angle",
    mood: "fantastical, cinematic, immersive",
    comp: "rule-of-thirds, environmental storytelling",
  },
  wallpaper: {
    label: "Wallpaper",
    art: "ultra-detailed, high-resolution, suitable for a desktop wallpaper",
    lighting: "soft balanced light, no harsh hotspots at edges",
    lens: "35mm lens, f/5.6, deep focus",
    mood: "calm, immersive, unobtrusive",
    comp: "calm center-weighted composition, dark corners for icons",
  },
};

// Bing Image Creator's UI only exposes these ratios.
const SUPPORTED_RATIOS = ["1:1", "3:2", "2:3"];

// Map commonly-requested ratios to the nearest supported Bing option.
const RATIO_ALIASES = {
  "1:1": "1:1",
  "3:2": "3:2",
  "2:3": "2:3",
  "4:3": "3:2",  // no 4:3 in Bing UI → nearest horizontal
  "16:9": "3:2", // no 16:9 in Bing UI → nearest horizontal
  "9:16": "2:3", // vertical ≈ 2:3
  "4:5": "2:3",  // Midjourney-style vertical portrait ≈ 2:3
  "5:4": "3:2",  // Midjourney-style horizontal ≈ 3:2
};

// Resolve a requested ratio to what Bing can actually produce.
function resolveRatio(requested) {
  const key = String(requested || "3:2").toLowerCase().trim();
  return SUPPORTED_RATIOS.includes(key) ? { ratio: key, note: null }
    : RATIO_ALIASES[key]
      ? { ratio: RATIO_ALIASES[key], note: `Bing has no ${key} option; mapped to ${RATIO_ALIASES[key]}` }
      : { ratio: "3:2", note: `unknown ratio "${requested}"; defaulted to 3:2` };
}

const QUALITY_BOOST =
  "ultra-detailed, 8k, sharp focus, professional color grading, natural proportions, no text, no watermark, no extra objects, no warped anatomy";

// ── Helpers ──────────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") out.json = true;
    else if (a === "--list-styles") out.listStyles = true;
    else if (a.startsWith("--")) {
      const key = a.slice(2);
      const val = argv[i + 1];
      out[key] = val !== undefined && !String(val).startsWith("--") ? val : true;
      if (val !== undefined && !String(val).startsWith("--")) i++;
    }
  }
  return out;
}

function slugify(s) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "subject";
}

export function buildBrief(subject, opts = {}) {
  const requestedStyle = (opts.style || "photo").toLowerCase();
  const styleKey = STYLES[requestedStyle] ? requestedStyle : "photo";
  const style = STYLES[styleKey];

  const { ratio: ratioLabel, note: ratioNote } = resolveRatio(opts.ratio || "3:2");

  // Per-component overrides let callers apply best-practice lexicons
  // (lighting, lens, composition, mood, art direction) on top of a style.
  const art = opts.art || style.art;
  const lighting = opts.lighting || style.lighting;
  const lens = opts.lens || style.lens;
  const mood = opts.mood || style.mood;
  const comp = opts.comp || style.comp;

  const prompt = [
    subject.trim(),
    art,
    lighting,
    lens,
    mood,
    comp,
    `aspect ratio ${ratioLabel}`,
    QUALITY_BOOST,
  ].filter(Boolean).join(", ");

  const filename = `${slugify(subject)}-${styleKey}.jpg`;

  return {
    subject: subject.trim(),
    style: styleKey,
    styleLabel: style.label,
    ratio: ratioLabel,
    prompt,
    filename,
    savePath: `generated-images/${filename}`,
    ratioNote: ratioNote || undefined,
    note: "Bing Image Creator (DALL·E 3) — free. Generate in-browser, then run: node scripts/bing-download.mjs <result-url> --slug <name>",
  };
}

/**
 * buildEditPrompt — image-to-image "reference-edit" template (Media.io-style).
 *
 * Locks identity and lets only scene/outfit/lighting/mood vary, which keeps
 * edits natural instead of drifting. Built for Gemini/ChatGPT/Media.io-style
 * image-to-image tools (an uploaded reference photo is expected).
 */
export function buildEditPrompt(opts = {}) {
  const scene = (opts.scene || "").trim();
  const outfit = (opts.outfit || "").trim();
  if (!scene && !outfit) {
    throw new Error("buildEditPrompt requires --scene and/or --outfit");
  }
  const { ratio } = resolveRatio(opts.ratio || "3:4");

  const identityLock =
    "Based on the uploaded reference image, carefully preserve the person's facial features, face shape, and identity details";
  const edit = `then edit the uploaded photo into ${scene}${outfit ? `, wearing ${outfit}` : ""}`;
  const keep =
    "Keep the same person, pose, hairstyle, skin tone, body proportions, and outfit logic while refining the background, lighting, and mood";
  const quality =
    "Use natural shadows, professional editorial detail, full subject visibility, and photorealistic texture";
  const extras = [opts.lighting, opts.mood].filter(Boolean).join(", ");

  const prompt = [identityLock, edit, keep, quality, extras, `--ar ${ratio}`]
    .filter(Boolean)
    .join(". ");

  return { prompt, ratio, mode: "image-to-image" };
}

function printText(brief) {
  const line = "─".repeat(58);
  console.log(line);
  console.log(`🎨  BING PHOTO BRIEF   (${brief.styleLabel} · ${brief.ratio})`);
  if (brief.ratioNote) console.log(`⚠  ${brief.ratioNote}`);
  console.log(line);
  console.log(`\n1️⃣  PROMPT — copy this into bing.com/images/create:\n`);
  console.log(`   ${brief.prompt}`);
  console.log(`\n2️⃣  SAVE the best of the 4 variations as:\n`);
  console.log(`   ${brief.savePath}`);
  console.log(`\n3️⃣  Reference it anywhere — it renders inline:\n`);
  console.log(`   ![${brief.subject}](generated-images/${brief.filename})`);
  console.log(`\n${line}`);
  console.log(`💬  ${brief.note}`);
  console.log(line + "\n");
}

function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.listStyles) {
    console.log("Available styles:");
    for (const [k, v] of Object.entries(STYLES)) {
      console.log(`  ${k.padEnd(11)} — ${v.label}`);
    }
    return;
  }

  const subject = args.subject || "";
  if (!subject.trim()) {
    console.error("error: --subject is required (e.g. --subject \"a matte black vase with a tulip\")");
    console.error('Tip: run `node scripts/bing-brief.mjs --list-styles` for style choices.');
    process.exit(2);
  }

  const brief = buildBrief(subject, args);

  if (args.json) {
    console.log(JSON.stringify(brief, null, 2));
    return;
  }

  printText(brief);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (e) {
    console.error("error: " + e.message);
    process.exitCode = 1;
  }
}
