import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AutoCompaction,
  estimateContext,
  estimateMessagesTokens,
  estimateTokens,
} from '../server/lib/contextBudget.js';

test('AutoCompaction.parse: parses user inputs and handles unit suffixes', () => {
  assert.equal(AutoCompaction.parse('auto'), 0);
  assert.equal(AutoCompaction.parse('default'), 0);
  assert.equal(AutoCompaction.parse('reset'), 0);
  assert.equal(AutoCompaction.parse('0'), 0);
  assert.equal(AutoCompaction.parse(null), 0);
  assert.equal(AutoCompaction.parse(undefined), 0);

  // Numeric suffixes
  assert.equal(AutoCompaction.parse('64k'), 64000);
  assert.equal(AutoCompaction.parse('120k'), 120000);
  assert.equal(AutoCompaction.parse('1.5m'), 1500000);
  assert.equal(AutoCompaction.parse('50000'), 50000);

  // Error cases: too small (< 1024) or invalid string
  assert.throws(() => AutoCompaction.parse('500'), /too low/);
  assert.throws(() => AutoCompaction.parse('invalid'), /Invalid autocompact value/);
});

test('AutoCompaction.threshold: calculates 80% fallback and respects output reserves', () => {
  // Configured = 0 -> 80% of limit
  assert.equal(AutoCompaction.threshold(0, 100000), 80000);
  assert.equal(AutoCompaction.threshold(0, 128000), 102400);

  // Configured = 50000 with limit 128000
  assert.equal(AutoCompaction.threshold(50000, 128000), 50000);

  // Configured higher than ceiling minus reserve -> capped
  // With limit 100000, max(limit/20, 4096) = 5000, reserve = 5000 -> max allowed = 95000
  assert.equal(AutoCompaction.threshold(98000, 100000, 4096), 95000);
});

test('estimateContext: accurately calculates 4-bucket token breakdown and utilization', () => {
  const messages = [
    { role: 'user', content: 'Hello agent, please review this code.' }, // ~38 chars / 4 = 10 tok
    { role: 'assistant', content: 'Understood. Reviewing now.' }, // ~26 chars / 4 = 7 tok
  ];
  const systemPrompt = 'You are an autonomous AI coding agent.'; // ~39 chars / 4 = 10 tok
  const tools = [{ name: 'read_file', description: 'Reads file content from workspace.' }]; // stringified ~70 chars / 4 = ~18 tok
  const maxLimit = 100000;

  const est = estimateContext(messages, systemPrompt, tools, maxLimit);

  assert.ok(est.messagesTokens > 0);
  assert.ok(est.systemTokens > 0);
  assert.ok(est.toolsTokens > 0);
  assert.equal(est.metaTokens, 256);
  assert.equal(est.total, est.messagesTokens + est.systemTokens + est.toolsTokens + 256);
  assert.equal(est.limit, maxLimit);
  assert.ok(est.utilizationPct >= 0 && est.utilizationPct <= 100);
});

test('estimateMessagesTokens and estimateTokens heuristics calculate correctly', () => {
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens('1234'), 1);
  assert.equal(estimateTokens('12345678'), 2);

  const msgs = [
    { role: 'user', content: '1234' },
    { role: 'assistant', thinking: '12345678', content: '1234' },
  ];
  assert.equal(estimateMessagesTokens(msgs), 4); // 1 + 2 + 1 = 4
});
