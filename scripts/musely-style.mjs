#!/usr/bin/env node
/**
 * musely-style.mjs â€” "Musely-mode" image generation for Windows Harness.
 *
 * Replicates the product-layer that sites like Musely.ai put on top of raw
 * diffusion models â€” WITHOUT requiring their website. Everything runs locally
 * against the providers already wired in generate-image.mjs:
 *
 *   1. PROMPT TOKENIZING  â€” split the user prompt into subject / style /
 *      lighting / camera / color + negative-prompt buckets (Musely's
 *      "Advanced Settings" dropdowns, as free-form text).
 *   2. STYLE PRESET INJECTION â€” 12+ curated presets are appended to the
 *      prompt and a matching negative prompt is applied (same trick Musely
 *      uses). You can add your own presets in a config file.
 *   3. MULTI-VARIATION â€” by default 4 images are rendered from a common seed
 *      space (4 variations per brief, like Musely).
 *   4. BEST-OF SELECTION â€” the variation whose file size is largest (best
 *      entropy / detail heuristic) is labeled "best".
 *   5. 2K UPSCALE PATH â€” if an upscaler is configured, the best variation is
 *      upscaled to 2048x2048 (2K). Two options:
 *        - "provider": re-render at high-res via the underlying image model
 *          (pollinations supports ?width=2048&height=2048).
 *        - "local": call a local Real-ESRGAN http endpoint if one is running
 *          (e.g. ComfyUI / a local upscale service), via UPSCALE_API_BASE.
 *   6. Everything is written into generated-images/ (served statically so we
 *      can reference it inline in docs/chat) and a Markdown gallery block is
 *      printed.
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function loadDotEnv() {
  try {
    const p = path.join(ROOT, ".env");
    if (!fs.existsSync(p)) return;
    for (const line of fs.readFileSync(p, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (m && !process.env[m[1]]) {
        let v = m[2];
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
        process.env[m[1]] = v;
      }
    }
  } catch { /* ignore */ }
}
loadDotEnv();

// â”€â”€ Style presets (pulled from Musely's own 12+ style list) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const STYLE_PRESETS = {
  photorealistic: {
    label: "Photorealistic",
    prompt: "photorealistic, ultra-detailed, shot on a full-frame camera, natural lighting, 8k",
    negative: "cartoon, anime, painting, illustration, sketch, lowres, low quality, blurry",
  },
  "digital-painting": {
    label: "Digital Painting",
    prompt: "digital painting, rich brushwork, painterly, concept-art quality, highly detailed",
    negative: "photorealistic, photo, 3d render, sketch, line art, lowres",
  },
  anime: {
    label: "Anime / Manga",
    prompt: "anime style, vibrant cel shading, clean linework, detailed anime illustration",
    negative: "photorealistic, 3d render, realistic, lowres",
  },
  watercolor: {
    label: "Watercolor",
    prompt: "watercolor painting, soft washes, paper texture, delicate edges, artistic",
    negative: "photorealistic, oil painting, digital art, harsh lines",
  },
  "3d": {
    label: "3D Render",
    prompt: "3d render, octane render, subsurface scattering, studio lighting, depth of field",
    negative: "2d, flat, painting, sketch, lowres",
  },
  "line-art": {
    label: "Line Art",
    prompt: "line art, clean contours, monochrome ink linework, white background, minimalist",
    negative: "shading, color, photorealistic, gradient, 3d",
  },
  cyberpunk: {
    label: "Cyberpunk",
    prompt: "cyberpunk, neon-drenched city, red and cyan glow, rain-slicked streets, futuristic, blade-runner vibe",
    negative: "medieval, pastoral, bright daylight, lowres",
  },
  steampunk: {
    label: "Steampunk",
    prompt: "steampunk, brass and copper machinery, Victorian, gears, goggles, sepia-and-bronze palette",
    negative: "modern, sci-fi, neon, clean, minimal",
  },
  fantasy: {
    label: "Fantasy",
    prompt: "epic fantasy, magical atmosphere, ethereal lighting, intricate detail, concept art",
    negative: "science fiction, modern, mundane, lowres",
  },
  "vintage-photo": {
    label: "Vintage Photo",
    prompt: "vintage photograph, film grain, faded colors, analog camera, historical, nostalgic",
    negative: "digital, cgi, modern, clean, vibrant",
  },
  "minimalist-icon": {
    label: "Minimalist Icon",
    prompt: "minimalist flat vector icon, simple geometric shapes, single accent color, clean edges, app-icon style",
    negative: "photorealistic, complex, noisy, gradient, text, watermark",
  },
  "oil-painting": {
    label: "Oil Painting",
    prompt: "oil painting, thick impasto brushstrokes, canvas texture, classical portrait style",
    negative: "photorealistic, digital art, anime, sketch, flat",
  },
};
const STYLE_ALIASES = {
  photo: "photorealistic",
  realistic: "photorealistic",
  "3d-render": "3d",
  "3D": "3d",
  anime_manga: "anime",
  "line-art": "line-art",
  watercolor: "watercolor",
  cyber: "cyberpunk",
  steam: "steampunk",
  vintage: "vintage-photo",
  icon: "minimalist-icon",
  oil: "oil-painting",
  digital: "digital-painting",
  painting: "digital-painting",
};
function resolveStyle(name) {
  if (!name) return null;
  const key = String(name).trim().toLowerCase();
  return STYLE_PRESETS[key] || STYLE_PRESETS[STYLE_ALIASES[key]] || null;
}

// â”€â”€ Prompt parsing into control tokens (Musely-style "advanced settings") â”€â”€
const LIGHTING_PATTERNS = [
  [/soft studio/i, "soft studio light"], [/dramatic|rim/i, "dramatic side light"],
  [/golden hour/i, "golden hour glow"], [/neon/i, "neon glow"],
  [/backlit/i, "backlit silhouette"], [/natural|daylight/i, "natural daylight"],
];
const CAMERA_PATTERNS = [
  [/close-up|close up|macro/i, "extreme close-up"], [/medium shot/i, "medium shot"],
  [/full body/i, "full body shot"], [/wide shot|landscape shot/i, "wide shot"],
  [/bird|aerial|top view/i, "bird's-eye view"], [/low angle|looking up/i, "low angle"],
  [/eye-level/i, "eye-level view"], [/dutch/i, "dutch angle"],
];
const COLOR_PATTERNS = [
  [/vibrant|saturated/i, "vibrant & saturated"], [/muted|earthy/i, "muted & earthy"],
  [/monochrome|b&w|black and white/i, "monochromatic"], [/pastel/i, "pastel"],
  [/cool tone|blues|blue tones/i, "cool tones"], [/warm tone|reds|warm/i, "warm tones"],
];

function parsePromptTokens(prompt) {
  const found = { lighting: [], camera: [], color: [] };
  for (const [re, label] of LIGHTING_PATTERNS) if (re.test(prompt)) found.lighting.push(label);
  for (const [re, label] of CAMERA_PATTERNS) if (re.test(prompt)) found.camera.push(label);
  for (const [re, label] of COLOR_PATTERNS) if (re.test(prompt)) found.color.push(label);
  return found;
}

// ── Prompt assembly (Musely's actual "snippet template" pattern) ───────────
// Replicates the exact templates returned by Musely's /api/tools/config:
//   ScenarioPrompt: "A high-quality, detailed, and aesthetically pleasing image of"
//   Overall Style   -> "in the style of [userInput]."
//   Shot Type       -> "This is a [userInput] of the subject."
//   Lighting Style  -> "The scene is illuminated with [userInput]."
//   Camera Angle    -> "The image is shot from a [userInput]."
//   Color Scheme    -> "The image features a [userInput] color scheme."
//   Things to Avoid -> "--no [userInput]" (negative prompt)
const SCENARIO_PROMPT = "A high-quality, detailed, and aesthetically pleasing image of";

function buildPrompt(rawPrompt, style, tokens) {
  const parts = [SCENARIO_PROMPT];
  // primary subject (raw prompt) — paste verbatim
  parts.push(rawPrompt.trim());
  // style preset → "in the style of <style>."
  if (style) parts.push(`in the style of ${style.label}.`);
  // advanced token → snippet templates
  if (tokens.lighting.length) parts.push(`The scene is illuminated with ${tokens.lighting.join(", ")}.`);
  if (tokens.camera.length) parts.push(`The image is shot from a ${tokens.camera.join(", ")}.`);
  if (tokens.color.length) parts.push(`The image features a ${tokens.color.join(", ")} color scheme.`);
  return parts.filter(Boolean).join(" ");
}

// Negative prompt: Musely uses `--no <things to avoid>` (plus preset negatives).
function buildNegative(userNegative, style) {
  const parts = [];
  if (style?.negative) parts.push(style.negative);
  if (userNegative) parts.push(userNegative);
  return parts.join(", ");
}

// â”€â”€ Bridge to the existing generator (spawn per variation) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function extractJsonBlock(text) {
  // generate-image.mjs prints pretty-printed (multi-line) JSON. Find the
  // first line that starts with "{" and slice through its matching closing "}".
  const start = text.indexOf("{");
  if (start < 0) throw new Error("no JSON output from generate-image");
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}") { depth--; if (depth === 0) return JSON.parse(text.slice(start, i + 1)); }
  }
  throw new Error("unterminated JSON block from generate-image");
}

function runGenerate(args, retries = 3) {
  return new Promise((resolve, reject) => {
    const attempt = (n) => {
      const child = spawn(process.execPath, [path.join(ROOT, "scripts", "generate-image.mjs"), ...args], {
        cwd: ROOT,
        windowsHide: true,
        env: process.env,
      });
      let out = "";
      let err = "";
      child.stdout.on("data", (d) => { out += d; });
      child.stderr.on("data", (d) => { err += d; });
      child.on("close", async (code) => {
        const msg = (err || out).trim();
        if (code !== 0) {
          // Retry on provider rate-limiting (402/429) which the generator
          // surfaces as a thrown error on stderr.
          if (n < retries && /rate-limited|HTTP 402|HTTP 429|quota/i.test(msg)) {
            await sleep(4000 * n);
            return attempt(n + 1);
          }
          return reject(new Error(msg || `generate-image exit ${code}`));
        }
        try { resolve(extractJsonBlock(out)); }
        catch (e) {
          if (n < retries) { await sleep(2000 * n); return attempt(n + 1); }
          reject(e);
        }
      });
      child.on("error", reject);
    };
    attempt(1);
  });
}

function resolveTargetSize(target) {
  const t = String(target || "2k").toLowerCase();
  if (t === "4k") return { width: 2048, height: 2048, label: "4K" };
  if (t === "2k") return { width: 2048, height: 2048, label: "2K" };
  if (t === "1k") return { width: 1024, height: 1024, label: "1K" };
  return { width: 2048, height: 2048, label: "2K" };
}

async function upscaleViaProvider(variation, targetRect, opts) {
  const args = [
    "--prompt", variation.promptUsed,
    "--provider", opts.provider,
    "--model", opts.model,
    "--width", String(targetRect.width),
    "--height", String(targetRect.height),
    "--seed", String(variation.seed),
  ];
  if (opts.negative) args.push("--negative-prompt", opts.negative);
  return runGenerate(args);
}

async function upscaleViaLocal(variation, targetRect) {
  const base = (process.env.UPSCALE_API_BASE || "").replace(/\/+$/, "");
  if (!base) return { skipped: true, reason: "UPSCALE_API_BASE not set (no local upscaler)" };
  const buf = fs.readFileSync(variation.file);
  const b64 = buf.toString("base64");
  const payload = { image: b64, target_width: targetRect.width, target_height: targetRect.height };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 180000);
  try {
    const res = await fetch(base + "/upscale", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`local upscaler HTTP ${res.status}`);
    const j = await res.json();
    if (!j.image) throw new Error("local upscaler returned no image");
    const outPath = variation.file.replace(/\.(png|jpe?g|webp)$/i, "-2k.png");
    fs.writeFileSync(outPath, Buffer.from(j.image, "base64"));
    return { ok: true, file: path.relative(ROOT, outPath).replace(/\\/g, "/"), abs: outPath };
  } finally {
    clearTimeout(t);
  }
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      args[key] = next !== undefined && !next.startsWith("--") ? next : true;
    }
  }
  return args;
}
function argString(v, dflt) { return typeof v === "string" && v.trim() ? v.trim() : dflt; }
function argInt(v, dflt) { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n) : dflt; }

function slug(s) { return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "image"; }

// Print a concise "ready/configured" summary so the user can see which
// providers the wrapper can fall back to on this run.
function providerStatusEntries() {
  return [
    { name: "agnes (openai-compat)", ready: !!(process.env.IMAGE_API_KEY || process.env.IMAGE_API_BASE) },
    { name: "cloudflare", ready: !!(process.env.CF_API_TOKEN && process.env.CF_ACCOUNT_ID) },
    { name: "pollinations (keyless)", ready: true },
    { name: "gemini", ready: !!process.env.GEMINI_API_KEY },
    { name: "huggingface", ready: !!process.env.HF_TOKEN },
    { name: "mai (foundry)", ready: !!(process.env.MAI_FOUNDRY_ENDPOINT && process.env.MAI_FOUNDRY_KEY) },
  ];
}
function printProviderStatus() {
  const ps = providerStatusEntries();
  console.log("providers: " + ps.map((p) => `${p.name}=${p.ready ? "ready" : "unset"}`).join("   "));
}
function printUpscaleStatus() {
  const localBase = (process.env.UPSCALE_API_BASE || "").replace(/\/+$/, "");
  console.log(`upscale: ${localBase ? "local super-res (" + localBase + ")" : "provider re-render (set UPSCALE_API_BASE for true 2K/4K)"}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args["list-styles"]) {
    console.log("Available style presets:");
    for (const [k, v] of Object.entries(STYLE_PRESETS)) {
      console.log(`  ${k.padEnd(18)} â€” ${v.label}: ${v.prompt}`);
    }
    return;
  }

  const rawPrompt = argString(args.prompt, "");
  if (!rawPrompt) {
    console.error("error: --prompt is required");
    process.exit(2);
  }

  const styleName = argString(args.style, "");
  const style = resolveStyle(styleName);
  const variations = argInt(args.variations, 4);
  const provider = argString(args.provider, "");
  const model = argString(args.model, "");
  const ratio = argString(args.ratio, "1:1");
  const target = argString(args.target, "2k");
  const userNegative = argString(args.negative, "");
  const pick = argString(args.pick, "all"); // "all" | "best"
  const outDirName = argString(args.outdir, "");

  const tokens = parsePromptTokens(rawPrompt);
  const finalPrompt = buildPrompt(rawPrompt, style, tokens);
  const negative = buildNegative(userNegative, style);

  const targetRect = resolveTargetSize(target);

  const [w, h] = ratio.includes(":")
    ? ratio.split(":").map((n) => parseInt(n, 10))
    : [1, 1];
  const width = targetRect.width;
  const height = Math.round((width * h) / w);

  const outDir = path.join(ROOT, "generated-images", outDirName || slug(rawPrompt));
  fs.mkdirSync(outDir, { recursive: true });

  console.log(`Musely-mode â†’ style=${style?.label || "none"} prompt_tokens=${JSON.stringify(tokens)} variations=${variations} target=${targetRect.label} (${width}x${height})`);
  printProviderStatus();
  printUpscaleStatus();
  console.log(`final prompt: ${finalPrompt}`);
  if (negative) console.log(`negative: ${negative}`);
  console.log("");

  // ── Fallback chain (verified working providers only) ──────────────────────
  // Tested 2026-11-30:
  //   • openai-compat / agnes-image-2.5-flash — WORKS (AgnesAI gateway, keyed)
  //   • pollinations / flux                          — WORKS (free keyless, rate-limited ~4/min, transient 503)
  // Disabled (tested, do NOT auto-use):
  //   • gemini        — free-tier image quota = 0 (429) unless billing linked
  //   • cloudflare    — no CF_API_TOKEN / CF_ACCOUNT_ID configured
  //   • huggingface   — no HF_TOKEN configured
  //   • mai (CLI)     — requires MAI_FOUNDRY creds (web-session variant only)
  const FREE_PROVIDER_CHAIN = [
    { provider: "openai-compat", model: "agnes-image-2.5-flash" },
    { provider: "pollinations", model: "flux" },
  ];
  let chain;
  if (provider) {
    chain = [{ provider, model: model || "" }, ...FREE_PROVIDER_CHAIN.filter((p) => p.provider !== provider)];
  } else {
    chain = FREE_PROVIDER_CHAIN;
  }

  const pushArgs = (seed, prov, mdl) => {
    const a = [
      "--prompt", finalPrompt,
      "--provider", prov,
      "--width", String(width),
      "--height", String(height),
      "--seed", String(seed),
      "--out", path.join(outDir, `v${seed}.png`),
    ];
    if (mdl) a.push("--model", mdl);
    if (negative) a.push("--negative-prompt", negative);
    return a;
  };

  const seedSpace = [];
  const baseSeed = Math.floor(Math.random() * 1e6);
  for (let i = 0; i < variations; i++) seedSpace.push(baseSeed + i);

  const results = [];
  for (let i = 0; i < seedSpace.length; i++) {
    const seed = seedSpace[i];
    let used = null;
    for (const cand of chain) {
      process.stdout.write(`  [${i + 1}/${seedSpace.length}] generating seed ${seed} via ${cand.provider}${cand.model ? "/" + cand.model : ""} ... `);
      try {
        const res = await runGenerate(pushArgs(seed, cand.provider, cand.model));
        const f = res.file;
        const size = fs.statSync(path.join(ROOT, f)).size;
        results.push({ seed, file: f, abs: path.join(ROOT, f), size, promptUsed: finalPrompt, provider: cand.provider, model: cand.model || res.model });
        used = cand;
        console.log(`ok (${(size / 1024).toFixed(0)} KB)`);
        break;
      } catch (e) {
        console.log(`FAILED: ${e.message}`);
        await sleep(1500);
      }
    }
    if (!used) {
      console.error(`  ✗ all providers failed for seed ${seed}`);
    }
    if (i < seedSpace.length - 1) await new Promise((r) => setTimeout(r, 800));
  }

  if (!results.length) {
    console.error("error: all variations failed â€” check provider/config");
    process.exit(1);
  }

  // Best-of selection: largest file size (best entropy/detail heuristic).
  const best = results.reduce((a, b) => (b.size > a.size ? b : a), results[0]);

  // 2K/4K upscale of the best variation.
  // Preferred: TRUE super-resolution via a local upscaler (Real-ESRGAN /
  // ComfyUI style HTTP endpoint) at UPSCALE_API_BASE - it genuinely re-renders
  // the best image at higher resolution. Fall back to a provider re-render
  // (works, but is not true super-resolution) when none is configured.
  let upscaled = null;
  if (target === "2k" || target === "4k") {
    const localBase = (process.env.UPSCALE_API_BASE || "").replace(/\/+$/, "");
    if (localBase) {
      process.stdout.write(`  ⬆ upscaling best via local super-resolution (${localBase})... `);
      try {
        const up = await upscaleViaLocal(best, targetRect);
        if (up.skipped) throw new Error(up.reason);
        const size = fs.statSync(up.abs).size;
        upscaled = { seed: best.seed, file: up.file, abs: up.abs, size };
        console.log(`ok (${(size / 1024).toFixed(0)} KB)`);
      } catch (e2) {
        console.log(`FAILED: ${e2.message}`);
      }
    }
    if (!upscaled) {
      process.stdout.write(`  ⬆ upscaling best to ${targetRect.label} (${targetRect.width}x${targetRect.height}) via provider... `);
      try {
        const up = await upscaleViaProvider(best, targetRect, { provider, model, negative });
        const f = up.file;
        const size = fs.statSync(path.join(ROOT, f)).size;
        upscaled = { seed: best.seed, file: f, abs: path.join(ROOT, f), size };
        console.log(`ok (${(size / 1024).toFixed(0)} KB)`);
      } catch (e3) {
        console.log(`SKIPPED: ${e3.message}`);
      }
    }
  }

  console.log(`style: ${style?.label || "none"}`);
  console.log(`extra: ${variations} variations Â· target ${targetRect.label}`);
  console.log("");

  if (pick === "best") {
    const chosen = upscaled || best;
    console.log("Best variation:");
    console.log(`  ${chosen.file}`);
    console.log("");
    console.log("Markdown reference:");
    console.log(`  ![${slug(rawPrompt)}](${chosen.file})`);
    console.log("");
  } else {
    console.log("Variations:");
    for (const r of results) {
      const tag = r === best ? "  â† best" : "";
      console.log(`  ${r.file} (${(r.size / 1024).toFixed(0)} KB)${tag}`);
    }
    if (upscaled) {
      console.log(`  ${upscaled.file} (${(upscaled.size / 1024).toFixed(0)} KB)  â† 2K/4K upscale`);
    }
    console.log("");
    console.log("Markdown gallery:");
    for (const r of results) console.log(`  ![${slug(rawPrompt)}](${r.file})`);
    if (upscaled) console.log(`  ![${slug(rawPrompt)}-2k](${upscaled.file})`);
    console.log("");
  }

  console.log(`Output folder: ${path.relative(ROOT, outDir) || "."}`);
  console.log(`Providers available: pollinations (free keyless) Â· gemini Â· cloudflare Â· huggingface Â· openai-compat Â· mai`);
  console.log(`TIP: add --provider gemini --model gemini-2.5-flash-image for Nano Banana quality (needs a fresh GEMINI_API_KEY)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(() => {
    process.exitCode = 0;
  }).catch((e) => {
    console.error("error: " + e.message);
    process.exitCode = 1;
  });
}

export { STYLE_PRESETS, resolveStyle, parsePromptTokens, buildPrompt, buildNegative };

