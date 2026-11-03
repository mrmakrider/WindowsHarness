/**
 * Offline end-to-end demo of the ChatBridge continuity flow.
 * Uses the Mock provider — no accounts, no browser, no network.
 *
 * Demonstrates: account A builds a conversation → limits hit → switch to
 * account B → continue the SAME thread with zero loss (resume block injected).
 */
import { ProfileVault } from "./profiles.js";
import { defaultDataDir, conversationDir } from "./config.js";
import * as store from "./store.js";
import { buildContinueContext } from "./context-manager.js";
import { MockProvider } from "./providers/mock.js";
import fs from "node:fs/promises";
import path from "node:path";

const DATA = defaultDataDir();
const PASSPHRASE = process.env.CHATBRIDGE_PASSPHRASE || "demo-passphrase";

const box = (title) => console.log("\n" + "─".repeat(64) + `\n  ${title}\n` + "─".repeat(64));

async function addAndGet(vault, provider, label) {
  await vault.add({ provider, label });
  const list = await vault.list();
  return vault.get(list[list.length - 1].id);
}

const main = async () => {
  await fs.rm(DATA, { recursive: true, force: true });
  const vault = new ProfileVault(DATA, PASSPHRASE);

  box("1. Two accounts, one vault (encrypted)");
  const acctA = await addAndGet(vault, "mock", "personal");
  const acctB = await addAndGet(vault, "mock", "work");
  console.log(`  A: ${acctA.id}  |  B: ${acctB.id}`);

  box("2. Account A builds a conversation");
  const convo = store.createConversation({ title: "Continuity demo" });
  await store.saveConversation(conversationDir(DATA), convo);
  const askOn = async (account, query) => {
    const provider = new MockProvider(account);
    const ctx = await buildContinueContext({
      history: convo.transcript.map((t) => ({ role: t.role, content: t.content })),
      existingSummary: convo.summary,
    });
    const resp = await provider.send(`${ctx.resumeBlock}\n\n[New user message]\n${query}`);
    await store.appendMessage(conversationDir(DATA), convo, { role: "user", content: query, provider: "mock", profileId: account.id });
    await store.appendMessage(conversationDir(DATA), convo, { role: "assistant", content: resp.content, provider: "mock", profileId: account.id });
    console.log(`  ${account.id}:`);
    console.log(`    Q: ${query}`);
    console.log(`    A: ${resp.content}`);
  };
  await askOn(acctA, "Let's design a token-budgeting algorithm.");
  await askOn(acctA, "Let's also cover incremental summarization.");

  box("3. Account A limit reached → SWITCH to account B, continue same thread");
  convo.activeProfileId = acctB.id;
  await store.updateMeta(conversationDir(DATA), convo);
  await askOn(acctB, "Continue. Implement the budgeter as a function.");

  box("4. Proof: one canonical transcript, both accounts, no loss");
  const saved = await store.getConversation(conversationDir(DATA), convo.id);
  console.log(`  messages: ${saved.transcript.length}`);
  console.log(`  providers used: ${[...new Set(saved.transcript.map((t) => t.profileId))].join(", ")}`);
  console.log(`  active: ${saved.activeProfileId}`);
  console.log(`  summary retained: ${saved.summary ? "yes" : "no"}`);

  box("Demo complete. Full history preserved on disk; resume block bridges the switch.");
};

main().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
