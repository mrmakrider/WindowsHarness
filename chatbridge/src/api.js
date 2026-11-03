import path from "node:path";
import { ProfileVault } from "./profiles.js";
import { defaultDataDir, conversationDir, resolveWorkspace } from "./config.js";
import * as store from "./store.js";
import { buildContinueContext } from "./context-manager.js";
import * as ws from "./workspace-reader.js";
import { MockProvider } from "./providers/mock.js";
import { WebProvider, ClaudeWebProvider, ChatGPTWebProvider, GeminiWebProvider } from "./providers/web.js";
import { parseEdits, applyEdits } from "./edits.js";

export const DATA_DIR = defaultDataDir();

export function resolveProvider(profile, { headless } = {}) {
  const p = profile.provider;
  if (p === "mock" || !p) return new MockProvider(profile);
  const userDataDir = profile.userDataDir;
  if (p === "claude") return new ClaudeWebProvider(profile, { headless, userDataDir });
  if (p === "chatgpt") return new ChatGPTWebProvider(profile, { headless, userDataDir });
  if (p === "gemini") return new GeminiWebProvider(profile, { headless, userDataDir });
  if (p === "qwen" || p === "deepseek") return new WebProvider(profile, { headless, userDataDir });
  throw new Error(`Unknown provider: ${p}`);
}

const EDIT_DIRECTIVE = `You may edit files in the user's working workspace when needed.
To write or modify a file, emit EXACTLY:
[[EDIT file:<relative-path-inside-workspace>]]
<entire new file content>
[[END EDIT]]
Rules: only paths inside the workspace; no absolute paths; include the full file content.`;

/**
 * Execute one full turn: build continuity context + workspace grounding,
 * call the provider, append to the canonical transcript, and (optionally)
 * apply file edits the model requested.
 */
export async function askTurn({
  convId,
  query,
  profileId,
  allowEdits = false,
  windowTokens = 200000,
  workspace = resolveWorkspace(),
  dataDir = DATA_DIR,
  noFiles = false,
  attachPaths = [],
  vault,
} = {}) {
  const dir = conversationDir(dataDir);
  const convo = await store.getConversation(dir, convId);

  // --- resolve profile ---
  let activeId = profileId || convo.activeProfileId;
  let profile;
  if (activeId && activeId !== "mock@builtin" && vault) {
    try {
      profile = await vault.get(activeId);
    } catch {
      profile = null; // stale/unknown profile id — fall through to resolution
    }
  }
  if (!profile) {
    const av = vault ? await vault.list() : [];
    if (av.length) {
      profile = await vault.get(av[0].id);
      activeId = av[0].id;
    } else {
      profile = { id: "mock@builtin", provider: "mock", label: "builtin" };
      activeId = profile.id;
    }
  }
  convo.activeProfileId = activeId;

  // --- continuity context (the no-loss handoff) ---
  const history = convo.transcript.map((t) => ({ role: t.role, content: t.content }));
  const ctx = await buildContinueContext({
    history,
    windowTokens,
    existingSummary: convo.summary,
  });

  // --- workspace grounding (read) ---
  let fileContext = "";
  if (!noFiles) {
    try {
      const allFiles = await ws.scanWorkspace(workspace);
      const picked = await ws.selectFilesForPrompt(workspace, query, allFiles, { topK: 3 });
      fileContext = ws.formatFileContext(picked);
    } catch {
      /* not fatal */
    }
  }
  if (attachPaths.length) {
    const attached = [];
    for (const p of attachPaths) {
      try {
        const content = await ws.readFile(workspace, p);
        attached.push({ rel: p, content });
      } catch {
        /* skip */
      }
    }
    if (attached.length) fileContext = ws.formatFileContext(attached);
  }

  // --- compose prompt ---
  const instructions = allowEdits ? `\n${EDIT_DIRECTIVE}` : "";
  const prompt = [
    ctx.resumeBlock,
    fileContext ? `\n${fileContext}` : "",
    instructions,
    `\n[New user message]\n${query}`,
  ].join("");

  // --- call provider ---
  const provider = resolveProvider(profile);
  const resp = await provider.send(prompt);
  const reply = resp.content;

  // --- append canonical transcript ---
  await store.appendMessage(dir, convo, {
    role: "user", content: query, provider: profile.provider, profileId: activeId,
  });
  await store.appendMessage(dir, convo, {
    role: "assistant", content: reply, provider: profile.provider, profileId: activeId,
  });

  // --- optional: apply file edits ---
  let appliedEdits = [];
  if (allowEdits) {
    const edits = parseEdits(reply);
    if (edits.length) {
      const backupDir = path.join(dataDir, "backups", convId, String(Date.now()));
      appliedEdits = await applyEdits(workspace, edits, { backupDir });
      if (appliedEdits.length) {
        convo.meta = convo.meta || {};
        convo.meta.edits = convo.meta.edits || [];
        convo.meta.edits.push(...appliedEdits);
      }
    }
  }

  convo.summary = ctx.summaryText;
  convo.meta = convo.meta || {};
  convo.meta.lastDraft = {
    at: new Date().toISOString(),
    profileId: activeId,
    usedTokens: ctx.usedTokens,
    files: fileContext ? fileContext.split("### File:").length - 1 : 0,
  };
  await store.updateMeta(dir, convo);

  await provider.dispose?.();
  return { convo, reply, appliedEdits, ctx };
}

/**
 * Low-level "ask & return" — send a bare prompt to a provider and get the
 * plain answer back, without creating a conversation. This is what lets the
 * harness agent interact with the hosted models programmatically.
 */
export async function queryModel({
  provider,
  prompt,
  profileId,
  vault,
  dataDir = DATA_DIR,
  headless,
} = {}) {
  if (!prompt) throw new Error("query requires a prompt");
  let profile;
  if (profileId && vault) profile = await vault.get(profileId);
  if (!profile) {
    const weby = ["claude", "chatgpt", "gemini", "qwen", "deepseek"].includes(provider);
    profile = weby
      ? { id: `${provider}@builtin`, provider, label: "builtin", secret: {} }
      : { id: "mock@builtin", provider: "mock", label: "builtin" };
  }
  const prov = resolveProvider(profile, { headless });
  const resp = await prov.send(prompt);
  await prov.dispose?.();
  return { content: resp.content, profileId: profile.id };
}
