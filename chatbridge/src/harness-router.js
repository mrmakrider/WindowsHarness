import express from "express";
import path from "node:path";
import fs from "node:fs/promises";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { ProfileVault } from "./profiles.js";
import { conversationDir, metaFile } from "./config.js";
import * as store from "./store.js";
import { askTurn, queryModel, resolveProvider } from "./api.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INDEX_HTML = path.join(__dirname, "..", "public", "index.html");

/**
 * Wrap an Express 4 async handler so a rejected promise becomes a JSON 500
 * response instead of a silently hanging request (Express 4 does not catch
 * async rejections on its own).
 */
function wrap(fn) {
  return async (req, res) => {
    try {
      await fn(req, res);
    } catch (err) {
      console.error("[chatbridge] route error:", err);
      if (!res.headersSent) {
        res.status(500).json({ error: err.message || "internal server error" });
      }
    }
  };
}

/**
 * Lazy passphrase resolution for the harness mount. Prefers the env var; if
 * absent, generates and persists a random per-user key in the ChatBridge meta
 * file so the integrated dashboard works without extra configuration.
 */
async function getPassphrase(dataDir) {
  if (process.env.CHATBRIDGE_PASSPHRASE) return process.env.CHATBRIDGE_PASSPHRASE;
  const metaPath = metaFile(dataDir);
  let meta = {};
  try {
    meta = JSON.parse(await fs.readFile(metaPath, "utf8"));
  } catch {
    /* no meta yet */
  }
  if (!meta.vaultPassphrase) {
    meta.vaultPassphrase = crypto.randomBytes(24).toString("hex");
    await fs.mkdir(path.dirname(metaPath), { recursive: true });
    await fs.writeFile(metaPath, JSON.stringify(meta, null, 2), "utf8");
  }
  return meta.vaultPassphrase;
}

/**
 * Express router for ChatBridge, mounted at `/chatbridge` inside the harness
 * server so the internal browser can reach it (single origin, no separate port).
 */
export function chatbridgeRouter({ dataDir, workspace, passphrase } = {}) {
  const router = express.Router();
  let passphrasePromise = null;
  const resolvePP = () => {
    if (!passphrasePromise) {
      passphrasePromise = passphrase
        ? Promise.resolve(passphrase)
        : Promise.resolve(getPassphrase(dataDir));
    }
    return passphrasePromise;
  };
  const vaultFor = async () => new ProfileVault(dataDir, await resolvePP());

  router.get("/", wrap(async (req, res) => {
    const html = await fs.readFile(INDEX_HTML, "utf8");
    res.type("html").send(html);
  }));

  router.get("/bridge.js", wrap(async (req, res) => {
    const js = await fs.readFile(path.join(__dirname, "..", "public", "bridge.js"), "utf8");
    res.type("application/javascript").send(js);
  }));

  router.get("/api/state", wrap(async (req, res) => {
    const vault = await vaultFor();
    await vault.init();
    const profiles = await vault.list();
    const convos = await store.listConversations(conversationDir(dataDir));
    res.json({ workspace, dataDir, profiles, convos });
  }));

  router.post("/api/conversations", wrap(async (req, res) => {
    const convo = store.createConversation({
      title: req.body?.title || "Interactive conversation",
      workspace,
    });
    await store.saveConversation(conversationDir(dataDir), convo);
    res.status(201).json({ convo });
  }));

  router.post("/api/switch", wrap(async (req, res) => {
    const vault = await vaultFor();
    const convo = await store.getConversation(conversationDir(dataDir), req.body.convId);
    await vault.get(req.body.profileId); // validate
    convo.activeProfileId = req.body.profileId;
    await store.updateMeta(conversationDir(dataDir), convo);
    res.json({ convo });
  }));

  router.post("/api/ask", wrap(async (req, res) => {
    const vault = await vaultFor();
    const result = await askTurn({
      convId: req.body.convId,
      query: req.body.query,
      profileId: req.body.profileId || undefined,
      allowEdits: Boolean(req.body.allowEdits),
      workspace,
      dataDir,
      vault,
    });
    res.json({ convo: result.convo, reply: result.reply, appliedEdits: result.appliedEdits });
  }));

  router.post("/api/query", wrap(async (req, res) => {
    const vault = await vaultFor();
    const result = await queryModel({
      provider: req.body.provider,
      prompt: req.body.prompt,
      profileId: req.body.profileId || undefined,
      vault,
    });
    res.json(result);
  }));

  /**
   * Capture a real session for a profile (server-side, CDP — can read
   * httpOnly auth cookies). Opens a headed browser, waits for you to sign in,
   * then stores the session cookie jar encrypted in the vault.
   */
  router.post("/api/capture", wrap(async (req, res) => {
    const vault = await vaultFor();
    const profileId = req.body?.profileId;
    if (!profileId) return res.status(400).json({ error: "profileId required" });
    let profile;
    try {
      profile = await vault.get(profileId);
    } catch (e) {
      return res.status(404).json({ error: e.message });
    }
    const provider = resolveProvider(profile, { headless: false });
    let loggedIn = false;
    try {
      await provider._launch();
    } catch (e) {
      return res.status(500).json({
        error: "Browser launch failed — install Edge/Chrome (or use --cookies import).",
        detail: e.message,
      });
    }
    try {
      const deadline = Date.now() + 5 * 60 * 1000;
      while (Date.now() < deadline) {
        try {
          await provider._page.waitForSelector(provider.spec.composer, { timeout: 2500 });
          loggedIn = true;
          break;
        } catch {
          /* still signing in */
        }
      }
      const cookies = await provider.captureSessionCookies();
      if (!cookies.length) {
        return res.status(400).json({
          error: "No session cookies captured — sign in to the provider in the opened window.",
        });
      }
      await vault.updateSecret(profileId, { cookieJar: cookies });
      res.json({ ok: true, count: cookies.length, profileId, loggedIn });
    } finally {
      await provider.dispose().catch(() => {});
    }
  }));

  return router;
}
