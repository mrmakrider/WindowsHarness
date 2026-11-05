#!/usr/bin/env node
/**
 * secret-box.mjs — Local, offline "Secret Box" for image/video provider keys.
 *
 * Starts a tiny HTTP server bound to 127.0.0.1 ONLY (not reachable from the
 * network). It shows a form in your browser; when you save, it writes the keys
 * to <workspace>/.env. Values are NEVER logged, echoed back, or sent anywhere
 * except to your local .env file. This deliberately bypasses the chat so
 * secrets never appear in conversation history.
 *
 * Usage:   node scripts/secret-box.mjs [--port 8730]
 * Open the printed URL (e.g. http://127.0.0.1:8730). Close with Ctrl+C.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const ENV_PATH = path.join(ROOT, ".env");

// ── Allowed secret fields (display label -> env var). Only these are accepted.
const FIELDS = [
  { env: "CF_API_TOKEN", label: "Cloudflare API Token", hint: "https://dash.cloudflare.com/profile/api-tokens (Workers AI role)", type: "password" },
  { env: "CF_ACCOUNT_ID", label: "Cloudflare Account ID", hint: "https://dash.cloudflare.com → Workers & Pages (shown on dashboard)", type: "text" },
  { env: "HF_TOKEN", label: "Hugging Face Token", hint: "https://huggingface.co/settings/tokens (read)", type: "password" },
  { env: "FAL_KEY", label: "fal.ai Key (video)", hint: "https://fal.ai/dashboard/keys", type: "password" },
  { env: "IMAGE_API_BASE", label: "OpenAI-compatible Base URL", hint: "e.g. https://api.openai.com/v1 (optional)", type: "text" },
  { env: "IMAGE_API_KEY", label: "OpenAI-compatible API Key", hint: "optional", type: "password" },
  { env: "GEMINI_API_KEY", label: "Google AI Studio (Gemini) API Key", hint: "https://aistudio.google.com/apikey (free tier)", type: "password" },
  { env: "OPENROUTER_API_KEY", label: "OpenRouter API Key", hint: "https://openrouter.ai/keys (free models use the :free suffix)", type: "password" },
];

function readEnvLines() {
  if (!fs.existsSync(ENV_PATH)) return [];
  return fs.readFileSync(ENV_PATH, "utf8").split(/\r?\n/);
}

function mergeEnv(updates) {
  const lines = readEnvLines();
  const out = [];
  const setKeys = Object.keys(updates).filter((k) => updates[k] !== "");
  const rmKeys = new Set(Object.keys(updates).filter((k) => updates[k] === ""));
  const hasKey = (k) => lines.some((l) => l.match(new RegExp(`^\\s*${k}\\s*=`)));
  for (const line of lines) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && rmKeys.has(m[1])) continue; // remove key
    if (m && updates[m[1]] !== undefined && updates[m[1]] !== "") {
      out.push(`${m[1]}=${updates[m[1]]}`); // replace key
      continue;
    }
    out.push(line);
  }
  for (const k of setKeys) {
    if (!hasKey(k)) out.push(`${k}=${updates[k]}`);
  }
  fs.writeFileSync(ENV_PATH, out.join("\n") + "\n", { mode: 0o600 });
  return setKeys;
}

const HTML = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Secret Box — workspace .env</title>
<style>
  body{background:#0b0e16;color:#e8ecf5;font-family:Inter,Segoe UI,system-ui,sans-serif;margin:0;padding:32px 20px;display:flex;justify-content:center}
  .card{max-width:560px;width:100%;background:#141927;border:1px solid #232c42;border-radius:16px;padding:26px}
  h1{font-size:20px;margin:0 0 6px}
  p{color:#9aa7c4;font-size:13px;line-height:1.55;margin:0 0 20px}
  label{display:block;margin:14px 0 4px;font-size:12.5px;font-weight:600;color:#c6cfe0}
  input{width:100%;padding:10px 12px;border-radius:9px;border:1px solid #2e3a57;background:#10141f;color:#e8ecf5;font-size:13px;outline:none;box-sizing:border-box}
  input:focus{border-color:#7aa2ff}
  .hint{font-size:11px;color:#6b7798;margin-top:4px}
  .row{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}
  button{flex:1;padding:11px;border-radius:9px;border:1px solid #2e3a57;background:#1a2133;color:#e8ecf5;font-size:13px;font-weight:700;cursor:pointer;min-width:140px}
  #save{background:linear-gradient(135deg,#7aa2ff,#5eead4);border-color:transparent;color:#081018}
  button:hover{filter:brightness(1.08)}
  #msg{margin-top:14px;font-size:12.5px;font-weight:600;min-height:18px}
  .ok{color:#4ade80}.err{color:#ff7b92}
  code{background:#0b0e16;padding:2px 5px;border-radius:5px;font-size:12px;color:#9aa7c4}
</style></head>
<body><div class="card">
  <h1>🔐 Secret Box</h1>
  <p>Values are written <b>only</b> to <code>&lt;workspace&gt;/.env</code> on this machine.
  Nothing is logged or sent over the network. You can clear a field (empty) to remove that key.</p>
  ${FIELDS.map(f => `
    <label for="${f.env}">${f.label}</label>
    <input id="${f.env}" type="${f.type}" autocomplete="off" spellcheck="false">
    <div class="hint">${f.hint}</div>`).join("")}
  <div class="row">
    <button id="save">💾 Save to .env</button>
    <button id="reveal" type="button">👁 Show</button>
  </div>
  <div id="msg"></div>
  <p style="margin-top:18px;font-size:11.5px;color:#6b7798">
    File: <code>${ENV_PATH.replace(/\\/g, "/")}</code> · local-only server (127.0.0.1)</p>
</div>
<script>
const FIELDS = ${JSON.stringify(FIELDS.map(f => f.env))};
const msgEl = document.getElementById("msg");
save.onclick = async () => {
  const payload = {};
  for (const k of FIELDS) {
    payload[k] = document.getElementById(k).value.trim(); // empty = remove key
  }
  msgEl.className = ""; msgEl.textContent = "Saving…";
  try {
    const r = await fetch("/api/secrets", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const j = await r.json();
    if (r.ok) { msgEl.className = "ok"; msgEl.textContent = "Saved: " + j.set.join(", "); }
    else { msgEl.className = "err"; msgEl.textContent = "Error: " + (j.error || r.status); }
  } catch (e) { msgEl.className = "err"; msgEl.textContent = "Error: " + e.message; }
};
reveal.onclick = () => { for (const k of FIELDS) { const el = document.getElementById(k); el.type = el.type === "password" ? "text" : "password"; } };
</script></body></html>`;

function parseArgs(argv) {
  const out = { port: 8730 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--port" && argv[i + 1]) out.port = Number(argv[i + 1]) || 8730;
  }
  return out;
}

const { port } = parseArgs(process.argv.slice(2));

const server = http.createServer((req, res) => {
  if (req.method === "GET" && req.url === "/") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(HTML);
    return;
  }
  if (req.method === "POST" && req.url === "/api/secrets") {
    let body = "";
    req.on("data", (c) => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on("end", () => {
      try {
        const data = JSON.parse(body || "{}");
        const updates = {};
        for (const f of FIELDS) {
          const v = data[f.env];
          if (typeof v === "string") updates[f.env] = v.trim();
        }
        const set = mergeEnv(updates);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, set }));
      } catch (e) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }
  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: "not found" }));
});

server.listen(port, "127.0.0.1", () => {
  console.log(`🔐 Secret Box ready: http://127.0.0.1:${port}`);
  console.log(`   Writes to: ${ENV_PATH}`);
  console.log(`   Local-only (127.0.0.1). Press Ctrl+C to close.`);
});
