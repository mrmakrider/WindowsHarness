#!/usr/bin/env node
/**
 * secret-box-github.mjs — Local, offline "Secret Box" for the GitHub MCP server token.
 *
 * Starts a tiny HTTP server bound to 127.0.0.1 ONLY (not network-reachable). It
 * shows a single masked field. On save it writes GITHUB_PERSONAL_ACCESS_TOKEN into
 * the GitHub MCP server's runtime config (.harness-data/mcp_servers.json) via
 * McpManager.updateServer, which keeps the HMAC sidecar valid. The token is NEVER
 * logged, echoed back, or sent anywhere except that local runtime config file.
 *
 * Usage:   node scripts/secret-box-github.mjs [--port 8731]
 * Open the printed URL (http://127.0.0.1:8731). Close with Ctrl+C.
 */
process.env.MCP_DISABLE_AUTORECONNECT = '1';
const { mcpManager } = await import('../server/mcpManager.js');

import http from "node:http";

const SERVER_ID = "github-mcp";
const PORT = Number(process.argv[process.argv.indexOf("--port") + 1]) || 8731;

const HTML = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Secret Box — GitHub MCP token</title>
<style>
  body{background:#0b0e16;color:#e8ecf5;font-family:Inter,Segoe UI,system-ui,sans-serif;margin:0;padding:32px 20px;display:flex;justify-content:center}
  .card{max-width:520px;width:100%;background:#141927;border:1px solid #232c42;border-radius:16px;padding:26px}
  h1{font-size:20px;margin:0 0 6px}
  p{color:#9aa7c4;font-size:13px;line-height:1.55;margin:0 0 18px}
  label{display:block;margin:14px 0 4px;font-size:12.5px;font-weight:600;color:#c6cfe0}
  input{width:100%;padding:10px 12px;border-radius:9px;border:1px solid #2e3a57;background:#10141f;color:#e8ecf5;font-size:13px;outline:none;box-sizing:border-box}
  input:focus{border-color:#7aa2ff}
  .row{display:flex;gap:8px;margin-top:14px;flex-wrap:wrap}
  button{flex:1;padding:11px;border-radius:9px;border:1px solid #2e3a57;background:#1a2133;color:#e8ecf5;font-size:13px;font-weight:700;cursor:pointer;min-width:140px}
  #save{background:linear-gradient(135deg,#7aa2ff,#5eead4);border-color:transparent;color:#081018}
  button:hover{filter:brightness(1.08)}
  #msg{margin-top:14px;font-size:12.5px;font-weight:600;min-height:18px}
  .ok{color:#4ade80}.err{color:#ff7b92}
  code{background:#0b0e16;padding:2px 5px;border-radius:5px;font-size:12px;color:#9aa7c4}
</style></head>
<body><div class="card">
  <h1>🔐 GitHub MCP Secret Box</h1>
  <p>Paste your GitHub Personal Access Token below. It is written <b>only</b> to
  the GitHub MCP server's local runtime config (<code>.harness-data/mcp_servers.json</code>)
  on this machine. Nothing is logged, echoed, or sent over the network.</p>
  <label for="token">GitHub Personal Access Token (<code>github_pat_…</code> or <code>ghp_…</code>)</label>
  <input id="token" type="password" autocomplete="off" spellcheck="false" placeholder="paste token here">
  <div class="row">
    <button id="save">💾 Save to GitHub MCP</button>
    <button id="reveal" type="button">👁 Show</button>
  </div>
  <div id="msg"></div>
  <p style="margin-top:18px;font-size:11.5px;color:#6b7798">Local-only server (127.0.0.1:${PORT})</p>
</div>
<script>
const msgEl = document.getElementById("msg");
save.onclick = async () => {
  const token = document.getElementById("token").value.trim();
  if (!token) { msgEl.className = "err"; msgEl.textContent = "Please paste a token first."; return; }
  msgEl.className = ""; msgEl.textContent = "Saving…";
  try {
    const r = await fetch("/api/secrets", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) });
    const j = await r.json();
    if (r.ok) { msgEl.className = "ok"; msgEl.textContent = "Saved to GitHub MCP server (token not displayed). You can close this tab."; document.getElementById("token").value = ""; }
    else { msgEl.className = "err"; msgEl.textContent = "Error: " + (j.error || r.status); }
  } catch (e) { msgEl.className = "err"; msgEl.textContent = "Error: " + e.message; }
};
reveal.onclick = () => { const el = document.getElementById("token"); el.type = el.type === "password" ? "text" : "password"; };
</script></body></html>`;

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
        const token = String(data.token || "").trim();
        if (!token) throw new Error("empty token");
        // Write into the GitHub MCP server's runtime config (keeps HMAC valid).
        mcpManager.updateServer(SERVER_ID, { env: { GITHUB_PERSONAL_ACCESS_TOKEN: token } });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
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

server.listen(PORT, "127.0.0.1", () => {
  console.log(`🔐 GitHub Secret Box ready: http://127.0.0.1:${PORT}`);
  console.log(`   Writes to GitHub MCP runtime config (${SERVER_ID}).`);
  console.log(`   Local-only (127.0.0.1). Press Ctrl+C to close.`);
});
