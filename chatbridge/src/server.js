import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ProfileVault } from "./profiles.js";
import { conversationDir } from "./config.js";
import * as store from "./store.js";
import { askTurn } from "./api.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INDEX_HTML = path.join(__dirname, "..", "public", "index.html");

function sendJSON(res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (e) {
        reject(new Error("Bad JSON body"));
      }
    });
    req.on("error", reject);
  });
}

/**
 * Start the ChatBridge dashboard on localhost.
 * The dashboard is where the "Internal ⇄ Interactive" activation toggle lives.
 */
export async function startServer({ port = 4173, dataDir, workspace, passphrase } = {}) {
  if (!passphrase) throw new Error("passphrase required for dashboard");
  const vault = new ProfileVault(dataDir, passphrase);
  await vault.init();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const p = url.pathname;

    try {
      // --- static dashboard ---
      if (p === "/" || p === "/index.html") {
        const html = await fs.readFile(INDEX_HTML, "utf8");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(html);
        return;
      }

      if (p === "/bridge.js") {
        const js = await fs.readFile(path.join(__dirname, "..", "public", "bridge.js"), "utf8");
        res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
        res.end(js);
        return;
      }

      // --- state bundle ---
      if (p === "/api/state" && req.method === "GET") {
        const profiles = await vault.list();
        const convos = await store.listConversations(conversationDir(dataDir));
        return sendJSON(res, 200, { workspace, dataDir, profiles, convos });
      }

      // --- create conversation ---
      if (p === "/api/conversations" && req.method === "POST") {
        const body = await readBody(req);
        const convo = store.createConversation({ title: body.title || "Interactive conversation", workspace });
        await store.saveConversation(conversationDir(dataDir), convo);
        return sendJSON(res, 201, { convo });
      }

      // --- switch profile for a conversation ---
      if (p === "/api/switch" && req.method === "POST") {
        const body = await readBody(req);
        const convo = await store.getConversation(conversationDir(dataDir), body.convId);
        await vault.get(body.profileId); // validate
        convo.activeProfileId = body.profileId;
        await store.updateMeta(conversationDir(dataDir), convo);
        return sendJSON(res, 200, { convo });
      }

      // --- ask (execute one turn) ---
      if (p === "/api/ask" && req.method === "POST") {
        const body = await readBody(req);
        const result = await askTurn({
          convId: body.convId,
          query: body.query,
          profileId: body.profileId || undefined,
          allowEdits: Boolean(body.allowEdits),
          workspace,
          dataDir,
          vault,
        });
        return sendJSON(res, 200, {
          convo: result.convo,
          reply: result.reply,
          appliedEdits: result.appliedEdits,
        });
      }

      return sendJSON(res, 404, { error: "not found" });
    } catch (err) {
      return sendJSON(res, 500, { error: err.message });
    }
  });

  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  console.log(`\n  ChatBridge dashboard → http://127.0.0.1:${port}`);
  console.log(`  workspace: ${workspace}`);
  console.log("  Press Ctrl+C to stop.\n");

  const shutdown = () => server.close(() => process.exit(0));
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  return server;
}
