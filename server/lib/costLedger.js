/**
 * costLedger.js — Token usage & cost tracking for LLM calls.
 *
 * Provider/model-agnostic accounting layer. Records every generation
 * (tokens in/out + estimated USD) to a JSON ledger that is persisted so
 * usage is available across restarts. Reports totals per provider/model
 * and for a rolling window.
 */

import fs from "fs";
import path from "path";

// Per-1K-token prices (USD). Fallbacks give rough per-call estimates
// when a model isn't in the table. [input, output] per 1K tokens.
const MODEL_PRICES = {
  "gpt-4o": [0.0025, 0.01],
  "gpt-4o-mini": [0.00015, 0.0006],
  "o1": [0.015, 0.06],
  "o3-mini": [0.0011, 0.0044],
  "claude-3-7-sonnet-20250219": [0.003, 0.015],
  "claude-3-5-sonnet-20241022": [0.003, 0.015],
  "claude-3-5-haiku-20241022": [0.0008, 0.004],
  "gemini-2.5-flash": [0.0003, 0.0025],
  "gemini-2.5-pro": [0.00125, 0.01],
  "deepseek-chat": [0.00014, 0.00028],
  "deepseek-reasoner": [0.00055, 0.00219],
  "deepseek/deepseek-r1:free": [0.0, 0.0],
  "deepseek/deepseek-chat:free": [0.0, 0.0],
  "meta-llama/llama-3.3-70b-instruct:free": [0.0, 0.0],
  "openai-fast": [0.0, 0.0],
  "kilo-auto/free": [0.0, 0.0],
  "qwen2.5-coder:latest": [0.0, 0.0],
  "llama3.3:latest": [0.0, 0.0]
};

const DEFAULT_PRICE = [0.0004, 0.0016]; // generic OpenAI-ish fallback

/**
 * Estimate USD cost for a model + token counts.
 * @param {string} model
 * @param {number} inputTokens
 * @param {number} outputTokens
 * @returns {number} estimated cost in USD
 */
export function estimateCost(model, inputTokens, outputTokens) {
  const [pIn, pOut] = MODEL_PRICES[model] || DEFAULT_PRICE;
  return (inputTokens / 1000) * pIn + (outputTokens / 1000) * pOut;
}

export class CostLedger {
  /**
   * @param {string} [file] path to ledger JSON
   * @param {number} [maxEntries] cap on retained entries (rolling window)
   */
  constructor(file, maxEntries = 2000) {
    this.file = file || null;
    this.maxEntries = maxEntries;
    this.entries = [];
    if (this.file) this.load();
  }

  load() {
    try {
      if (this.file && fs.existsSync(this.file)) {
        const raw = JSON.parse(fs.readFileSync(this.file, "utf-8"));
        if (Array.isArray(raw.entries)) this.entries = raw.entries;
      }
    } catch (e) {}
  }

  persist() {
    if (!this.file) return;
    try {
      fs.writeFileSync(this.file, JSON.stringify({ entries: this.entries }, null, 2), "utf-8");
    } catch (e) {}
  }

  /**
   * Record a generation.
   * @param {object} rec
   * @param {string} rec.provider
   * @param {string} rec.model
   * @param {number} [rec.inputTokens]
   * @param {number} [rec.outputTokens]
   * @param {number} [rec.costUsd] explicit cost (overrides estimate)
   */
  record(rec) {
    const inputTokens = rec.inputTokens || 0;
    const outputTokens = rec.outputTokens || 0;
    const costUsd =
      typeof rec.costUsd === "number"
        ? rec.costUsd
        : estimateCost(rec.model || "", inputTokens, outputTokens);

    const entry = {
      provider: rec.provider || "unknown",
      model: rec.model || "unknown",
      inputTokens,
      outputTokens,
      costUsd: Number(costUsd.toFixed(6)),
      ts: rec.ts || new Date().toISOString()
    };
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries = this.entries.slice(-this.maxEntries);
    }
    this.persist();
    return entry;
  }

  status() {
    let totalInput = 0;
    let totalOutput = 0;
    let totalCost = 0;
    const byProvider = {};
    const byModel = {};

    for (const e of this.entries) {
      totalInput += e.inputTokens;
      totalOutput += e.outputTokens;
      totalCost += e.costUsd;
      byProvider[e.provider] = byProvider[e.provider] || { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
      byProvider[e.provider].calls += 1;
      byProvider[e.provider].inputTokens += e.inputTokens;
      byProvider[e.provider].outputTokens += e.outputTokens;
      byProvider[e.provider].costUsd += e.costUsd;

      const key = `${e.provider}:${e.model}`;
      byModel[key] = byModel[key] || { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
      byModel[key].calls += 1;
      byModel[key].inputTokens += e.inputTokens;
      byModel[key].outputTokens += e.outputTokens;
      byModel[key].costUsd += e.costUsd;
    }

    return {
      totalCalls: this.entries.length,
      totalInputTokens: totalInput,
      totalOutputTokens: totalOutput,
      totalTokens: totalInput + totalOutput,
      totalCostUsd: Number(totalCost.toFixed(6)),
      byProvider: Object.fromEntries(
        Object.entries(byProvider).map(([k, v]) => [k, { ...v, costUsd: Number(v.costUsd.toFixed(6)) }])
      ),
      byModel: Object.fromEntries(
        Object.entries(byModel).map(([k, v]) => [k, { ...v, costUsd: Number(v.costUsd.toFixed(6)) }])
      )
    };
  }

  reset() {
    this.entries = [];
    this.persist();
  }
}

export const costLedger = new CostLedger(path.join(process.cwd(), ".harness-data", "cost-ledger.json"));
