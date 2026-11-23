/**
 * costLedger.js — Token usage & cost tracking for LLM calls.
 *
 * Provider/model-agnostic accounting layer. Records every generation
 * (tokens in/out + estimated USD) to a SQLite-backed ledger (WAL journal mode)
 * so usage is available across restarts. Reports totals per provider/model
 * and for a rolling window.
 *
 * Neon P1-3: previously JSON-file backed; migrated to `SqliteStore`. The public
 * API is unchanged: `new CostLedger(file|null, maxEntries)`, `record`, `status`,
 * `reset`. Passing `null` uses an in-memory database (no persistence).
 */
import fs from 'fs';
import path from 'path';
import { SqliteStore } from './sqliteStore.js';

// Per-1K-token prices (USD). Fallbacks give rough per-call estimates
// when a model isn't in the table. [input, output] per 1K tokens.
const MODEL_PRICES = {
  'gpt-4o': [0.0025, 0.01],
  'gpt-4o-mini': [0.00015, 0.0006],
  o1: [0.015, 0.06],
  'o3-mini': [0.0011, 0.0044],
  'claude-3-7-sonnet-20250219': [0.003, 0.015],
  'claude-3-5-sonnet-20241022': [0.003, 0.015],
  'claude-3-5-haiku-20241022': [0.0008, 0.004],
  'gemini-2.5-flash': [0.0003, 0.0025],
  'gemini-2.5-pro': [0.00125, 0.01],
  'deepseek-chat': [0.00014, 0.00028],
  'deepseek-reasoner': [0.00055, 0.00219],
  'deepseek/deepseek-r1:free': [0.0, 0.0],
  'deepseek/deepseek-chat:free': [0.0, 0.0],
  'meta-llama/llama-3.3-70b-instruct:free': [0.0, 0.0],
  'openai-fast': [0.0, 0.0],
  'kilo-auto/free': [0.0, 0.0],
  'qwen2.5-coder:latest': [0.0, 0.0],
  'llama3.3:latest': [0.0, 0.0],
};

const DEFAULT_PRICE = [0.0004, 0.0016]; // generic OpenAI-ish fallback

const MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS entries (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     provider TEXT NOT NULL,
     model TEXT NOT NULL,
     input_tokens INTEGER NOT NULL DEFAULT 0,
     output_tokens INTEGER NOT NULL DEFAULT 0,
     cost_usd REAL NOT NULL DEFAULT 0,
     ts TEXT NOT NULL
   );`,
];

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
   * @param {string|null} [file] SQLite database path (or null for in-memory)
   * @param {number} [maxEntries] cap on retained entries (rolling window)
   */
  constructor(file, maxEntries = 2000) {
    this.maxEntries = maxEntries;
    this.store = new SqliteStore(file, { migrations: MIGRATIONS });
  }

  /**
   * One-time import of a legacy JSON ledger (pre P1-3) into this SQLite store.
   * Only runs when the table is empty and the file exists — safe to call on
   * every boot.
   * @param {string} jsonPath
   */
  seedFromJsonFile(jsonPath) {
    if (!jsonPath) return;
    try {
      if (!fs.existsSync(jsonPath)) return;
      const { count } = this.store.get('SELECT COUNT(*) AS count FROM entries');
      if (count > 0) return;
      const raw = JSON.parse(fs.readFileSync(jsonPath, 'utf-8'));
      if (!Array.isArray(raw.entries)) return;
      const ins = this.store.prepare(
        'INSERT INTO entries (provider, model, input_tokens, output_tokens, cost_usd, ts) VALUES (?,?,?,?,?,?)',
      );
      for (const e of raw.entries) {
        ins.run(
          e.provider || 'unknown',
          e.model || 'unknown',
          e.inputTokens || 0,
          e.outputTokens || 0,
          e.costUsd || 0,
          e.ts || new Date().toISOString(),
        );
      }
    } catch {
      /* ignore */
    }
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
      typeof rec.costUsd === 'number' ? rec.costUsd : estimateCost(rec.model || '', inputTokens, outputTokens);

    const entry = {
      provider: rec.provider || 'unknown',
      model: rec.model || 'unknown',
      inputTokens,
      outputTokens,
      costUsd: Number(costUsd.toFixed(6)),
      ts: rec.ts || new Date().toISOString(),
    };

    this.store.exec(
      'INSERT INTO entries (provider, model, input_tokens, output_tokens, cost_usd, ts) VALUES (?,?,?,?,?,?)',
      [entry.provider, entry.model, entry.inputTokens, entry.outputTokens, entry.costUsd, entry.ts],
    );

    // Rolling window cap: drop oldest rows past maxEntries.
    this.store.exec('DELETE FROM entries WHERE id NOT IN (SELECT id FROM entries ORDER BY id DESC LIMIT ?)', [
      this.maxEntries,
    ]);
    return entry;
  }

  status() {
    const row = this.store.get(
      `SELECT COUNT(*) AS totalCalls,
              COALESCE(SUM(input_tokens),0) AS totalInputTokens,
              COALESCE(SUM(output_tokens),0) AS totalOutputTokens,
              COALESCE(SUM(cost_usd),0) AS totalCostUsd
       FROM entries`,
    );
    const totalInput = row.totalInputTokens;
    const totalOutput = row.totalOutputTokens;
    const totalCost = Number(row.totalCostUsd.toFixed(6));

    const byProvider = {};
    for (const r of this.store.all(
      `SELECT provider, COUNT(*) AS calls,
              SUM(input_tokens) AS inputTokens,
              SUM(output_tokens) AS outputTokens,
              SUM(cost_usd) AS costUsd
       FROM entries GROUP BY provider`,
    )) {
      byProvider[r.provider] = {
        calls: r.calls,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        costUsd: Number(Number(r.costUsd).toFixed(6)),
      };
    }

    const byModel = {};
    for (const r of this.store.all(
      `SELECT provider, model, COUNT(*) AS calls,
              SUM(input_tokens) AS inputTokens,
              SUM(output_tokens) AS outputTokens,
              SUM(cost_usd) AS costUsd
       FROM entries GROUP BY provider, model`,
    )) {
      const key = `${r.provider}:${r.model}`;
      byModel[key] = {
        calls: r.calls,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        costUsd: Number(Number(r.costUsd).toFixed(6)),
      };
    }

    return {
      totalCalls: row.totalCalls,
      totalInputTokens: totalInput,
      totalOutputTokens: totalOutput,
      totalTokens: totalInput + totalOutput,
      totalCostUsd: totalCost,
      byProvider,
      byModel,
    };
  }

  reset() {
    this.store.exec('DELETE FROM entries');
  }
}

export const costLedger = new CostLedger(path.join(process.cwd(), '.harness-data', 'cost-ledger.db'));
// One-time import of the legacy JSON ledger (if present) preserves historical
// usage totals across the P1-3 migration.
costLedger.seedFromJsonFile(path.join(process.cwd(), '.harness-data', 'cost-ledger.json'));
