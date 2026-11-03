#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { ProfileVault } from "./profiles.js";
import { resolveWorkspace, defaultDataDir, conversationDir, metaFile } from "./config.js";
import * as store from "./store.js";
import { askTurn, resolveProvider, queryModel } from "./api.js";
import { validateCookieJar } from "./cookies.js";

const DATA_DIR = defaultDataDir();

function passphrase() {
  return process.env.CHATBRIDGE_PASSPHRASE;
}

async function promptHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });
    const muted = { write: () => {} };
    process.stdout.write(question);
    const orig = process.stdout.write;
    process.stdout.write = muted.write.bind(muted);
    rl.question("", (answer) => {
      process.stdout.write = orig;
      process.stdout.write("\n");
      rl.close();
      resolve(answer.trim());
    });
  });
}

async function needVault() {
  const ph = passphrase();
  if (!ph) {
    const given = await promptHidden("Vault passphrase: ");
    if (!given) throw new Error("No passphrase provided (set CHATBRIDGE_PASSPHRASE).");
    return new ProfileVault(DATA_DIR, given);
  }
  return new ProfileVault(DATA_DIR, ph);
}

const help = `ChatBridge — unified continuity layer for hosted LLMs.

Usage:
  chatbridge init [--workspace <dir>]
  chatbridge profile add <provider> --label <name> [--api-key] [--token] [--cookies <file.json>]
  chatbridge profile signin <profileId>   sign in once; capture + encrypt the session
  chatbridge profile list
  chatbridge convo new --title <t>
  chatbridge convo list
  chatbridge ask <convId> "<<query>" [options]
  chatbridge switch <convId> --to <profileId>
  chatbridge attach <convId> <path...>
  chatbridge export <convId> [--md]
  chatbridge ui [--port 4173]      open the interactive dashboard (toggle button inside)

Options (ask):
  --profile <id>     use this account/profile for this turn
  --attach <path>    attach specific workspace file(s) (comma separated)
  --no-files         disable auto-grounded file context
  --allow-edits      let the model EDIT files in the workspace (with backup)
  --copy             print the resume block for manual copy-paste continue
  --window <n>       target context window in tokens (default 200000)

Providers: claude, chatgpt, gemini, qwen, deepseek, mock (mock = offline demo).
`;

const args = process.argv.slice(2);
const flag = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const hasFlag = (name) => args.includes(`--${name}`);

async function main() {
  const cmd = args[0];
  if (!cmd || cmd === "--help" || cmd === "-h") {
    console.log(help);
    return;
  }

  const workspace = resolveWorkspace(flag("workspace"));

  if (cmd === "init") {
    await fs.mkdir(conversationDir(DATA_DIR), { recursive: true });
    await fs.writeFile(
      metaFile(DATA_DIR),
      JSON.stringify({ workspace, initializedAt: new Date().toISOString() }, null, 2),
    );
    console.log(`✓ ChatBridge initialized. Data: ${DATA_DIR}`);
    console.log(`  Workspace: ${workspace}`);
    return;
  }

  if (cmd === "ui") {
    const { startServer } = await import("./server.js");
    const port = parseInt(flag("port", "4173"), 10);
    const pass = passphrase() || (await promptHidden("Vault passphrase (for dashboard): "));
    await startServer({ port, dataDir: DATA_DIR, workspace, passphrase: pass });
    return;
  }

  const vault = await needVault();

  if (cmd === "profile" && args[1] === "add") {
    const provider = args[2];
    const label = flag("label");
    if (!provider || !label) throw new Error("usage: profile add <provider> --label <name>");
    let token, apiKey, cookieJar;
    if (hasFlag("api-key")) apiKey = await promptHidden("API key (hidden): ");
    else if (hasFlag("token")) token = await promptHidden("Session token / cookie (hidden): ");
    else if (hasFlag("cookies")) {
      const cp = flag("cookies");
      const raw = await fs.readFile(cp, "utf8");
      cookieJar = validateCookieJar(JSON.parse(raw));
    }
    const p = await vault.add({ provider, label, token, apiKey, cookieJar });
    console.log(`✓ Added profile ${p.id} ${p.hasSecret ? "(secret stored, encrypted)" : "(no secret)"}`);
    return;
  }

  if (cmd === "profile" && args[1] === "signin") {
    const id = args[2];
    if (!id) throw new Error("usage: profile signin <profileId>");
    const profile = await vault.get(id);
    if (profile.provider === "mock" || !profile.provider) {
      console.log(`  Profile ${id} is a mock (offline) provider — no browser needed.`);
      console.log("  Add a real provider (claude/chatgpt) to use sign-in.");
      return;
    }
    console.log(`\n  Opening a browser for ${id} — sign in (Google OK), then wait for the chat UI.`);
    console.log("  When the conversation screen loads, I'll capture and encrypt the session.\n");
    const provider = resolveProvider(profile, { headless: false });
    await provider._launch();
    const deadline = Date.now() + 5 * 60 * 1000;
    let loggedIn = false;
    while (Date.now() < deadline) {
      try {
        await provider._page.waitForSelector(provider.spec.composer, { timeout: 2500 });
        loggedIn = true;
        break;
      } catch {
        /* not ready yet */
      }
    }
    const cookies = await provider.captureSessionCookies();
    await vault.updateSecret(id, { cookieJar: cookies });
    console.log(`✓ Captured ${cookies.length} session cookies for ${id} → encrypted in vault.`);
    console.log(loggedIn ? "  Login detected. Future turns will auto-authenticate." : "  (login UI not detected; captured whatever cookies existed)");
    await provider.dispose();
    return;
  }

  if (cmd === "profile" && args[1] === "list") {
    const list = await vault.list();
    if (!list.length) return console.log("(no profiles yet)");
    for (const p of list) {
      console.log(`  ${p.id.padEnd(28)} ${p.provider.padEnd(8)} ${p.hasSecret ? "🔒" : "⚠ no secret"}`);
    }
    return;
  }

  if (cmd === "convo" && args[1] === "new") {
    const title = flag("title") || "Untitled conversation";
    const convo = store.createConversation({ title, workspace });
    await store.saveConversation(conversationDir(DATA_DIR), convo);
    console.log(`✓ Created conversation ${convo.id}`);
    console.log(`  title: ${title}`);
    return;
  }

  if (cmd === "convo" && args[1] === "list") {
    const convos = await store.listConversations(conversationDir(DATA_DIR));
    for (const c of convos) {
      console.log(`  ${c.id.slice(0, 8)}  ${c.title.padEnd(30)} ${c.transcript.length} msgs  active:${c.activeProfileId || "—"}`);
    }
    return;
  }

  if (cmd === "switch") {
    const convId = args[1];
    const to = flag("to");
    if (!convId || !to) throw new Error("usage: switch <convId> --to <profileId>");
    const convo = await store.getConversation(conversationDir(DATA_DIR), convId);
    await vault.get(to); // validate exists
    convo.activeProfileId = to;
    await store.updateMeta(conversationDir(DATA_DIR), convo);
    console.log(`✓ ${convId.slice(0, 8)} now active on ${to}`);
    return;
  }

  if (cmd === "attach") {
    const convId = args[1];
    const paths = args.slice(2);
    const convo = await store.getConversation(conversationDir(DATA_DIR), convId);
    for (const p of paths) {
      if (!convo.attachedFiles.includes(p)) convo.attachedFiles.push(p);
    }
    await store.updateMeta(conversationDir(DATA_DIR), convo);
    console.log(`✓ Attached ${paths.length} file(s)`);
    return;
  }

  if (cmd === "export") {
    const convId = args[1];
    const convo = await store.getConversation(conversationDir(DATA_DIR), convId);
    if (hasFlag("md")) {
      const md = await store.exportMarkdown(convo);
      const p = path.join(workspace, `${convo.title.replace(/\s+/g, "-").toLowerCase()}.md`);
      await fs.writeFile(p, md, "utf8");
      console.log(`✓ Exported to ${p}`);
    } else {
      console.log(JSON.stringify(convo, null, 2));
    }
    return;
  }

  if (cmd === "ask") {
    const convId = args[1];
    const query = args[2];
    if (!convId || !query) throw new Error("usage: ask <convId> \"<query>\"");
    const windowTokens = parseInt(flag("window", "200000"), 10);

    // Pure copy-paste mode (no provider call)
    if (hasFlag("copy")) {
      const dir = conversationDir(DATA_DIR);
      const convo = await store.getConversation(dir, convId);
      const { buildContinueContext } = await import("./context-manager.js");
      const ctx = await buildContinueContext({
        history: convo.transcript.map((t) => ({ role: t.role, content: t.content })),
        windowTokens,
        existingSummary: convo.summary,
      });
      console.log("Copy-paste resume block for the new account's chat window:\n");
      console.log(ctx.resumeBlock);
      return;
    }

    const attachPaths = hasFlag("attach")
      ? flag("attach").split(",").map((s) => s.trim())
      : [];

    const { convo, reply, appliedEdits } = await askTurn({
      convId,
      query,
      profileId: flag("profile"),
      allowEdits: hasFlag("allow-edits"),
      windowTokens,
      workspace,
      vault,
      noFiles: hasFlag("no-files"),
      attachPaths,
    });

    console.log(`→ ${convo.activeProfileId} replied:\n`);
    console.log(reply);
    if (appliedEdits.length) {
      console.log("\n✎ File edits applied:");
      for (const ed of appliedEdits) {
        console.log(`   ${ed.action.padEnd(7)} ${ed.relPath}`);
      }
    }
    return;
  }

  if (cmd === "query") {
    const provider = args[1];
    const prompt = args[2];
    if (!provider || !prompt) throw new Error('usage: query <provider> "<prompt>" [--profile <id>]');
    const res = await queryModel({ provider, prompt, profileId: flag("profile"), vault });
    console.log(`[${res.profileId}]`);
    console.log(res.content);
    return;
  }

  if (cmd === "run") {
    const goal = args[1];
    if (!goal) throw new Error('usage: run "<goal>" [--allow-edits]');
    const convo = store.createConversation({ title: goal.slice(0, 48), workspace });
    await store.saveConversation(conversationDir(DATA_DIR), convo);
    const res = await askTurn({
      convId: convo.id,
      query: goal,
      allowEdits: hasFlag("allow-edits"),
      windowTokens: parseInt(flag("window", "200000"), 10),
      workspace,
      vault,
    });
    const lines = [];
    lines.push("# ChatBridge Workflow Report");
    lines.push("");
    lines.push(`- **Goal:** ${goal}`);
    lines.push(`- **Profile:** ${res.convo.activeProfileId}`);
    lines.push(`- **Context used:** ${res.ctx.usedTokens ?? 0} tokens`);
    lines.push("");
    lines.push("## Model outcome");
    lines.push("");
    lines.push(res.reply);
    if (res.appliedEdits.length) {
      lines.push("");
      lines.push("## File edits applied");
      for (const e of res.appliedEdits) lines.push(`- ${e.action} → ${e.relPath}`);
    }
    const md = lines.join("\n");
    const outPath = path.join(workspace, ".chatbridge-report.md");
    await fs.writeFile(outPath, md, "utf8");
    console.log(md);
    console.log("\nReport saved: " + outPath);
    return;
  }

  console.log(help);
}

main().catch((e) => {
  console.error(`✗ ${e.message}`);
  process.exit(1);
});
