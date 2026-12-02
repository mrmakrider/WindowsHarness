import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { extractProviderErrorReason, formatMissingOrRetiredModelError, formatProviderHttpError } from '../server/llm/providerErrors.js';
import { sortReasoningEfforts, parseReasoningCatalogEntry } from '../server/llm/catalog.js';
import {
  isContextOverflowError,
  parseReportedContextLimit,
  parseReportedPromptTokens,
  ContextOverflowBudget,
} from '../server/lib/contextOverflow.js';
import {
  parseLlamaPropsContext,
  probeServerContextLimit,
  clearServerContextCache,
  resolveEffectiveContextLimit,
  formatLoweredCompactionNotice,
} from '../server/lib/serverContext.js';
import {
  isFreeRateLimitFailure,
  parseRetryAfterSeconds,
  getRetryDelayMs,
  formatStallMessage,
} from '../server/lib/streamRetry.js';
import { saveAttachmentsToWorkspace, annotatePromptWithSavedAttachments } from '../server/lib/imageWorkspaceNotes.js';
import {
  TRUST_MODE,
  ITEM_STATE,
  collectTrustItems,
  createEmptyTrustRecord,
  getTrustItemState,
  approveTrustItems,
  declineTrustItems,
  forgetTrustItems,
} from '../server/lib/workspaceTrust.js';
import {
  GOAL_STATUS,
  createGoalState,
  parseGoalSlashCommand,
  parseGoalJudgeVerdict,
  applyGoalCheck,
} from '../server/agent/goalJudge.js';
import { normalizeCavemanMode, buildCavemanPrompt } from '../server/agent/cavemanMode.js';
import { ExaSearchBackend, executeWebSearch } from '../server/lib/searchPool.js';
import PersistentAgentMemory from '../server/memory.js';
import { parseNaturalSchedule, computeNextRun, computeNextCronRun } from '../server/lib/automations.js';
import { importChats, exportChats } from '../server/lib/backup.js';

describe('Upstream 4.1 Parity — Provider Errors & OpenRouter Reasoning', () => {
  it('parses RFC 7807 detail and rewrites bare 404/410 model errors', () => {
    assert.equal(
      extractProviderErrorReason(JSON.stringify({ status: 403, title: 'Forbidden', detail: 'Authorization failed' })),
      'Authorization failed',
    );
    assert.equal(extractProviderErrorReason('<html>502 Bad Gateway</html>'), null);

    const err404 = formatProviderHttpError({
      status: 404,
      statusText: 'Not Found',
      body: '404 page not found',
      model: 'nobody/missing-model',
    });
    assert.match(err404, /does not serve "nobody\/missing-model"/);
    assert.match(err404, /Refresh the model list/);

    const err410 = formatMissingOrRetiredModelError({
      status: 410,
      body: JSON.stringify({ status: 410, detail: 'Model retired.' }),
      model: 'meta/llama-3.1',
    });
    assert.match(err410, /Model retired\. Refresh the model list/);
  });

  it('parses OpenRouter reasoning.supported_efforts and sorts known levels low-to-high', () => {
    assert.deepEqual(sortReasoningEfforts(['high', 'none', 'max', 'low', 'medium']), [
      'none',
      'low',
      'medium',
      'high',
      'max',
    ]);
    assert.deepEqual(sortReasoningEfforts(['turbo', 'high', 'low']), ['turbo', 'high', 'low']);

    const parsed = parseReasoningCatalogEntry({
      id: 'gemini-4-neon',
      reasoning: { supported_efforts: ['xhigh', 'high', 'medium', 'low'], default_effort: 'high' },
    });
    assert.deepEqual(parsed.supportedEfforts, ['low', 'medium', 'high', 'xhigh']);
    assert.equal(parsed.defaultEffort, 'high');
    assert.equal(parsed.reasoning, true);
  });
});

describe('Upstream 4.1 Parity — Context Overflow & Self-Hosted /props', () => {
  it('detects context overflow vs rate limits and learns limit + scale', () => {
    assert.equal(isContextOverflowError('Too many tokens per minute rate limit'), false);
    const err = 'This model maximum context length is 16384 tokens. However, you requested 22000 tokens.';
    assert.equal(isContextOverflowError(err), true);
    assert.equal(parseReportedContextLimit(err), 16384);
    assert.equal(parseReportedPromptTokens(err), 22000);

    const budget = new ContextOverflowBudget(128000);
    assert.equal(budget.recover(err, 11000, 'custom|qwen'), true);
    assert.equal(budget.limit, 16384);
    assert.equal(budget.learnedLimit, 16384);
    assert.equal(budget.estimateScale, 2);
    assert.equal(budget.scaledThreshold(10000), 5000);
    assert.equal(budget.recover(err, 11000, 'custom|qwen'), true);
    assert.equal(budget.recover(err, 11000, 'custom|qwen'), false); // capped at MAX_OVERFLOW_RECOVERIES=2
  });

  it('probes llama.cpp /props with cache and resolves lowered window notice', async () => {
    clearServerContextCache();
    assert.equal(parseLlamaPropsContext({ default_generation_settings: { n_ctx: 32768 }, total_slots: 2 }), 32768);

    let calls = 0;
    const fakeFetch = async () => {
      calls++;
      return { ok: true, json: async () => ({ default_generation_settings: { n_ctx: 24576 } }) };
    };
    const l1 = await probeServerContextLimit('http://127.0.0.1:8080/v1', { fetchImpl: fakeFetch });
    const l2 = await probeServerContextLimit('http://127.0.0.1:8080/v1', { fetchImpl: fakeFetch });
    assert.equal(l1, 24576);
    assert.equal(l2, 24576);
    assert.equal(calls, 1); // cached

    assert.equal(resolveEffectiveContextLimit({ configured: 128000, serverLimit: 24576, learnedLimit: 32768 }), 24576);
    const notice = formatLoweredCompactionNotice({
      configuredThreshold: 80000,
      effectiveThreshold: 20000,
      contextLimit: 24576,
    });
    assert.match(notice, /24,576 tokens/);
  });
});

describe('Upstream 4.1 Parity — Free-Model Retry & Named Stall Messages', () => {
  it('uses longer backoff for free-model throttling and names stalled model', () => {
    assert.equal(isFreeRateLimitFailure({ status: 429, providerId: 'harness', model: 'kilo-auto/free' }), true);
    assert.equal(isFreeRateLimitFailure({ status: 429, providerId: 'openai', model: 'gpt-4o' }), false);
    assert.equal(parseRetryAfterSeconds('Temporarily limited. Try again in 14 seconds.'), 14);
    assert.equal(getRetryDelayMs({ attempt: 1, isFreeRate: true, retryAfterSeconds: 14 }), 14000);
    assert.equal(getRetryDelayMs({ attempt: 6, isFreeRate: true }), 20000);

    const stall = formatStallMessage({ timeoutSec: 90, model: 'deepseek-chat', providerName: 'OpenRouter' });
    assert.match(stall, /"deepseek-chat" \(OpenRouter\) sent nothing for 90s/);
    assert.match(stall, /never counts/);
  });
});

describe('Upstream 4.1 Parity — Code Image Attachments & Workspace Trust', () => {
  it('saves Code attachments into .harness/attachments and annotates model prompt only', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-att-'));
    try {
      const tinyPng = 'data:image/png;base64,' + Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64');
      const saved = saveAttachmentsToWorkspace(tmp, [{ name: 'screen.png', dataUrl: tinyPng }]);
      assert.equal(saved.length, 1);
      assert.ok(fs.existsSync(saved[0].absPath));
      assert.match(saved[0].relPath, /^\.harness\/attachments\/screen_/);
      const annotated = annotatePromptWithSavedAttachments('Read this UI', saved);
      assert.match(annotated, /Read this UI/);
      assert.match(annotated, /\.harness\/attachments\/screen_/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('tracks workspace trust per item without invalidating untouched servers', () => {
    const itemsA = collectTrustItems({
      servers: [
        { name: 'fs', type: 'stdio', command: 'npx', args: ['fs'] },
        { name: 'git', type: 'stdio', command: 'npx', args: ['git'] },
      ],
    });
    let rec = createEmptyTrustRecord(TRUST_MODE.ASK_CHANGES);
    rec = approveTrustItems(rec, itemsA);
    assert.equal(getTrustItemState(itemsA[0], rec), ITEM_STATE.APPROVED);

    // Modify only 'git' server; 'fs' remains APPROVED while 'git' becomes CHANGED
    const itemsB = collectTrustItems({
      servers: [
        { name: 'fs', type: 'stdio', command: 'npx', args: ['fs'] },
        { name: 'git', type: 'stdio', command: 'npx', args: ['git-v2'] },
      ],
    });
    assert.equal(getTrustItemState(itemsB[0], rec), ITEM_STATE.APPROVED);
    assert.equal(getTrustItemState(itemsB[1], rec), ITEM_STATE.CHANGED);

    rec = declineTrustItems(rec, [itemsB[1]]);
    assert.equal(getTrustItemState(itemsB[1], rec), ITEM_STATE.DECLINED);
    rec = forgetTrustItems(rec, [itemsB[1].key]);
    assert.equal(getTrustItemState(itemsB[1], rec), ITEM_STATE.NEW);
  });
});

describe('Upstream 4.1 Parity — Goal Mode & Caveman Mode', () => {
  it('parses /goal flags and evaluates judge verdicts + checkCommand gate', () => {
    const parsed = parseGoalSlashCommand('/goal Build auth tests --turns=12 --check="npm test" --improve');
    assert.equal(parsed.text, 'Build auth tests');
    assert.equal(parsed.turnLimit, 12);
    assert.equal(parsed.checkCommand, 'npm test');
    assert.equal(parsed.keepImproving, true);

    let state = createGoalState({
      goalText: parsed.text,
      turnLimit: parsed.turnLimit,
      checkCommand: parsed.checkCommand,
      keepImproving: parsed.keepImproving,
    });
    const verdict = parseGoalJudgeVerdict(
      '```json\n{"outcome":"MET","changed":"Added tests","reason":"Looks good","next":"","parts":[{"name":"Unit tests","done":true}]}\n```',
    );
    // Failing checkCommand must force CONTINUE even if judge said MET
    state = applyGoalCheck(state, verdict, { checkCommandPassed: false, turnNumber: 1 });
    assert.equal(state.status, GOAL_STATUS.ACTIVE);
    assert.equal(state.parts[0].done, true);

    // Passing checkCommand with keepImproving transitions to IMPROVING
    state = applyGoalCheck(state, verdict, { checkCommandPassed: true, turnNumber: 2 });
    assert.equal(state.status, GOAL_STATUS.IMPROVING);
    assert.equal(state.reachedAtTurn, 2);
  });

  it('normalizes and builds caveman prompts', () => {
    assert.equal(normalizeCavemanMode('ULTRA'), 'ultra');
    assert.equal(normalizeCavemanMode('unknown'), 'off');
    assert.equal(buildCavemanPrompt('off'), '');
    assert.match(buildCavemanPrompt('full'), /CAVEMAN MODE \(FULL\)/);
  });
});

describe('Upstream 4.1 Parity — Exa Search, Memory Folders/World-Book, Automations & Backup', () => {
  it('parses Exa search results and supports auto multi-provider fallthrough', async () => {
    const prevFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      if (String(url).includes('api.exa.ai/search')) {
        const body = JSON.parse(init.body);
        assert.equal(body.type, 'auto');
        assert.equal(init.headers['x-api-key'], 'exa-test-key');
        return {
          ok: true,
          json: async () => ({
            results: [
              {
                title: 'Exa Doc',
                url: 'https://exa.ai/docs',
                highlights: ['Semantic search by meaning.'],
                publishedDate: '2026-11-20T00:00:00Z',
              },
            ],
          }),
        };
      }
      throw new Error(`Unexpected fetch ${url}`);
    };
    try {
      const exa = new ExaSearchBackend('exa-test-key');
      const res = await exa.search({ query: 'semantic search', count: 5, country: 'us' });
      assert.equal(res.results.length, 1);
      assert.equal(res.results[0].snippet, 'Semantic search by meaning.');

      const autoRes = await executeWebSearch(
        { query: 'semantic search' },
        { getSettings: () => ({ webSearchProvider: 'auto', searchKeys: { exa: ['exa-test-key'] } }) },
      );
      assert.equal(autoRes.via, 'Exa Search API');
      assert.equal(autoRes.results[0].url, 'https://exa.ai/docs');
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('enforces memory folders, world-book triggers, and builds MemoryGraph', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-mem-'));
    try {
      const mem = new PersistentAgentMemory(tmp);
      mem.createFolder('lore', []);
      mem.add({
        content: 'Dragon lore secret vault in northern spire',
        folder: 'lore',
        keywords: ['dragon', 'spire'],
        onlyWhenTriggered: true,
      });
      mem.add({
        content: 'Always use strict TypeScript',
        folder: 'decision',
        pinned: true,
      });

      // Without trigger word, world-book memory stays out when respectWorldBook=true
      const withoutTrigger = mem.recall('northern vault conventions', { respectWorldBook: true });
      assert.equal(withoutTrigger.results.some(r => r.content.includes('Dragon lore')), false);
      assert.equal(withoutTrigger.results.some(r => r.content.includes('TypeScript')), true);

      // With trigger word, world-book memory activates and ranks high
      const withTrigger = mem.recall('tell me about the dragon', { respectWorldBook: true });
      assert.equal(withTrigger.results.some(r => r.content.includes('Dragon lore')), true);

      // Graph links shared keywords/topics
      mem.add({ content: 'Dragon scales resist fire', folder: 'lore', keywords: ['dragon'] });
      const graph = mem.buildGraph();
      assert.ok(graph.hubs.length >= 2);
      assert.ok(graph.links.some(l => l.why === 'keyword'));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('parses natural-language schedules and computes cron/hourly runs', () => {
    const weekdays = parseNaturalSchedule('every weekday at 9am');
    assert.equal(weekdays.kind, 'cron');
    assert.equal(weekdays.cron, '0 9 * * 1-5');
    assert.ok(computeNextCronRun(weekdays.cron, Date.now()) > Date.now());

    const hourly = parseNaturalSchedule('every 3 hours');
    assert.equal(hourly.kind, 'hourly');
    assert.ok(computeNextRun(hourly, 1000) === 1000 + 3 * 3600_000);
  });

  it('supports selective chat backup import with skip and keep_both modes', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-bak-'));
    try {
      const initial = {
        schema: 'windows-harness/backup',
        version: 1,
        kind: 'chat',
        sessions: [{ id: 's1', title: 'First', messages: [] }],
      };
      assert.equal(importChats(tmp, initial, { mode: 'replace' }).imported, 1);

      const incoming = {
        schema: 'windows-harness/backup',
        version: 1,
        kind: 'chat',
        sessions: [
          { id: 's1', title: 'First Updated', messages: [{ role: 'user', content: 'hi' }] },
          { id: 's2', title: 'Second', messages: [] },
        ],
      };
      const skipRes = importChats(tmp, incoming, { mode: 'skip' });
      assert.equal(skipRes.imported, 1);
      assert.equal(skipRes.skipped, 1);

      const keepBothRes = importChats(tmp, incoming, { mode: 'keep_both', selectedIds: ['s1'] });
      assert.equal(keepBothRes.imported, 1);
      const exported = exportChats(tmp);
      assert.equal(exported.sessions.length, 3);
      assert.ok(exported.sessions.some(s => s.title === 'First Updated (copy)'));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
