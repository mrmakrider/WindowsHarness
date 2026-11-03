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
import { fileURLToPath } from "node:url";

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

async function providerOpenAICompat(prompt, opts) {
  const base = (process.env.IMAGE_API_BASE || "https://api.openai.com/v1").replace(/\/$/, "");
  const key = process.env.IMAGE_API_KEY;
  if (!key) throw new Error("IMAGE_API_KEY env not set for openai-compat provider");
  const size = opts.width >= opts.height
    ? (opts.width > opts.height ? "1792x1024" : "1024x1024")
    : "1024x1792";
  const { signal, done } = timedSignal(120000);
  let res;
  try {
    res = await fetch(base + "/images/generations", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + key },
      body: JSON.stringify({ model: opts.model, prompt, size, n: 1 }),
      signal,
    });
  } finally {
    done();
  }
  if (!res.ok) throw new Error(`OpenAI-compatible HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = await res.json();
  const d = j.data?.[0];
  let buf;
  if (d?.b64_json) buf = Buffer.from(d.b64_json, "base64");
  else if (d?.url) buf = await fetchBuffer(d.url);
  else throw new Error("no image in provider response");
  return { buffer: buf, url: d?.url || "", note: "OpenAI-compatible (API key)" };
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
  const provider = argString(args.provider, cfg.defaultProvider || "pollinations");
  const videoMode = !!args.video;

  const PROVIDER_FN = {
    pollinations: providerPollinations,
    "openai-compat": providerOpenAICompat,
    cloudflare: providerCloudflare,
    huggingface: providerHuggingFace,
  };
  const VIDEO_PROVIDER_FN = {
    fal: providerFalVideo,
  };
  if (!videoMode && !PROVIDER_FN[provider]) {
    throw new Error(`unknown provider "${provider}" (pollinations | openai-compat | cloudflare | huggingface)`);
  }
  const opts = {
    prompt,
    provider,
    width: argNumber(args.width, 1024),
    height: argNumber(args.height, 1024),
    seed: argNumber(args.seed, Math.floor(Math.random() * 1e6)),
    model: argString(args.model, videoMode ? "fal-ai/ltx-video/v2/text-to-video" : (cfg[provider + "Model"] || (provider === "cloudflare" ? "flux-2-dev" : (provider === "openai-compat" ? "dall-e-3" : "flux")))),
    out: argString(args.out, null), // optional; else auto-named with detected extension
    enhance: args.enhance === undefined ? true : String(args.enhance).toLowerCase() !== "false",
  };

  const prov = videoMode ? VIDEO_PROVIDER_FN[argString(args.vmodel, "fal")] : PROVIDER_FN[provider];
  if (!prov) throw new Error(`unknown video provider "${argString(args.vmodel, "fal")}" (fal)`);
  const res = await prov(prompt, opts);
  const detected = videoMode ? sniffVideoExt(res.buffer) : sniffExt(res.buffer);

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
    provider: videoMode ? "fal" : provider,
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

main().then(() => {
  process.exitCode = 0;
}).catch((e) => {
  console.error("error: " + e.message);
  process.exitCode = 1;
});
