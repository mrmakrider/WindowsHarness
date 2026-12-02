import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteStore } from '../server/lib/sqliteStore.js';
import { CostLedger } from '../server/lib/costLedger.js';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS kv (
     k TEXT PRIMARY KEY,
     v TEXT
   );`,
];

test('SqliteStore in-memory works and runs schema migrations', () => {
  const s = new SqliteStore(null, { migrations: SCHEMA });
  s.exec('INSERT INTO kv (k, v) VALUES (?,?)', ['a', '1']);
  assert.equal(s.get('SELECT v FROM kv WHERE k=?', ['a']).v, '1');
  s.close();
});

test('SqliteStore file-backed persists across close/reopen with WAL mode', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sqlite-store-'));
  const dbPath = join(dir, 'store.db');

  const a = new SqliteStore(dbPath, { migrations: SCHEMA });
  a.exec('INSERT INTO kv (k, v) VALUES (?,?)', ['persist', 'yes']);
  const mode = a.db.prepare('PRAGMA journal_mode').get();
  assert.equal(String(mode.journal_mode).toUpperCase(), 'WAL');
  a.close();

  const b = new SqliteStore(dbPath, { migrations: SCHEMA });
  assert.equal(b.get('SELECT v FROM kv WHERE k=?', ['persist']).v, 'yes');
  b.close();
});

test('CostLedger file-backed persists totals across reopen', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cost-ledger-'));
  const dbPath = join(dir, 'ledger.db');

  const l1 = new CostLedger(dbPath);
  l1.record({ provider: 'openai', model: 'gpt-4o', inputTokens: 1000, outputTokens: 1000 });
  l1.record({ provider: 'anthropic', model: 'claude-3-5-haiku-20241022', inputTokens: 500, outputTokens: 200 });
  l1.store.close();

  const l2 = new CostLedger(dbPath);
  const st = l2.status();
  assert.equal(st.totalCalls, 2);
  assert.equal(st.totalInputTokens, 1500);
  assert.equal(st.totalOutputTokens, 1200);
  assert.ok(st.totalCostUsd > 0);
  l2.reset();
  assert.equal(l2.status().totalCalls, 0);
  l2.store.close();
});

test('CostLedger legacy JSON seed imports only when table is empty', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cost-seed-'));
  const dbPath = join(dir, 'ledger.db');
  const jsonPath = join(dir, 'old.json');
  writeFileSync(
    jsonPath,
    JSON.stringify({
      entries: [
        {
          provider: 'legacy',
          model: 'm',
          inputTokens: 10,
          outputTokens: 10,
          costUsd: 0.01,
          ts: '2025-01-01T00:00:00Z',
        },
      ],
    }),
  );

  const l = new CostLedger(dbPath);
  l.seedFromJsonFile(jsonPath);
  let st = l.status();
  assert.equal(st.totalCalls, 1);
  assert.equal(st.byProvider.legacy.calls, 1);

  // Second call is a no-op (table now non-empty).
  l.seedFromJsonFile(jsonPath);
  st = l.status();
  assert.equal(st.totalCalls, 1);
  l.store.close();
});
