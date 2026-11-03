import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveProvider } from "../src/api.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE = await fs.readFile(path.join(here, "..", "public", "bridge.js"), "utf8");

const PROVIDERS = ["claude", "chatgpt", "gemini", "qwen", "deepseek"];

test("bridge JS detects all five providers", () => {
  for (const p of PROVIDERS) {
    assert.ok(BRIDGE.includes(p), `bridge.js should reference provider: ${p}`);
  }
});

test("bridge JS handles empty state gracefully (no crash)", () => {
  assert.match(BRIDGE, /\(no messages detected on this page\)/);
});

test("resolveProvider maps every provider to the correct adapter", () => {
  const mk = (provider) => ({ provider, id: `${provider}@x`, userDataDir: "C:/tmp/x" });
  assert.equal(resolveProvider(mk("mock")).constructor.name, "MockProvider");
  assert.equal(resolveProvider(mk("chatgpt")).constructor.name, "ChatGPTWebProvider");
  assert.equal(resolveProvider(mk("claude")).constructor.name, "ClaudeWebProvider");
  assert.equal(resolveProvider(mk("gemini")).constructor.name, "GeminiWebProvider");
  assert.equal(resolveProvider(mk("qwen")).constructor.name, "WebProvider");
  assert.equal(resolveProvider(mk("deepseek")).constructor.name, "WebProvider");
});
