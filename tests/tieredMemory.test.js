import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import os from 'os';
import {
  TieredSessionMemory,
  extractiveSummarizer,
  summaryToBlock,
  getTieredMemory,
} from '../server/lib/tieredMemory.js';
import { estimateMessagesTokens } from '../server/lib/contextBudget.js';

/** Build a synthetic conversation with rich durable facts + decisions. */
function makeConversation(turns = 20, fillerTokens = 200) {
  const messages = [];
  const filler = 'x '.repeat(fillerTokens);
  for (let i = 0; i < turns; i++) {
    messages.push({
      role: 'user',
      content: `Question ${i}: ${filler} What should we do about the budget? Should we expand now?`,
    });
    messages.push({
      role: 'assistant',
      content: `Answer ${i}: ${filler} We decided to use the North project for this and it always uses the default path. The budget was approved yesterday.`,
      thinking: `thinking ${i} ${filler}`,
    });
    if (i % 3 === 0) {
      messages.push({ role: 'tool', toolName: 'shell', content: `tool output ${i} ${filler}` });
    }
  }
  return messages;
}

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'tiered-test-'));
}

test('ingest archives messages losslessly and dedupes idempotently', () => {
  const mem = new TieredSessionMemory({ sessionId: 't1', dataDir: tmpDir() });
  const conv = makeConversation(3, 10);
  const added1 = mem.ingest(conv);
  const added2 = mem.ingest([...conv]);
  assert.strictEqual(added1, conv.length);
  assert.strictEqual(added2, 0);
  assert.strictEqual(mem.archive.length, conv.length);
});

test('buildResident returns unchanged messages under the soft threshold', async () => {
  const mem = new TieredSessionMemory({ sessionId: 't2', dataDir: tmpDir(), softLimit: 100000 });
  const conv = makeConversation(3, 10);
  const { messages, compacted } = await mem.buildResident(conv);
  assert.strictEqual(compacted, false);
  assert.deepStrictEqual(messages, conv);
});

test('auto-compacts when over soft threshold, preserves subject, keeps archive lossless', async () => {
  const dir = tmpDir();
  const mem = new TieredSessionMemory({ sessionId: 't3', dataDir: dir, softLimit: 2500, recentTokenBudget: 1000 });

  // Force a conversation that clearly exceeds the small soft limit.
  const big = makeConversation(14, 200);
  assert.ok(estimateMessagesTokens(big) > mem.softLimit);

  mem.ingest(big);
  const { messages, compacted, compaction } = await mem.buildResident(big);

  assert.strictEqual(compacted, true);
  assert.ok(compaction);
  assert.ok(compaction.mergedSummary);
  assert.ok(messages.length < big.length, 'resident should shrink');

  // Subject preservation: durable facts/decisions survive in the resident view.
  const residentText = messages.map(m => m.content || '').join('\n');
  assert.match(residentText, /North/i);
  assert.match(residentText, /decided to use/i);

  // Lossless cold archive: full conversation still present verbatim.
  assert.strictEqual(mem.archive.length, big.length);
  const archiveText = mem.archive.map(m => m.content || '').join('\n');
  assert.match(archiveText, /Question 11/);
  assert.match(archiveText, /Question 0/);

  // Warm epochs + fact ledger populated.
  assert.ok(mem.epochs.length >= 1);
  assert.ok(mem.facts.length >= 1, 'expected durable facts in ledger');
});

test('fact ledger dedupes and recallFacts finds relevant facts', async () => {
  const mem = new TieredSessionMemory({ sessionId: 't4', dataDir: tmpDir() });
  const n1 = mem.addFacts(['The North project always uses the default path.', 'We decided to use North.']);
  const n2 = mem.addFacts(['The North project always uses the default path.']);
  assert.strictEqual(n1, 2);
  assert.strictEqual(n2, 0);
  const hits = mem.recallFacts('north project default path', { limit: 5 });
  assert.ok(hits.includes('The North project always uses the default path.'));
});

test('extractiveSummarizer returns structured fields', () => {
  const conv = makeConversation(4, 15);
  const summary = extractiveSummarizer(conv);
  assert.ok(Array.isArray(summary.narrative));
  assert.ok(Array.isArray(summary.facts));
  assert.ok(Array.isArray(summary.decisions));
  assert.ok(Array.isArray(summary.openItems));
  const block = summaryToBlock(summary);
  assert.match(block, /NARRATIVE:/);
});

test('persistence: a new instance reloads archive, epochs, and facts', async () => {
  const dir = tmpDir();
  const mem1 = new TieredSessionMemory({ sessionId: 'tx5', dataDir: dir, softLimit: 2500, recentTokenBudget: 1000 });
  const conv = makeConversation(14, 200);
  mem1.ingest(conv);
  await mem1.buildResident(conv);
  mem1.save();

  const mem2 = new TieredSessionMemory({ sessionId: 'tx5', dataDir: dir });
  assert.strictEqual(mem2.archive.length, conv.length);
  assert.ok(mem2.epochs.length >= 1);
  assert.ok(mem2.facts.length >= 1);
});

test('getTieredMemory returns a cached instance per session', () => {
  const dir = tmpDir();
  const a = getTieredMemory({ sessionId: 'cache1', dataDir: dir });
  const b = getTieredMemory({ sessionId: 'cache1', dataDir: dir });
  const c = getTieredMemory({ sessionId: 'cache2', dataDir: dir });
  assert.strictEqual(a, b);
  assert.notStrictEqual(a, c);
});

test('hard limit is never exceeded after compaction', async () => {
  const dir = tmpDir();
  const mem = new TieredSessionMemory({
    sessionId: 't6',
    dataDir: dir,
    softLimit: 4000,
    hardLimit: 8000,
    recentTokenBudget: 1200,
  });
  const conv = makeConversation(18, 200);
  mem.ingest(conv);
  const { messages } = await mem.buildResident(conv);
  const tokens = estimateMessagesTokens(messages);
  assert.ok(tokens <= 4000, `resident tokens ${tokens} should be <= hardLimit 4000`);
});
