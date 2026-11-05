#!/usr/bin/env node
/**
 * oc-free-probe.mjs — Probe opencode's built-in free gateway models and write
 * a status file (oc-free-status.json) that the resilient LLM chain consumes.
 *
 * If a model answers 200, it is marked "usable" and will be added to the
 * llm-call.js fallback chain automatically. Re-run this periodically to pick
 * up the quota reset.
 *
 * Usage: node scripts/oc-free-probe.mjs
 */
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Project root = parent of scripts/ (absolute, cwd-independent)
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATUS_FILE = path.join(ROOT, 'oc-free-status.json');

const MODELS = [
  'beam-free',
  'big-pickle',
  'crouton-alpha-free',
  'deepseek-v4.1-flash-free',
  'flint-40b-free',
  'glm-5.3-flash-free',
  'mimo-v2.6-flash-free',
  'nemotron-3.5-lightning-free',
  'nemotron-3.5-super-vl-free',
  'pulse-alpha-free',
];

const authPath = path.join(os.homedir(), '.local', 'share', 'opencode', 'auth.json');
let key = '';
try {
  key = JSON.parse(fs.readFileSync(authPath, 'utf-8'))?.opencode?.key || '';
} catch {
  /* no key */
}
if (!key) {
  console.error('opencode gateway key not found in auth.json');
  process.exit(1);
}

const url = 'https://opencode.ai/inference/openai/v1/chat/completions';

async function probe(model) {
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: 'Say just: HI' }], max_tokens: 16 }),
      signal: AbortSignal.timeout(20000),
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 200) return { status: 'usable', http: 200 };
    const err = j?.error?.type || j?.error?.message || JSON.stringify(j).slice(0, 120);
    if (r.status === 429 && /FreeUsageLimit/i.test(String(err))) return { status: 'blocked', http: 429, err };
    return { status: 'error', http: r.status, err };
  } catch (e) {
    return { status: 'error', http: 0, err: e.message };
  }
}

const results = [];
for (const m of MODELS) {
  results.push({ id: m, ...(await probe(m)) });
}

const status = {
  checkedAt: new Date().toISOString(),
  total: MODELS.length,
  usable: results.filter(r => r.status === 'usable').map(r => r.id),
  blocked: results.filter(r => r.status === 'blocked').map(r => r.id),
  errors: results.filter(r => r.status === 'error'),
};

fs.writeFileSync(STATUS_FILE, JSON.stringify(status, null, 2) + '\n');
console.log('=== opencode free-model probe ===');
console.log(`checkedAt: ${status.checkedAt}`);
console.log(`total: ${status.total} | usable: ${status.usable.length} | blocked: ${status.blocked.length} | errors: ${status.errors.length}`);
if (status.usable.length) console.log('USABLE: ' + status.usable.join(', '));
if (status.blocked.length) console.log('BLOCKED: ' + status.blocked.join(', '));
if (status.errors.length) {
  console.log('ERRORS:');
  status.errors.forEach(e => console.log(`  ${e.id}: http=${e.http} ${e.err || ''}`));
}
