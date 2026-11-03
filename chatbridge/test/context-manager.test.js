import { test } from "node:test";
import assert from "node:assert/strict";
import { buildContinueContext, estimateTokens, fallbackSummary } from "../src/context-manager.js";

function turn(role, content) {
  return { role, content };
}

test("estimateTokens ~ 4 chars/token", () => {
  assert.equal(estimateTokens(""), 0);
  assert.equal(estimateTokens("abcd"), 1);
});

test("small history fits entirely — no summary, no loss", async () => {
  const history = [
    turn("user", "Hello"),
    turn("assistant", "Hi there!"),
  ];
  const ctx = await buildContinueContext({ history, windowTokens: 200000 });
  assert.equal(ctx.fitsInWindow, true);
  assert.equal(ctx.summarizedCount, 0);
  assert.equal(ctx.pinnedCount, 2);
});

test("large history compresses older turns but pins recent ones", async () => {
  const history = [];
  for (let i = 0; i < 500; i++) {
    history.push(turn(i % 2 === 0 ? "user" : "assistant", "x".repeat(2000)));
  }
  const ctx = await buildContinueContext({
    history,
    windowTokens: 20000,
    reserveForCompletion: 2000,
    recentTurns: 10,
  });
  assert.ok(ctx.summarizedCount > 0, "older turns should be summarized");
  assert.ok(ctx.pinnedCount > 0, "recent turns should be pinned");
  assert.ok(ctx.usedTokens <= 20000 - 2000, "must respect budget");
  assert.match(ctx.resumeBlock, /CONTINUING A PREVIOUS CONVERSATION/);
});

test("existing summary is folded in and never lost", async () => {
  const history = [turn("user", "Introduction"), turn("assistant", "Fine.")];
  const ctx = await buildContinueContext({
    history,
    windowTokens: 1000,
    reserveForCompletion: 100,
    recentTurns: 1,
    existingSummary: "EARLIER: we discussed A, B.",
  });
  assert.match(ctx.summaryText, /EARLIER/);
});

test("custom summarize callback is used", async () => {
  let called = false;
  const history = Array.from({ length: 20 }, (_, i) => turn(i % 2 ? "assistant" : "user", "y".repeat(300)));
  const ctx = await buildContinueContext({
    history,
    windowTokens: 2000,
    reserveForCompletion: 200,
    summarize: async (older) => {
      called = true;
      return `[summarized ${older.length} turns]`;
    },
  });
  assert.equal(called, true);
  assert.match(ctx.summaryText, /summarized/);
});

test("fallbackSummary retains role + truncated content", () => {
  const s = fallbackSummary([turn("user", "Very long message ".repeat(50))]);
  assert.match(s, /User: Very long message/);
  assert.ok(s.includes("…"));
});

test("fallbackSummary tolerates malformed turns (ChatGPT hardened)", () => {
  const s = fallbackSummary([
    { role: "user", content: "A" },
    { role: "system", content: null },
    { content: "no-role" },
    null,
    { role: "user", content: "" },
  ]);
  assert.ok(s.includes("User: A"));
  assert.ok(s.includes("Unknown: no-role"));
  assert.ok(!s.includes("system"));
});
