import test from 'node:test';
import assert from 'node:assert/strict';

import { RunRecovery } from '../server/lib/runRecovery.js';
import { SearchKeyPool, BraveSearchBackend, TavilySearchBackend, executeWebSearch } from '../server/lib/searchPool.js';

test('RunRecovery: resolvePrompt priorities, fallbacks, and length capping', () => {
  // Built-in fallback
  assert.equal(RunRecovery.resolvePrompt(null, ''), RunRecovery.CONTINUE_PROMPT);
  assert.equal(RunRecovery.resolvePrompt('   ', ' \n\t '), RunRecovery.CONTINUE_PROMPT);

  // App-level fallback wins when chat prompt is blank
  assert.equal(RunRecovery.resolvePrompt(null, 'Custom App Resume Prompt'), 'Custom App Resume Prompt');
  assert.equal(RunRecovery.resolvePrompt('', 'Custom App Resume Prompt'), 'Custom App Resume Prompt');

  // Chat-level prompt wins over app-level
  assert.equal(
    RunRecovery.resolvePrompt('Specific Chat Resume Prompt', 'Custom App Resume Prompt'),
    'Specific Chat Resume Prompt',
  );

  // Capped at 2000 characters
  const longText = 'x'.repeat(2500);
  const resolved = RunRecovery.resolvePrompt(longText, '');
  assert.equal(resolved.length, 2000);
});

test('RunRecovery: customPrompt and internal continuation detection', () => {
  assert.equal(RunRecovery.customPrompt('', 'fallback'), null);
  assert.equal(RunRecovery.customPrompt('fallback', 'fallback'), null);
  assert.equal(RunRecovery.customPrompt('  fallback  ', 'fallback'), null);
  assert.equal(RunRecovery.customPrompt('new prompt', 'fallback'), 'new prompt');

  assert.equal(RunRecovery.isInternalChatContinuation('internal-chat-continuation-123'), true);
  assert.equal(RunRecovery.isInternalChatContinuation('user-message-456'), false);
  assert.equal(RunRecovery.isInternalChatContinuation(null), false);
});

test('SearchKeyPool: key normalization, round-robin, and failover', async () => {
  // 1. Normalization from string list
  const pool = new SearchKeyPool('key_1, key_2\nkey_3', 'test');
  assert.equal(pool.hasKeys(), true);
  assert.deepEqual(pool.keys, ['key_1', 'key_2', 'key_3']);

  // 2. Round-robin rotation
  const k1 = pool.getNextKey();
  const k2 = pool.getNextKey();
  const k3 = pool.getNextKey();
  const k4 = pool.getNextKey();
  assert.equal(k1, 'key_1');
  assert.equal(k2, 'key_2');
  assert.equal(k3, 'key_3');
  assert.equal(k4, 'key_1'); // wrapped around

  // 3. Automatic failover
  pool.currentIndex = 0;
  let attempts = 0;
  const result = await pool.withFailover(async key => {
    attempts++;
    if (key === 'key_1') {
      const err = new Error('HTTP 429 Rate Limit');
      err.status = 429;
      throw err;
    }
    return `Success with ${key}`;
  });

  assert.equal(result, 'Success with key_2');
  assert.equal(attempts, 2);
  assert.equal(pool.isKeyInCooldown('key_1'), true);
});

test('BraveSearchBackend & TavilySearchBackend: API execution with headers and body', async () => {
  const origFetch = globalThis.fetch;
  try {
    // 1. Brave Search mock
    globalThis.fetch = async (url, options) => {
      assert.ok(url.includes('api.search.brave.com'));
      assert.equal(options.headers['X-Subscription-Token'], 'brave-secret-key');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          web: {
            results: [
              {
                title: 'Brave Docs',
                url: 'https://brave.com/docs',
                description: 'Search documentation for developers',
                age: '2 days ago',
              },
            ],
          },
        }),
      };
    };

    const brave = new BraveSearchBackend(['brave-secret-key']);
    const braveRes = await brave.search({ query: 'brave docs', count: 5 });
    assert.equal(braveRes.via, 'Brave Search API');
    assert.equal(braveRes.results.length, 1);
    assert.equal(braveRes.results[0].title, 'Brave Docs');
    assert.equal(braveRes.results[0].url, 'https://brave.com/docs');

    // 2. Tavily Search mock
    globalThis.fetch = async (url, options) => {
      assert.ok(url.includes('api.tavily.com'));
      assert.equal(options.headers['Authorization'], 'Bearer tavily-secret-key');
      const body = JSON.parse(options.body);
      assert.equal(body.query, 'tavily docs');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          results: [
            {
              title: 'Tavily Research',
              url: 'https://tavily.com/research',
              content: 'AI research engine summary',
              published_date: '2026-11-01T00:00:00Z',
            },
          ],
        }),
      };
    };

    const tavily = new TavilySearchBackend(['tavily-secret-key']);
    const tavilyRes = await tavily.search({ query: 'tavily docs', count: 5 });
    assert.equal(tavilyRes.via, 'Tavily Search API');
    assert.equal(tavilyRes.results.length, 1);
    assert.equal(tavilyRes.results[0].title, 'Tavily Research');
    assert.equal(tavilyRes.results[0].date, '2026-11-01');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('executeWebSearch: handles keyless search and failover fallback', async () => {
  const origFetch = globalThis.fetch;
  try {
    // Mock keyless DuckDuckGo HTML
    globalThis.fetch = async url => {
      if (url.includes('duckduckgo.com')) {
        const fakeHtml = `
          <a class="result__a" href="/l/?uddg=https%3A%2F%2Fexample.com%2Fpage">Example Title</a>
          <a class="result__snippet" href="/l/?uddg=https%3A%2F%2Fexample.com%2Fpage">Example Snippet Content</a>
        `;
        return {
          ok: true,
          status: 200,
          text: async () => fakeHtml,
        };
      }
      return { ok: false, status: 500, text: async () => '' };
    };

    // 1. Keyless configuration
    const mockConfigKeyless = {
      getSettings: () => ({
        webSearchProvider: 'keyless',
      }),
    };

    const resKeyless = await executeWebSearch({ query: 'test query' }, mockConfigKeyless);
    assert.equal(resKeyless.query, 'test query');
    assert.ok(resKeyless.results.length > 0);
    assert.equal(resKeyless.results[0].title, 'Example Title');
    assert.equal(resKeyless.results[0].url, 'https://example.com/page');

    // 2. Brave API with failing key -> automatic fallback to keyless
    globalThis.fetch = async url => {
      if (url.includes('api.search.brave.com')) {
        return {
          ok: false,
          status: 401,
          json: async () => ({ error: 'Invalid token' }),
        };
      }
      if (url.includes('duckduckgo.com')) {
        const fakeHtml = `
          <a class="result__a" href="/l/?uddg=https%3A%2F%2Ffallback.org">Fallback Title</a>
          <a class="result__snippet" href="/l/?uddg=https%3A%2F%2Ffallback.org">Fallback Snippet Content</a>
        `;
        return {
          ok: true,
          status: 200,
          text: async () => fakeHtml,
        };
      }
      return { ok: false, status: 500, text: async () => '' };
    };

    const mockConfigFailingBrave = {
      getSettings: () => ({
        webSearchProvider: 'brave',
        searchKeys: {
          brave: ['bad-key'],
        },
      }),
    };

    const resFallback = await executeWebSearch({ query: 'test query' }, mockConfigFailingBrave);
    assert.ok(resFallback.results.length > 0);
    assert.equal(resFallback.results[0].title, 'Fallback Title');
    assert.ok(resFallback.via.includes('(fallback)'));
    assert.ok(resFallback.note.includes('Brave Search API failed'));
  } finally {
    globalThis.fetch = origFetch;
  }
});
