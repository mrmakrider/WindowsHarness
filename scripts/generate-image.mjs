#!/usr/bin/env node
/**
 * generate-image.mjs — Image generation for the Windows Harness workflow.
 *
 * Replicates the rudder.chat / Token Harbor strategy as a reusable tool:
 * one command that takes a plain-language prompt and produces an image file,
 * routed through a provider (default: Pollinations, free, no API key).
 *
 * Usage:
 *   node scripts/generate-image.mjs \
 *     --prompt "a watercolor lighthouse at sunset" \
 *     [--width 1024] [--height 1024] [--seed 42] \
 *     [--model flux] [--provider pollinations|openai-compat] \
 *     [--out generated-images/out.png]
 *
 * For a keyed OpenAI-compatible provider (e.g. OpenAI, Together, Groq image
 * endpoints) set env:
 *   IMAGE_API_BASE  (default https://api.openai.com/v1)
 *   IMAGE_API_KEY
 *
 * Prints a JSON line: { ok, file, url, provider, model, seed }
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

// Load .env (if present) into process.env — fills the secret-box entries.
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

// ── Cloudflare daily budget guard ────────────────────────────────────────────
// Protects the free tier (10,000 neurons/day). Default cap 9,000 neurons to
// stay safely under. Override via CF_DAILY_NEURON_CAP / CF_DAILY_IMAGE_CAP.
const STATE_DIR = path.join(ROOT, ".harness-data");
const USAGE_FILE = path.join(STATE_DIR, "cf-usage.json");
const CF_NEURON_EST = {
  "@cf/black-forest-labs/flux-1-schnell": 173,
  "@cf/black-forest-labs/flux-2-dev": 500,
  "@cf/black-forest-labs/flux-2-klein-4b": 250,
  "@cf/black-forest-labs/flux-2-klein-9b": 350,
  "@cf/bytedance/stable-diffusion-xl-lightning": 60,
  "@cf/lykon/dreamshaper-8-lcm": 120,
};
function todayStr() { return new Date().toISOString().slice(0, 10); }
function loadUsage() {
  try {
    const j = JSON.parse(fs.readFileSync(USAGE_FILE, "utf8"));
    if (j.date === todayStr()) return j;
  } catch { /* first run */ }
  return { date: todayStr(), neurons: 0, images: 0, byModel: {} };
}
function saveUsage(u) { fs.mkdirSync(STATE_DIR, { recursive: true }); fs.writeFileSync(USAGE_FILE, JSON.stringify(u, null, 2)); }
function estNeurons(modelId) { return CF_NEURON_EST[modelId] || 300; }
function cfBudgets() {
  return {
    neurons: parseInt(process.env.CF_DAILY_NEURON_CAP, 10) || 9000,
    images: parseInt(process.env.CF_DAILY_IMAGE_CAP, 10) || 0, // 0 = unlimited
  };
}
function guardCloudflare(modelId) {
  const b = cfBudgets();
  const u = loadUsage();
  const est = estNeurons(modelId);
  if (b.images > 0 && u.images >= b.images) {
    throw new Error(`Cloudflare daily image cap reached (${u.images}/${b.images}). Use --provider pollinations or raise CF_DAILY_IMAGE_CAP.`);
  }
  if (u.neurons + est > b.neurons) {
    throw new Error(`Cloudflare daily neuron budget would be exceeded (est. ${u.neurons + est}/${b.neurons}). Resets at 00:00 UTC. Use --provider pollinations or raise CF_DAILY_NEURON_CAP.`);
  }
}
function recordCloudflare(modelId) {
  const u = loadUsage();
  const b = cfBudgets();
  u.neurons += estNeurons(modelId);
  u.images += 1;
  u.byModel[modelId] = (u.byModel[modelId] || 0) + 1;
  saveUsage(u);
  const pct = Math.round((u.neurons / b.neurons) * 100);
  if (pct >= 80) {
    console.error(`⚠️ Soft warning: you've used ~${pct}% of today's ${b.neurons}-neuron Cloudflare budget (${u.neurons}/${b.neurons}).`);
  }
}

// ── Shared provider config (written by the settings console) ──
const CONFIG_FILE = path.join(ROOT, "provider-config.json");
function loadConfig() { try { return JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8")); } catch { return {}; } }
function reportUsage() {
  const b = cfBudgets();
  const u = loadUsage();
  console.log(`Cloudflare daily budget (date ${u.date}):`);
  console.log(`  neurons: ${u.neurons} / ${b.neurons} (est.)`);
  console.log(`  images:  ${u.images}${b.images ? " / " + b.images : " (unlimited)"}`);
  for (const [k, v] of Object.entries(u.byModel)) console.log(`  - ${k}: ${v} image(s)`);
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

function argNumber(v, dflt) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : dflt;
}

function argString(v, dflt) { return typeof v === "string" && v.trim() ? v.trim() : dflt; }

function sniffExt(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "png";
  if (buf.length >= 12 && buf.slice(0, 4).toString("latin1") === "RIFF" &&
      buf.slice(8, 12).toString("latin1") === "WEBP") return "webp";
  if (buf.length >= 6 && buf.slice(0, 6).toString("latin1") === "GIF89a") return "gif";
  return "png";
}

function sniffVideoExt(buf) {
  if (buf.length >= 12 && buf.slice(4, 8).toString("latin1") === "ftyp") return "mp4";
  if (buf.length >= 12 && buf.slice(0, 4).toString("latin1") === "RIFF" &&
      buf.slice(8, 12).toString("latin1") === "WEBP") return "webp";
  if (buf.length >= 4 && buf.slice(0, 4).toString("latin1") === "GIF8") return "gif";
  return "mp4";
}

function timedSignal(ms) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  return { signal: ctrl.signal, done: () => clearTimeout(t) };
}

async function fetchBuffer(url) {
  const { signal, done } = timedSignal(120000);
  try {
    const res = await fetch(url, { redirect: "follow", signal });
    if (res.status === 402 || res.status === 429) {
      throw new Error(`provider rate-limited (HTTP ${res.status}) — wait a few seconds and retry`);
    }
    if (!res.ok) throw new Error(`provider returned HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  } finally {
    done();
  }
}

async function providerPollinations(prompt, opts) {
  const url = "https://image.pollinations.ai/prompt/" + encodeURIComponent(prompt) +
    `?width=${opts.width}&height=${opts.height}&seed=${opts.seed}` +
    `&model=${encodeURIComponent(opts.model)}&nologo=true` +
    (opts.enhance !== false ? "&enhance=true" : "");
  const buf = await fetchBuffer(url);
  return { buffer: buf, url, note: "Pollinations (free) — no API key required" + (opts.enhance !== false ? " · enhance/upscale on" : "") };
}

// Cloudflare Workers AI — free tier (~10,000 neurons/day). Requires a free
// Cloudflare account: env CF_API_TOKEN + CF_ACCOUNT_ID.
// Available text-to-image models (set via --model or friendly short name):
export const CF_IMAGE_MODELS = {
  "flux-1-schnell": "@cf/black-forest-labs/flux-1-schnell",
  "flux-2-dev": "@cf/black-forest-labs/flux-2-dev",
  "flux-2-klein-4b": "@cf/black-forest-labs/flux-2-klein-4b",
  "flux-2-klein-9b": "@cf/black-forest-labs/flux-2-klein-9b",
  "sdxl-lightning": "@cf/bytedance/stable-diffusion-xl-lightning",
  "dreamshaper-8-lcm": "@cf/lykon/dreamshaper-8-lcm",
};
async function providerCloudflare(prompt, opts) {
  const token = process.env.CF_API_TOKEN;
  const account = process.env.CF_ACCOUNT_ID;
  if (!token || !account) throw new Error("CF_API_TOKEN and CF_ACCOUNT_ID env vars required for cloudflare provider");
  const modelId = CF_IMAGE_MODELS[opts.model] || (String(opts.model).startsWith("@cf/") ? opts.model : CF_IMAGE_MODELS["flux-2-dev"]);
  guardCloudflare(modelId); // refuse if today's free budget would be exceeded
  const url = `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${modelId}`;
  const isMultipart = modelId.includes("flux-2"); // FLUX.2 expects multipart/form-data
  const maxAttempts = parseInt(process.env.CF_RETRIES, 10) || 3;
  let lastErr = "";

  const attempt = async (n) => {
    if (n > 1) await new Promise((r) => setTimeout(r, 1500 * n)); // backoff
    const { signal, done } = timedSignal(180000);
    let res;
    try {
      if (isMultipart) {
        const fd = new FormData();
        fd.append("prompt", prompt);
        res = await fetch(url, { method: "POST", headers: { authorization: "Bearer " + token }, body: fd, signal });
      } else {
        res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: "Bearer " + token },
          body: JSON.stringify({ prompt }),
          signal,
        });
      }
    } finally {
      done();
    }
    if (!res.ok) {
      const t = await res.text();
      const retryable = res.status === 408 || res.status === 429 || res.status >= 500;
      if (retryable && n < maxAttempts) { lastErr = `HTTP ${res.status} (attempt ${n})`; return null; }
      throw new Error(`Cloudflare Workers AI HTTP ${res.status}: ${t.slice(0, 200)}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const ct = ((res.headers.get("content-type") || "") + "").toLowerCase();
    let outBuf;
    if (ct.includes("json")) {
      const j = JSON.parse(buf.toString("utf8"));
      if (!j.success || !j.result || !j.result.image) throw new Error("Cloudflare returned no image");
      outBuf = Buffer.from(j.result.image, "base64");
    } else {
      outBuf = buf; // some models stream the image bytes directly
    }
    return { buffer: outBuf };
  };

  for (let n = 1; n <= maxAttempts; n++) {
    const r = await attempt(n);
    if (r) {
      recordCloudflare(modelId); // count only on success
      return { buffer: r.buffer, url: "", note: `Cloudflare Workers AI (free tier) — ${modelId}` };
    }
  }
  throw new Error(`Cloudflare generation failed after ${maxAttempts} attempts: ${lastErr}`);
}

// Compute a size string for OpenAI-compatible/Agnes gates. Standard 1K and
// 1792x1024 presets are kept for default sizes, but genuine >=2K square
// requests (the wrapper's 2K/4K upscale path) are passed through verbatim so
// the gateway can return true high-res output instead of collapsing to 1K.
function openaiCompatSize(width, height) {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h)) return "1024x1024";
  if (w === h) return w >= 2048 ? `${w}x${h}` : "1024x1024";
  return w > h ? "1792x1024" : "1024x1792";
}

async function providerOpenAICompat(prompt, opts) {
  let lastErrText = "";
  const base = (process.env.IMAGE_API_BASE || "https://api.openai.com/v1").replace(/\/$/, "");
  const key = process.env.IMAGE_API_KEY;
  const isLocal = /localhost|127\.0\.0\.1|::1/i.test(base);
  const isExplicitCustom = opts.provider === "custom" || opts.provider === "openai-compat" || Boolean(process.env.IMAGE_API_BASE);

  if (!key && !isLocal && !isExplicitCustom) {
    console.warn("⚠️ IMAGE_API_KEY not set for openai-compat; falling back to Pollinations keyless generator...");
    return providerPollinations(prompt, opts);
  }
  let endpoint = base;
  if (endpoint.endsWith("/chat/completions")) endpoint = endpoint.replace(/\/chat\/completions$/, "");
  if (!endpoint.endsWith("/images/generations")) {
    endpoint = endpoint.endsWith("/v1") ? `${endpoint}/images/generations` : `${endpoint}/v1/images/generations`;
  }
  const size = openaiCompatSize(opts.width, opts.height);
  const { signal, done } = timedSignal(120000);
  let res;
  try {
    const headers = { "content-type": "application/json" };
    if (key) {
      headers["authorization"] = key.startsWith("Bearer ") ? key : "Bearer " + key;
    }
    if (process.env.IMAGE_CUSTOM_HEADERS) {
      try {
        const extra = typeof process.env.IMAGE_CUSTOM_HEADERS === "string"
          ? JSON.parse(process.env.IMAGE_CUSTOM_HEADERS)
          : process.env.IMAGE_CUSTOM_HEADERS;
        if (extra && typeof extra === "object") Object.assign(headers, extra);
      } catch {}
    }

    const payload = {
      model: opts.model || "agnes-image-2.5-flash",
      prompt,
      size,
      n: 1,
      response_format: "b64_json",
    };
    if (opts.steps) payload.steps = opts.steps;
    if (opts.cfgScale) payload.guidance_scale = opts.cfgScale;
    if (opts.negativePrompt) payload.negative_prompt = opts.negativePrompt;
    // Some OpenAI-compatible/Agnes gateways reject seeds outside -1..999.
    // Omit any out-of-range or non-integer seed so the provider picks its own.
    if (opts.seed !== undefined && opts.seed !== null && opts.seed !== -1
      && Number.isInteger(opts.seed) && opts.seed >= 0 && opts.seed <= 999) {
      payload.seed = opts.seed;
    }
    if (opts.sampler && opts.sampler !== "auto") payload.sampler_name = opts.sampler;
    if (opts.format) payload.output_format = opts.format;

    res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal,
    });
    if (!res.ok && res.status === 400) {
      // Some OpenAI-compatible/Agnes gateways reject unsupported fields.
      // Gracefully retry: drop whichever field the 400 error names.
      // NOTE: a fetch Response body can only be read once — re-reading a consumed
      // body throws "Body is unusable: Body has already been read". Keep the
      // text in `lastErrText` so the final error path never reads a body twice.
      for (let attempt = 0; attempt < 3; attempt++) {
        lastErrText = (await res.text()).slice(0, 400);
        const canDropResponseFormat = /response_format/i.test(lastErrText) && payload.response_format !== undefined;
        const canDropNegPrompt = /negative_prompt/i.test(lastErrText) && payload.negative_prompt !== undefined;
        if (!canDropResponseFormat && !canDropNegPrompt) break; // no recognizable field to drop — keep this response
        if (canDropResponseFormat) delete payload.response_format;
        if (canDropNegPrompt) {
          // AgnesAI "text image queue" does not support negative_prompt
          delete payload.negative_prompt;
        }
        res = await fetch(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify(payload),
          signal,
        });
        lastErrText = ""; // re-read at top of next iteration (or by the caller below)
        if (res.ok) break;
      }
    }
  } catch (netErr) {
    if (isExplicitCustom) {
      throw new Error(`Custom image endpoint ${endpoint} failed: ${netErr.message}`);
    }
    console.warn(`⚠️ OpenAI-compatible endpoint ${endpoint} failed: ${netErr.message}. Falling back to Pollinations...`);
    return providerPollinations(prompt, opts);
  } finally {
    done();
  }
  if (!res.ok) {
    // Read the body only if we haven't already consumed it during the 400 retry.
    if (!lastErrText) lastErrText = (await res.text()).slice(0, 300);
    if (isExplicitCustom) {
      throw new Error(`Custom image endpoint returned HTTP ${res.status}: ${lastErrText}`);
    }
    console.warn(`⚠️ OpenAI-compatible returned HTTP ${res.status}: ${lastErrText}. Falling back to Pollinations...`);
    return providerPollinations(prompt, opts);
  }
  const ct = (res.headers.get("content-type") || "").toLowerCase();
  if (ct.includes("image/")) {
    const buf = Buffer.from(await res.arrayBuffer());
    return { buffer: buf, url: "", note: `OpenAI-compatible binary (${opts.model})` };
  }
  const j = await res.json();
  const d = j.data?.[0];
  let buf;
  if (d?.b64_json) buf = Buffer.from(d.b64_json, "base64");
  else if (d?.url) buf = await fetchBuffer(d.url);
  else if (j.result?.image) buf = Buffer.from(j.result.image, "base64");
  else {
    if (isExplicitCustom) {
      throw new Error("No image data or URL returned by custom image endpoint");
    }
    console.warn("⚠️ No image in provider response; falling back to Pollinations...");
    return providerPollinations(prompt, opts);
  }
  return { buffer: buf, url: d?.url || "", note: `OpenAI-compatible /v1/images/generations (${opts.model})` };
}

// Hugging Face Inference (free tier). Requires free token: HF_TOKEN.
async function providerHuggingFace(prompt, opts) {
  const token = process.env.HF_TOKEN;
  if (!token) throw new Error("HF_TOKEN env var required for huggingface provider");
  const model = opts.model || "stabilityai/stable-diffusion-xl-base-1.0";
  const { signal, done } = timedSignal(240000);
  let res;
  try {
    res = await fetch(`https://router.huggingface.co/hf-inference/models/${encodeURIComponent(model)}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + token },
      body: JSON.stringify({ inputs: prompt }),
      signal,
    });
  } finally {
    done();
  }
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`Hugging Face HTTP ${res.status}: ${t.slice(0, 200)}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  return { buffer: buf, url: "", note: `Hugging Face (free tier) — ${model}` };
}

// Custom / OpenAI-compatible / local video generator
async function providerCustomVideo(prompt, opts) {
  const base = (process.env.VIDEO_API_BASE || process.env.IMAGE_API_BASE || "http://localhost:8000/v1").replace(/\/+$/, "");
  const key = process.env.VIDEO_API_KEY || process.env.IMAGE_API_KEY;
  let endpoint = base;
  if (!endpoint.endsWith("/videos/generations") && !endpoint.endsWith("/images/generations")) {
    endpoint = endpoint.endsWith("/v1") ? `${endpoint}/videos/generations` : `${endpoint}/v1/videos/generations`;
  }
  const headers = { "content-type": "application/json" };
  if (key) headers["authorization"] = key.startsWith("Bearer ") ? key : "Bearer " + key;
  if (process.env.VIDEO_CUSTOM_HEADERS) {
    try {
      const extra = typeof process.env.VIDEO_CUSTOM_HEADERS === "string"
        ? JSON.parse(process.env.VIDEO_CUSTOM_HEADERS)
        : process.env.VIDEO_CUSTOM_HEADERS;
      if (extra && typeof extra === "object") Object.assign(headers, extra);
    } catch {}
  }
  const payload = {
    model: opts.model || "veo-3.0-generate-001",
    prompt,
    duration: opts.durationSeconds || opts.duration || 5,
    resolution: opts.resolution || "720p",
    fps: opts.fps || 24,
  };
  if (opts.motionBucket) payload.motion_bucket_id = opts.motionBucket;
  if (opts.negativePrompt) payload.negative_prompt = opts.negativePrompt;
  const { signal, done } = timedSignal(180000);
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal,
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Custom video endpoint returned HTTP ${res.status}: ${errText.slice(0, 300)}`);
    }
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (ct.includes("video/") || ct.includes("application/octet-stream")) {
      const buf = Buffer.from(await res.arrayBuffer());
      return { buffer: buf, url: "", note: `Custom Video binary (${opts.model})` };
    }
    const j = await res.json();
    const videoUrl = j.data?.[0]?.url || j.url || j.video_url;
    if (videoUrl) {
      const buf = await fetchBuffer(videoUrl);
      return { buffer: buf, url: videoUrl, note: `Custom Video endpoint (${opts.model})` };
    }
    if (j.data?.[0]?.b64_json) {
      const buf = Buffer.from(j.data[0].b64_json, "base64");
      return { buffer: buf, url: "", note: `Custom Video b64 (${opts.model})` };
    }
    throw new Error("No video url or binary returned by custom video endpoint");
  } finally {
    done();
  }
}

// Agnes video generator (OpenAI-compatible async task API).
// POST /v1/videos -> { video_id }; then poll GET /agnesapi?video_id=..&model_name=..
// See https://wiki.agnes-ai.com/en/docs/agnes-video-25
async function providerAgnesVideo(prompt, opts) {
  const base = (process.env.IMAGE_API_BASE || process.env.VIDEO_API_BASE || "https://apihub.agnes-ai.com/v1").replace(/\/+$/, "");
  const key = process.env.IMAGE_API_KEY || process.env.VIDEO_API_KEY;
  if (!key) throw new Error("IMAGE_API_KEY env var required for Agnes video provider");
  const host = base.replace(/\/v1$/, "");
  const headers = { "content-type": "application/json", authorization: "Bearer " + key };
  const seconds = String(opts.durationSeconds || opts.duration || 5);
  const resRaw = (opts.resolution || "720p").toLowerCase();
  const size = resRaw === "1080p" ? "1080P" : resRaw === "2k" ? "2K" : resRaw === "1k" ? "1K" : "720P";
  const payload = { model: opts.model, prompt, mode: "text", seconds, size, aspect_ratio: "16:9" };
  if (opts.seed != null) payload.seed = opts.seed;

  const { signal, done } = timedSignal(300000);
  try {
    let createResp = null;
    for (let attempt = 1; attempt <= 5; attempt++) {
      createResp = await fetch(`${host}/v1/videos`, { method: "POST", headers, body: JSON.stringify(payload), signal });
      if (createResp.ok) break;
      const t = await createResp.text();
      if (createResp.status === 503 && attempt < 5) {
        await new Promise(r => setTimeout(r, 8000));
        continue;
      }
      throw new Error(`Agnes video create failed HTTP ${createResp.status}: ${t.slice(0, 300)}`);
    }
    const createJson = await createResp.json();
    const videoId = createJson.video_id || createJson.id || createJson.task_id;
    if (!videoId) throw new Error("No video_id returned by Agnes video API: " + JSON.stringify(createJson).slice(0, 200));

    const pollUrl = `${host}/agnesapi?video_id=${encodeURIComponent(videoId)}&model_name=${encodeURIComponent(opts.model)}`;
    let result = null;
    for (let i = 0; i < 90; i++) {
      await new Promise(r => setTimeout(r, 2000));
      const pr = await fetch(pollUrl, { headers, signal });
      const pt = await pr.text();
      let pj; try { pj = JSON.parse(pt); } catch { continue; }
      const status = String(pj.status || pj.state || "").toLowerCase();
      if (status === "completed" || status === "success" || status === "succeeded" || pj.url) { result = pj; break; }
      if (status === "failed" || status === "error") throw new Error("Agnes video task failed: " + pt.slice(0, 300));
    }
    if (!result) throw new Error("Agnes video generation timed out");
    const videoUrl = result.url || result.video_url || result.data?.[0]?.url;
    if (!videoUrl) throw new Error("No video url in Agnes response: " + JSON.stringify(result).slice(0, 200));
    const buf = await fetchBuffer(videoUrl);
    return { buffer: buf, url: videoUrl, note: `Agnes Video (${opts.model})` };
  } finally {
    done();
  }
}

// fal.ai async video (LTX text-to-video). Requires FAL_KEY (free tier/credits).
async function providerFalVideo(prompt, opts) {
  const key = process.env.FAL_KEY;
  if (!key) throw new Error("FAL_KEY env var required for fal video provider");
  const app = opts.model || "fal-ai/ltx-video/v2/text-to-video";
  const base = "https://queue.fal.run/" + app;
  const auth = { authorization: "Key " + key };

  const { signal: s1, done: d1 } = timedSignal(60000);
  let res;
  try {
    res = await fetch(base, {
      method: "POST",
      headers: { "content-type": "application/json", ...auth },
      body: JSON.stringify({ prompt }),
      signal: s1,
    });
  } finally {
    d1();
  }
  if (!res.ok) { const t = await res.text(); throw new Error(`fal submit HTTP ${res.status}: ${t.slice(0, 200)}`); }
  const job = await res.json();
  const rid = job.request_id;
  if (!rid) throw new Error("no request_id returned from fal");

  const deadline = Date.now() + 300000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 4000));
    const st = await (await fetch(`${base}/requests/${rid}/status`, { headers: auth })).json();
    if (st.status === "COMPLETED") break;
    if (st.status === "FAILED" || st.status === "CANCELED") throw new Error(`fal job ${st.status}`);
  }
  const out = await (await fetch(`${base}/requests/${rid}`, { headers: auth })).json();
  const url = out.video?.url || out.output?.video?.url || out.output?.url || out.url;
  if (!url) throw new Error("no video URL in fal response");
  const buf = await fetchBuffer(url);
  return { buffer: buf, url, note: "fal.ai (free tier/credits) — LTX text-to-video" };
}

// Gemini API — text-to-image (Nano Banana: gemini-2.5-flash-image) and
// text-to-video (Veo 3). Requires env GEMINI_API_KEY.
const GEMINI_API_BASE = process.env.GEMINI_API_BASE || "https://generativelanguage.googleapis.com/v1beta";
const GEMINI_IMAGE_MODEL = process.env.GEMINI_IMAGE_MODEL || "gemini-2.5-flash-image";
const GEMINI_VIDEO_MODEL = process.env.GEMINI_VIDEO_MODEL || "veo-3.0-generate-001";

function geminiHeaders() {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY env var required for gemini provider");
  return { "content-type": "application/json", "x-goog-api-key": key };
}

async function providerGemini(prompt, opts) {
  const maxAttempts = parseInt(process.env.GEMINI_RETRIES, 10) || 3;
  let lastErr = "";
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (attempt > 1) await new Promise((r) => setTimeout(r, 2500 * attempt)); // backoff on 429
    const { signal, done } = timedSignal(180000);
    let res;
    try {
      res = await fetch(
        `${GEMINI_API_BASE}/models/${encodeURIComponent(opts.model || GEMINI_IMAGE_MODEL)}:generateContent`,
        {
          method: "POST",
          headers: geminiHeaders(),
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: {
              responseModalities: ["IMAGE"],
              imageConfig: { aspectRatio: opts.width >= opts.height ? "16:9" : "1:1" },
            },
          }),
          signal,
        },
      );
    } finally {
      done();
    }
    if (res.status === 429 && attempt < maxAttempts) {
      lastErr = `rate-limited (HTTP 429) — attempt ${attempt}`;
      continue;
    }
    if (!res.ok) {
      const body = (await res.text()).slice(0, 300);
      if (res.status === 404) {
        throw new Error(`Gemini image model "${opts.model || GEMINI_IMAGE_MODEL}" not available for this API key (HTTP 404). Check the model id is supported and enabled in Google AI Studio. ${body}`);
      }
      throw new Error(`Gemini HTTP ${res.status}: ${body}`);
    }
    const j = await res.json();
    const part = j?.candidates?.[0]?.content?.parts || [];
    const img = part.find((p) => p.inlineData && p.inlineData.data);
    if (!img) throw new Error("Gemini returned no image content");
    const buf = Buffer.from(img.inlineData.data, "base64");
    const mime = (img.inlineData.mimeType || "").toLowerCase();
    const fmt = mime.includes("jpeg") ? "jpg" : mime.includes("webp") ? "webp" : "png";
    return { buffer: buf, url: "", note: `Gemini (API key) — ${opts.model || GEMINI_IMAGE_MODEL}`, format: fmt };
  }
  throw new Error(`Gemini image generation failed after ${maxAttempts} attempts: ${lastErr || "unknown error"}`);
}

async function providerGeminiVideo(prompt, opts) {
  const model = opts.model || GEMINI_VIDEO_MODEL;
  const { signal: s1, done: d1 } = timedSignal(60000);
  let res;
  try {
    res = await fetch(`${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateVideos`, {
      method: "POST",
      headers: geminiHeaders(),
      body: JSON.stringify({ prompt, config: { numberOfVideos: 1, durationSeconds: 8 } }),
      signal: s1,
    });
  } finally {
    d1();
  }
  if (!res.ok) {
    const t = await res.text();
    // Veo access is grant-gated; surface a helpful message for 403/400/404.
    if (res.status === 403 || res.status === 400 || res.status === 404) {
      throw new Error(`Gemini video model "${model}" not enabled for this API key (HTTP ${res.status}). Veo 3 requires access approval in Google AI Studio; also confirm the model id is correct. ${t.slice(0, 200)}`);
    }
    throw new Error(`Gemini video submit HTTP ${res.status}: ${t.slice(0, 200)}`);
  }
  const job = await res.json();
  const opName = job.name;
  if (!opName) throw new Error("no operation name returned by Gemini video");
  const pollUrl = `${GEMINI_API_BASE}/${opName}`;

  const deadline = Date.now() + 300000;
  let state = null;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 5000));
    const stRes = await fetch(pollUrl, { headers: geminiHeaders() });
    if (!stRes.ok) throw new Error(`Gemini video poll HTTP ${stRes.status}`);
    const st = await stRes.json();
    state = st;
    if (st.done) break;
  }
  if (!state || !state.done) throw new Error("Gemini video generation timed out");

  const vid = state.response?.generatedVideos?.[0] || state.response?.video || state.response;
  const url = vid?.uri || vid?.url || vid?.video?.uri;
  if (!url) throw new Error("no video URL in Gemini response");
  const buf = await fetchBuffer(url);
  return { buffer: buf, url, note: `Gemini (API key) — ${model}` };
}

// ── Microsoft MAI Image (Azure AI Foundry API) ─────────────────────────────
// MAI-Image is Microsoft's photorealistic text-to-image model family. The
// app's "Microsoft MAI Image (Web)" provider drives your signed-in Microsoft
// browser session (no API key). This CLI provider uses the Azure AI Foundry
// OpenAI-compatible image endpoint when credentials are configured:
//      MAI_FOUNDRY_ENDPOINT + MAI_FOUNDRY_KEY
const MAI_API_DEFAULT_MODEL = process.env.MAI_API_MODEL || "microsoft/mai-image-2.7";
const MAI_FOUNDRY_ENDPOINT = process.env.MAI_FOUNDRY_ENDPOINT || process.env.AZURE_ML_ENDPOINT || "";
const MAI_FOUNDRY_KEY = process.env.MAI_FOUNDRY_KEY || process.env.AZURE_API_KEY || "";

function maiAspectRatio(width, height) {
  if (!width || !height || width === height) return "1:1";
  const ratio = width / height;
  if (ratio >= 1.6) return "16:9";
  if (ratio >= 1.25) return "3:2";
  if (ratio <= 0.6) return "9:16";
  if (ratio <= 0.8) return "2:3";
  return "4:3";
}

async function providerMAIFoundry(prompt, opts, endpoint, key) {
  let route = String(endpoint).replace(/\/+$/, "");
  if (!route.endsWith("/images/generations")) {
    route = route.endsWith("/v1") ? `${route}/images/generations` : `${route}/v1/images/generations`;
  }
  const size = openaiCompatSize(opts.width, opts.height);
  const { signal, done } = timedSignal(120000);
  let res;
  try {
    res = await fetch(route, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "api-key": key,
        authorization: "Bearer " + key,
      },
      body: JSON.stringify({ model: opts.model || MAI_API_DEFAULT_MODEL, prompt, size, n: 1 }),
      signal,
    });
  } finally {
    done();
  }
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`MAI Foundry HTTP ${res.status}: ${t.slice(0, 300)}`);
  }
  const ct = (res.headers.get("content-type") || "").toLowerCase();
  if (ct.includes("image/")) {
    return { buffer: Buffer.from(await res.arrayBuffer()), url: "", note: "MAI via Azure AI Foundry (binary)" };
  }
  const j = await res.json().catch(() => null);
  const d = j?.data?.[0] || j?.result || null;
  if (d?.b64_json) return { buffer: Buffer.from(d.b64_json, "base64"), url: d.url || "", note: "MAI via Azure AI Foundry" };
  if (d?.url || j?.url) {
    const url = d?.url || j.url;
    const buf = await fetchBuffer(url);
    return { buffer: buf, url, note: "MAI via Azure AI Foundry" };
  }
  throw new Error("no image in MAI Foundry response");
}

async function providerMAI(prompt, opts) {
  if (MAI_FOUNDRY_ENDPOINT && MAI_FOUNDRY_KEY) {
    return providerMAIFoundry(prompt, opts, MAI_FOUNDRY_ENDPOINT, MAI_FOUNDRY_KEY);
  }
  throw new Error(
    "MAI provider needs Azure AI Foundry credentials: set MAI_FOUNDRY_ENDPOINT + MAI_FOUNDRY_KEY. " +
    "In the app, use the 'Microsoft MAI Image (Web)' provider, which generates through your signed-in Microsoft browser session (no API key)."
  );
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args["list-models"]) {
    console.log("Cloudflare text-to-image models (name -> id):");
    for (const [k, v] of Object.entries(CF_IMAGE_MODELS)) console.log(`  ${k} -> ${v}`);
    return;
  }
  if (args.usage) { reportUsage(); return; }

  const prompt = argString(args.prompt, "");
  if (!prompt) {
    console.error("error: --prompt is required");
    process.exit(2);
  }
  const cfg = loadConfig();
  let provider = argString(args.provider, cfg.defaultProvider || "auto");
  const videoMode = !!args.video;
  let videoProvider = argString(args.vmodel, "auto");
  const modelArg = argString(args.model, "");

  // Auto-resolve provider if set to "auto"
  const POLLINATIONS_AUTO_SET = new Set(["flux", "flux-realism", "flux-anime", "flux-3d", "flux-pro", "turbo", "any-dark", "sana"]);
  // Agnes image models ride the OpenAI-compatible gateway (same endpoint as
  // openai-compat). Normalize so an explicit --provider agnes works in image mode.
  if (provider === "agnes") provider = "openai-compat";

  if (provider === "auto" || !provider) {
    const lowModel = modelArg.toLowerCase();
    if (modelArg && (lowModel.includes("microsoft/mai") || lowModel.includes("mai-image") || lowModel.includes("mai-"))) {
      provider = "mai";
    } else if (modelArg && POLLINATIONS_AUTO_SET.has(lowModel)) {
      provider = "pollinations";
    } else if (modelArg && (modelArg.startsWith("@cf/") || Object.keys(CF_IMAGE_MODELS).includes(modelArg)) && process.env.CF_API_TOKEN && process.env.CF_ACCOUNT_ID) {
      provider = "cloudflare";
    } else if (modelArg && (lowModel.includes("gemini") || lowModel.includes("imagen")) && process.env.GEMINI_API_KEY) {
      provider = "gemini";
    } else if (modelArg && (lowModel.includes("stability") || lowModel.includes("hf-") || lowModel.includes("black-forest-labs/")) && process.env.HF_TOKEN) {
      provider = "huggingface";
    } else if (process.env.IMAGE_API_KEY || (modelArg && (lowModel.includes("agnes") || lowModel.includes("dall-e") || lowModel.includes("openai")) && (process.env.IMAGE_API_KEY || process.env.IMAGE_API_BASE))) {
      provider = "openai-compat";
    } else if (process.env.CF_API_TOKEN && process.env.CF_ACCOUNT_ID) {
      provider = "cloudflare";
    } else {
      provider = "pollinations";
    }
  }

  if (videoProvider === "auto" || !videoProvider) {
    if (modelArg && modelArg.includes("agnes-video")) {
      videoProvider = "agnes";
    } else if (modelArg && modelArg.includes("veo") && process.env.GEMINI_API_KEY) {
      videoProvider = "gemini";
    } else if (process.env.FAL_KEY) {
      videoProvider = "fal";
    } else if (process.env.GEMINI_API_KEY) {
      videoProvider = "gemini";
    } else {
      videoProvider = "fal";
    }
  }

  const PROVIDER_FN = {
    custom: providerOpenAICompat,
    pollinations: providerPollinations,
    "openai-compat": providerOpenAICompat,
    cloudflare: providerCloudflare,
    huggingface: providerHuggingFace,
    gemini: providerGemini,
    mai: providerMAI,
  };
  const VIDEO_PROVIDER_FN = {
    custom: providerCustomVideo,
    "openai-compat": providerCustomVideo,
    agnes: providerAgnesVideo,
    fal: providerFalVideo,
    gemini: providerGeminiVideo,
  };
  if (!videoMode && !PROVIDER_FN[provider]) {
    provider = "pollinations";
  }
  if (!videoProvider) videoProvider = argString(args.vmodel, "fal");
  const defaultImageModel = cfg[provider + "Model"] ||
    (provider === "cloudflare" ? "flux-2-dev" :
      provider === "openai-compat" ? "dall-e-3" :
      provider === "gemini" ? GEMINI_IMAGE_MODEL :
      provider === "huggingface" ? "stabilityai/stable-diffusion-xl-base-1.0" :
      provider === "mai" ? MAI_API_DEFAULT_MODEL : "flux");
  const defaultVideoModel =
    videoProvider === "gemini" ? GEMINI_VIDEO_MODEL :
    videoProvider === "agnes" ? "agnes-video-2.5-flash" :
    "fal-ai/ltx-video/v2/text-to-video";
  const opts = {
    prompt,
    provider,
    width: argNumber(args.width, 1024),
    height: argNumber(args.height, 1024),
    seed: argNumber(args.seed, Math.floor(Math.random() * 1e6)),
    model: argString(args.model, videoMode ? defaultVideoModel : defaultImageModel),
    out: argString(args.out, null), // optional; else auto-named with detected extension
    enhance: args.enhance === undefined ? true : String(args.enhance).toLowerCase() !== "false",
    steps: argNumber(args.steps, null),
    cfgScale: argNumber(args.cfgScale, argNumber(args["cfg-scale"], null)),
    sampler: argString(args.sampler, ""),
    negativePrompt: argString(args.negativePrompt, argString(args["negative-prompt"], "")),
    format: argString(args.format, ""),
    durationSeconds: argNumber(args.durationSeconds, argNumber(args.duration, 5)),
    resolution: argString(args.resolution, "720p"),
    fps: argNumber(args.fps, 24),
    motionBucket: argNumber(args.motionBucket, argNumber(args["motion-bucket"], 127)),
  };

  const prov = videoMode ? VIDEO_PROVIDER_FN[videoProvider] : PROVIDER_FN[provider];
  if (!prov) {
    const knownVideo = Object.keys(VIDEO_PROVIDER_FN).join(" | ");
    throw new Error(`unknown video provider "${videoProvider}" (${knownVideo})`);
  }
  const res = await prov(prompt, opts);
  const detected = res.format || (videoMode ? sniffVideoExt(res.buffer) : sniffExt(res.buffer));

  let outPath;
  if (opts.out) {
    outPath = path.resolve(ROOT, opts.out);
  } else {
    const slug = prompt.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "image";
    outPath = path.join(ROOT, "generated-images", `${slug}-${opts.seed}.${detected}`);
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, res.buffer);

  const out = {
    ok: true,
    kind: videoMode ? "video" : "image",
    file: path.relative(ROOT, outPath).replace(/\\/g, "/"),
    abs: outPath,
    provider: videoMode ? (videoProvider || "custom") : provider,
    model: opts.model,
    seed: opts.seed,
    width: opts.width,
    height: opts.height,
    format: detected,
    url: res.url,
    note: res.note,
  };
  console.log(JSON.stringify(out, null, 2));
  console.error(`wrote ${outPath} (${fs.statSync(outPath).size} bytes)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(() => {
    process.exitCode = 0;
  }).catch((e) => {
    console.error("error: " + e.message);
    process.exitCode = 1;
  });
}

export { providerMAI, maiAspectRatio, providerMAIFoundry, MAI_API_DEFAULT_MODEL };
