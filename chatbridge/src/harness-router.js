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
        const status = Number.isInteger(err?.status) ? err.status : 500;
        res.status(status).json({ error: err.message || "internal server error" });
      }
    }
  };
}

/** Require a string field from a request body (throws 400 on missing/invalid). */
function requireStr(body, key, maxLen = 200) {
  const v = body?.[key];
  if (typeof v !== "string" || !v.trim() || v.length > maxLen) {
    const err = new Error(`Invalid or missing "${key}"`);
    err.status = 400;
    throw err;
  }
  return v.trim();
}

/**
 * Lazy passphrase resolution for the harness mount. Prefers the env var; if
 * absent, generates and persists a random per-user key in the ChatBridge meta
 * file so the integrated dashboard works without extra configuration.
 */
async function getPassphrase(dataDir) {
  if (process.env.CHATBRIDGE_PASSPHRASE) return process.env.CHATBRIDGE_PASSPHRASE;
  const metaPath = metaFile(dataDir);
  let raw = null;
  try {
    raw = await fs.readFile(metaPath, "utf8");
  } catch (err) {
    if (err.code !== "ENOENT") throw err; // real IO failure, not "missing"
  }
  let meta = {};
  if (raw != null) {
    try {
      meta = JSON.parse(raw);
    } catch {
      throw new Error("chatbridge meta file is corrupted (invalid JSON); refusing to overwrite it.");
    }
    if (typeof meta !== "object" || meta === null || Array.isArray(meta)) {
      throw new Error("chatbridge meta file is malformed; expected a JSON object.");
    }
  }
  if (!meta.vaultPassphrase) {
    meta.vaultPassphrase = crypto.randomBytes(24).toString("hex");
    await fs.mkdir(path.dirname(metaPath), { recursive: true });
    const tmp = `${metaPath}.${crypto.randomBytes(6).toString("hex")}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(meta, null, 2), { encoding: "utf8", mode: 0o600 });
    await fs.rename(tmp, metaPath);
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
      passphrasePromise = Promise.resolve(passphrase || getPassphrase(dataDir)).catch((err) => {
        passphrasePromise = null; // allow a later retry after failure
        throw err;
      });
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
    const rawTitle = req.body?.title;
    const title =
      typeof rawTitle === "string" && rawTitle.trim() ? rawTitle.slice(0, 120) : "Interactive conversation";
    const convo = store.createConversation({
      title,
      workspace,
    });
    await store.saveConversation(conversationDir(dataDir), convo);
    res.status(201).json({ convo });
  }));

  router.post("/api/switch", wrap(async (req, res) => {
    const convId = requireStr(req.body, "convId");
    const profileId = requireStr(req.body, "profileId");
    const vault = await vaultFor();
    const convo = await store.getConversation(conversationDir(dataDir), convId);
    await vault.get(profileId); // validate
    convo.activeProfileId = profileId;
    await store.updateMeta(conversationDir(dataDir), convo);
    res.json({ convo });
  }));

  router.post("/api/ask", wrap(async (req, res) => {
    const vault = await vaultFor();
    const convId = requireStr(req.body, "convId");
    const query = requireStr(req.body, "query", 8000);
    const result = await askTurn({
      convId,
      query,
      profileId: req.body.profileId || undefined,
      allowEdits: req.body?.allowEdits === true,
      workspace,
      dataDir,
      vault,
    });
    res.json({ convo: result.convo, reply: result.reply, appliedEdits: result.appliedEdits });
  }));

  router.post("/api/query", wrap(async (req, res) => {
    const vault = await vaultFor();
    const provider = requireStr(req.body, "provider");
    const prompt = requireStr(req.body, "prompt", 8000);
    const result = await queryModel({
      provider,
      prompt,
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
    const profileId = requireStr(req.body, "profileId");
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
