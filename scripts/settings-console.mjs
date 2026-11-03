#!/usr/bin/env node
/**
 * settings-console.mjs — Local "Workflow Console" (localhost-only).
 *
 * Lets you pick the default image/video provider + model and set the
 * Cloudflare daily budget caps. Writes <workspace>/provider-config.json and
 * (optionally) the neuron cap keys into <workspace>/.env. Values are local
 * only — nothing is sent over the network or through the chat.
 *
 * Usage:  node scripts/settings-console.mjs [--port 8740]
 * Open the printed http://127.0.0.1:8740
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CONFIG_FILE = path.join(ROOT, "provider-config.json");
const ENV_PATH = path.join(ROOT, ".env");

// ── Cloudflare model catalog (grouped, for reference) ──
const CATALOG = {
  "Image generation": [
    ["flux-2-dev", "@cf/black-forest-labs/flux-2-dev", "FLUX.2 dev — highest quality, multi-reference"],
    ["flux-1-schnell", "@cf/black-forest-labs/flux-1-schnell", "FLUX.1 schnell — fast, 12B rectified flow"],
    ["flux-2-klein-4b", "@cf/black-forest-labs/flux-2-klein-4b", "FLUX.2 klein 4B — ultra-fast distilled"],
    ["flux-2-klein-9b", "@cf/black-forest-labs/flux-2-klein-9b", "FLUX.2 klein 9B — editing + gen"],
    ["sdxl-lightning", "@cf/bytedance/stable-diffusion-xl-lightning", "SDXL-Lightning — fast, few steps"],
    ["sdxl-base", "@cf/stabilityai/stable-diffusion-xl-base-1.0", "SDXL base 1.0"],
    ["dreamshaper-8-lcm", "@cf/lykon/dreamshaper-8-lcm", "DreamShaper 8 LCM — photoreal"],
    ["sdxl-inpainting", "@cf/runwayml/stable-diffusion-v1-5-inpainting", "SD 1.5 inpainting"],
    ["lucid-origin", "@cf/leonardo/lucid-origin", "Leonardo Lucid Origin — prompt-responsive"],
    ["phoenix-1.0", "@cf/leonardo/phoenix-1.0", "Leonardo Phoenix 1.0"],
  ],
  "Vision / multimodal (image understanding)": [
    ["llama-3.2-11b-vision-instruct", "@cf/meta/llama-3.2-11b-vision-instruct", "Llama 3.2 Vision"],
    ["llama-4-scout", "@cf/meta/llama-4-scout-17b-16e-instruct", "Llama 4 Scout (MoE, multimodal)"],
    ["moondream3.1", "@cf/moondream/moondream3.1-9B-A2B", "Moondream 3.1 vision reasoning"],
    ["llava-1.5", "@cf/llava-hf/llava-1.5-7b-hf", "LLaVA 1.5 7B"],
    ["mistral-small-3.1", "@cf/mistralai/mistral-small-3.1-24b-instruct", "Mistral Small 3.1 (text+vision)"],
    ["resnet-50", "@cf/microsoft/resnet-50", "ResNet-50 image classification"],
    ["qwen3.8-27b", "@cf/qwen/qwen3.8-27b", "Qwen 3.8 27B (vision)"],
    ["clef", "@cf/cloudflare/clef", "Clef 27B multimodal decision"],
    ["clef-flash", "@cf/cloudflare/clef-flash", "Clef-flash 9B decision"],
    ["clef-omni", "@cf/cloudflare/clef-omni", "Clef-omni 30B MoE decision"],
  ],
  "Text generation (LLMs)": [
    ["gpt-oss-120b", "@cf/openai/gpt-oss-120b", "OpenAI open-weight 120B"],
    ["gpt-oss-20b", "@cf/openai/gpt-oss-20b", "OpenAI open-weight 20B"],
    ["deepseek-v4-pro", "@cf/deepseek-ai/deepseek-v4-pro-0813", "DeepSeek V4 Pro (1M ctx)"],
    ["deepseek-v4-flash", "@cf/deepseek-ai/deepseek-v4-flash-0731", "DeepSeek V4 Flash"],
    ["deepseek-r1-qwen-32b", "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b", "DeepSeek R1 distill 32B"],
    ["kimi-k2.6", "@cf/moonshotai/kimi-k2.6", "Kimi K2.6 (1T, agentic)"],
    ["glm-5.3", "@cf/zai-org/glm-5.3", "GLM-5.3 agentic coding"],
    ["glm-4.7-flash", "@cf/zai-org/glm-4.7-flash", "GLM-4.7 Flash multilingual"],
    ["qwen3-30b", "@cf/qwen/qwen3-30b-a3b-fp8", "Qwen3 30B MoE"],
    ["qwen2.5-coder-32b", "@cf/qwen/qwen2.5-coder-32b-instruct", "Qwen2.5 Coder 32B"],
    ["qwq-32b", "@cf/qwen/qwq-32b", "QwQ 32B reasoning"],
    ["gemma-4-26b", "@cf/google/gemma-4-26b-a4b-it", "Gemma 4 26B"],
    ["llama-3.3-70b", "@cf/meta/llama-3.3-70b-instruct-fp8-fast", "Llama 3.3 70B FP8"],
    ["mistral-small-3.1-24b", "@cf/mistralai/mistral-small-3.1-24b-instruct", "Mistral Small 3.1 24B"],
    ["nemotron-3", "@cf/nvidia/nemotron-3-120b-a12b", "NVIDIA Nemotron 3 (agentic)"],
    ["granite-4.0-h-micro", "@cf/ibm-granite/granite-4.0-h-micro", "IBM Granite 4.0 micro"],
  ],
  "Embeddings": [
    ["bge-base-en", "@cf/baai/bge-base-en-v1.5", "BGE base (768d)"],
    ["bge-large-en", "@cf/baai/bge-large-en-v1.5", "BGE large (1024d)"],
    ["bge-m3", "@cf/baai/bge-m3", "BGE M3 multilingual"],
    ["bge-small-en", "@cf/baai/bge-small-en-v1.5", "BGE small (384d)"],
    ["embeddinggemma-300m", "@cf/google/embeddinggemma-300m", "EmbeddingGemma 300M"],
    ["plamo-embedding-1b", "@cf/pfnet/plamo-embedding-1b", "PLaMo embedding 1B (JA)"],
    ["qwen3-embedding", "@cf/qwen/qwen3-embedding-0.6b", "Qwen3 embedding 0.6B"],
  ],
  "Speech-to-text (ASR)": [
    ["whisper", "@cf/openai/whisper", "OpenAI Whisper"],
    ["whisper-large-v3-turbo", "@cf/openai/whisper-large-v3-turbo", "Whisper large v3 turbo"],
    ["whisper-tiny-en", "@cf/openai/whisper-tiny-en", "Whisper tiny (EN)"],
    ["nova-3", "@cf/deepgram/nova-3", "Deepgram Nova-3"],
    ["flux-asr", "@cf/deepgram/flux", "Deepgram Flux (conversational)"],
  ],
  "Text-to-speech (TTS)": [
    ["aura-1", "@cf/deepgram/aura-1", "Aura-1"],
    ["aura-2-en", "@cf/deepgram/aura-2-en", "Aura-2 (EN)"],
    ["aura-2-es", "@cf/deepgram/aura-2-es", "Aura-2 (ES)"],
    ["melotts", "@cf/myshell-ai/melotts", "MeloTTS multilingual"],
  ],
  "Translation · classification · other": [
    ["m2m100", "@cf/meta/m2m100-1.2b", "Many-to-many translation"],
    ["indictrans2", "@cf/ai4bharat/indictrans2-en-indic-1B", "Indic translation (22 languages)"],
    ["distilbert-sst-2", "@cf/huggingface/distilbert-sst-2-int8", "Sentiment classification"],
    ["bge-reranker", "@cf/baai/bge-reranker-base", "Reranker"],
    ["llama-guard-3", "@cf/meta/llama-guard-3-8b", "Content safety classifier"],
  ],
};

// ── provider-config persistence ──
function loadConfig() { try { return JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8")); } catch { return {}; } }
function saveConfig(c) { fs.writeFileSync(CONFIG_FILE, JSON.stringify(c, null, 2)); }

function readEnvLines() { if (!fs.existsSync(ENV_PATH)) return []; return fs.readFileSync(ENV_PATH, "utf8").split(/\r?\n/); }
function setEnvKey(key, value) {
  const lines = readEnvLines(); const out = []; let found = false;
  for (const line of lines) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && m[1] === key) { found = true; if (value !== null) out.push(`${key}=${value}`); }
    else out.push(line);
  }
  if (!found && value !== null) out.push(`${key}=${value}`);
  if (value !== null) fs.writeFileSync(ENV_PATH, out.join("\n") + "\n", { mode: 0o600 });
}

function cfUsage() {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(ROOT, ".harness-data", "cf-usage.json"), "utf8"));
    return j;
  } catch { return { date: new Date().toISOString().slice(0, 10), neurons: 0, images: 0, byModel: {} }; }
}

const PROVIDERS = [
  ["pollinations", "Pollinations (free · no key)"],
  ["cloudflare", "Cloudflare Workers AI (free tier)"],
  ["huggingface", "Hugging Face Inference (free tier)"],
  ["openai-compat", "OpenAI-compatible (API key)"],
  ["fal", "fal.ai — video (LTX) · FAL_KEY"],
];

const HTML = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Workflow Console — providers & models</title>
<style>
 body{background:#0b0e16;color:#e8ecf5;font-family:Inter,Segoe UI,system-ui,sans-serif;margin:0;padding:28px 18px;display:flex;justify-content:center}
 .wrap{max-width:860px;width:100%;display:grid;gap:18px}
 .card{background:#141927;border:1px solid #232c42;border-radius:16px;padding:22px}
 h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:0 0 12px;color:#c6cfe0}
 p{color:#9aa7c4;font-size:13px;line-height:1.55;margin:0 0 16px}
 label{display:block;margin:12px 0 4px;font-size:12.5px;font-weight:600;color:#c6cfe0}
 select,input{width:100%;padding:10px 12px;border-radius:9px;border:1px solid #2e3a57;background:#10141f;color:#e8ecf5;font-size:13px;outline:none;box-sizing:border-box}
 select:focus,input:focus{border-color:#7aa2ff}
 .row{display:grid;grid-template-columns:1fr 1fr;gap:14px}
 .btn{width:100%;margin-top:16px;padding:12px;border-radius:10px;border:none;cursor:pointer;font-size:14px;font-weight:700;color:#081018;background:linear-gradient(135deg,#7aa2ff,#5eead4)}
 #status{margin-top:12px;font-size:12.5px;font-weight:600;min-height:18px}
 .ok{color:#4ade80}.err{color:#ff7b92}
 .usage{display:flex;gap:18px;flex-wrap:wrap;font-size:12.5px;color:#9aa7c4}
 .usage b{color:#e8ecf5}
 .cat{margin-top:18px}
 .cat h3{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#6b7798;margin:0 0 8px}
 table{width:100%;border-collapse:collapse;font-size:12px}
 td{padding:6px 8px;border-bottom:1px solid #1a2133;vertical-align:top}
 td.id{font-family:"JetBrains Mono",monospace;color:#7aa2ff;white-space:nowrap;font-size:11px}
 td.n{color:#e8ecf5;white-space:nowrap;font-weight:600}
 td.d{color:#9aa7c4}
 code{background:#0b0e16;padding:1px 5px;border-radius:5px;font-size:11.5px}
</style></head><body><div class="wrap">

 <div class="card">
   <h1>⚙️ Workflow Console — providers &amp; models</h1>
   <p>Choose the default provider for image/video generation and set Cloudflare budget caps. Saved locally to <code>provider-config.json</code> and <code>.env</code>. Nothing leaves this machine.</p>
   <label for="provider">Default provider</label>
   <select id="provider">${PROVIDERS.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select>
   <div class="row">
     <div><label for="model">Default model (images)</label><input id="model" placeholder="flux-2-dev / sdxl-lightning …" spellcheck="false"></div>
     <div><label for="cap">Neuron cap (default 9000)</label><input id="cap" type="number" min="1"></div>
   </div>
   <div class="row">
     <div><label for="imgcap">Image cap/day (0 = unlimited)</label><input id="imgcap" type="number" min="0"></div>
     <div><label for="email" style="visibility:hidden">.</label><div class="usage" id="usage">loading…</div></div>
   </div>
   <button class="btn" id="save">💾 Save settings</button>
   <div id="status"></div>
 </div>

 <div class="card">
   <h2>📚 Cloudflare model catalog (all models)</h2>
   <p>Image-generation models are selectable in the default model field. The rest are reference for future integration (text, vision, embeddings, speech).</p>
   ${Object.entries(CATALOG).map(([cat, rows]) => `
     <div class="cat"><h3>${cat}</h3>
       <table>${rows.map(([n, id, d]) => `<tr><td class="n">${n}</td><td class="id">${id}</td><td class="d">${d}</td></tr>`).join("")}</table>
     </div>`).join("")}
 </div>

</div>
<script>
const PROVIDERS = ${JSON.stringify(PROVIDERS.map(([v]) => v))};
const CF_IMAGE = ${JSON.stringify(Object.fromEntries(CATALOG["Image generation"].map(([n, id]) => [n, id])))};
async function load(){
  const [cfg, env] = await Promise.all([
    fetch("/api/config").then(r=>r.json()),
    fetch("/api/usage").then(r=>r.json())
  ]);
  document.getElementById("provider").value = cfg.defaultProvider || "pollinations";
  document.getElementById("model").value = cfg.cloudflareModel || "flux-2-dev";
  document.getElementById("cap").value = env.cap || 9000;
  document.getElementById("imgcap").value = env.imgCap || 0;
  const u = env.usage || {};
  document.getElementById("usage").innerHTML =
    "neurons <b>" + (u.neurons || 0) + "</b>/" + (u.cap || 9000) +
    "<br>images <b>" + (u.images || 0) + "</b>";
}
save.onclick = async ()=>{
  status.className=""; status.textContent="Saving…";
  const payload = {
    defaultProvider: document.getElementById("provider").value,
    cloudflareModel: document.getElementById("model").value.trim(),
    neuronCap: (document.getElementById("cap").value||9000),
    imageCap: (document.getElementById("imgcap").value||0),
  };
  try{
    const r = await fetch("/api/settings",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});
    const j = await r.json();
    if(r.ok){status.className="ok"; status.textContent="Saved: "+j.detail;}
    else{status.className="err"; status.textContent="Error: "+(j.error||r.status);}
  }catch(e){status.className="err"; status.textContent="Error: "+e.message;}
};
load();
</script></body></html>`;

function parseArgs(argv) { let port = 8740; for (let i = 0; i < argv.length; i++) if (argv[i] === "--port" && argv[i + 1]) port = Number(argv[i + 1]) || 8740; return port; }

const port = parseArgs(process.argv.slice(2));

const server = http.createServer((req, res) => {
  const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  const sendHtml = () => { res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }); res.end(HTML); };

  if (req.method === "GET" && req.url === "/") return sendHtml();
  if (req.method === "GET" && req.url === "/api/config") return send(200, loadConfig());
  if (req.method === "GET" && req.url === "/api/usage") {
    const usage = cfUsage();
    const cap = parseInt(process.env.CF_DAILY_NEURON_CAP, 10) || 9000;
    const imgCap = parseInt(process.env.CF_DAILY_IMAGE_CAP, 10) || 0;
    return send(200, { cap, imgCap, usage });
  }
  if (req.method === "POST" && req.url === "/api/settings") {
    let body = "";
    req.on("data", (c) => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on("end", () => {
      try {
        const d = JSON.parse(body || "{}");
        if (!PROVIDERS.some((p) => p[0] === d.defaultProvider)) throw new Error("unknown provider");
        const cfg = { defaultProvider: d.defaultProvider, cloudflareModel: String(d.cloudflareModel || "flux-2-dev") };
        // keep other provider model keys intact
        const old = loadConfig();
        for (const k of Object.keys(old)) if (!(k in cfg)) cfg[k] = old[k];
        saveConfig(cfg);
        const nCap = parseInt(d.neuronCap, 10);
        const iCap = parseInt(d.imageCap, 10);
        if (Number.isFinite(nCap) && nCap > 0) setEnvKey("CF_DAILY_NEURON_CAP", String(nCap));
        if (Number.isFinite(iCap) && iCap >= 0) setEnvKey("CF_DAILY_IMAGE_CAP", String(iCap));
        send(200, { ok: true, detail: `provider=${cfg.defaultProvider}, model=${cfg.cloudflareModel}, neuronCap=${nCap || 9000}, imageCap=${iCap || 0}` });
      } catch (e) { send(400, { error: e.message }); }
    });
    return;
  }
  send(404, { error: "not found" });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`⚙️ Workflow Console ready: http://127.0.0.1:${port}`);
  console.log(`   Writes: provider-config.json + .env (caps)`);
  console.log(`   Local-only (127.0.0.1). Press Ctrl+C to close.`);
});
