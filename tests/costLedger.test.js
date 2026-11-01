import { test } from "node:test";
import assert from "node:assert/strict";
import { CostLedger, estimateCost } from "../server/lib/costLedger.js";

test("estimateCost prices known OpenAI models", () => {
  // gpt-4o: $0.0025 / 1K input, $0.01 / 1K output
  const cost = estimateCost("gpt-4o", 1000, 1000);
  assert.ok(Math.abs(cost - (0.0025 + 0.01)) < 1e-6);
});

test("estimateCost handles free/unknown models gracefully", () => {
  assert.equal(estimateCost("kilo-auto/free", 5000, 5000), 0);
  // Unknown model falls back to the generic rate (non-negative).
  const cost = estimateCost("totally-unknown-model", 1000, 500);
  assert.ok(cost > 0);
});

test("CostLedger.record aggregates totals by provider and model", () => {
  const ledger = new CostLedger(null); // no file -> no persistence side effects
  ledger.record({ provider: "openai", model: "gpt-4o", inputTokens: 1000, outputTokens: 1000 });
  ledger.record({ provider: "openai", model: "gpt-4o-mini", inputTokens: 2000, outputTokens: 500 });
  ledger.record({ provider: "anthropic", model: "claude-3-5-haiku-20241022", inputTokens: 500, outputTokens: 200 });

  const st = ledger.status();
  assert.equal(st.totalCalls, 3);
  assert.equal(st.totalInputTokens, 3500);
  assert.equal(st.totalOutputTokens, 1700);
  assert.equal(st.totalTokens, 5200);
  assert.equal(st.byProvider.openai.calls, 2);
  assert.equal(st.byProvider.anthropic.calls, 1);
  assert.ok(st.totalCostUsd > 0);
});

test("CostLedger.record honours explicit cost", () => {
  const ledger = new CostLedger(null);
  ledger.record({ provider: "x", model: "m", inputTokens: 9999, outputTokens: 9999, costUsd: 0.123 });
  const st = ledger.status();
  assert.equal(st.totalCostUsd, 0.123);
});

test("CostLedger.reset clears entries", () => {
  const ledger = new CostLedger(null);
  ledger.record({ provider: "a", model: "b", inputTokens: 10, outputTokens: 10 });
  ledger.reset();
  assert.equal(ledger.status().totalCalls, 0);
  assert.equal(ledger.status().totalCostUsd, 0);
});
