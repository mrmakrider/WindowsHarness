import test from 'node:test';
import assert from 'node:assert/strict';
import { OpenAiCompatProvider } from '../server/llm/providers.js';

function makeFetchStub(res) {
  return async () => res;
}

function makeRes(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    body: {
      getReader: () => {
        throw new Error('should not be read on error');
      },
    },
  };
}

const OPENROUTER_CONFIG = {
  id: 'openrouter',
  name: 'OpenRouter',
  type: 'OPENAI_COMPAT',
  baseUrl: 'https://openrouter.ai/api/v1',
  apiKey: '',
  defaultModel: 'deepseek/deepseek-r1:free',
};

test('OpenRouter 403 agentic-harness gate produces an actionable error', async () => {
  const originalFetch = global.fetch;
  global.fetch = makeFetchStub(
    makeRes(403, {
      error: {
        message:
          'thinkingmachines/inkling:free is only available on agentic harnesses. ' +
          'Try plugging it into a coding agent or productivity app listed on https://openrouter.ai/apps',
        code: 403,
      },
    }),
  );

  try {
    const provider = new OpenAiCompatProvider();
    await assert.rejects(
      provider.streamChat(
        {
          config: OPENROUTER_CONFIG,
          systemPrompt: '',
          messages: [{ role: 'user', content: 'hi' }],
          tools: [],
          options: { model: 'thinkingmachines/inkling:free' },
        },
        () => {},
      ),
      err => {
        assert.match(err.message, /OpenRouter rejected "thinkingmachines\/inkling:free"/);
        assert.match(err.message, /agentic/);
        assert.match(err.message, /openrouter\.ai\/apps/);
        assert.match(err.message, /deepseek\/deepseek-r1:free/);
        return true;
      },
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test('OpenRouter non-gate errors still pass through with the raw provider message', async () => {
  const originalFetch = global.fetch;
  global.fetch = makeFetchStub(
    makeRes(400, {
      error: { message: 'unsupported parameter: nonsense_field' },
    }),
  );

  try {
    const provider = new OpenAiCompatProvider();
    await assert.rejects(
      provider.streamChat(
        {
          config: OPENROUTER_CONFIG,
          systemPrompt: '',
          messages: [{ role: 'user', content: 'hi' }],
          tools: [],
          options: { model: 'some/model' },
        },
        () => {},
      ),
      /Provider HTTP 400: unsupported parameter: nonsense_field/,
    );
  } finally {
    global.fetch = originalFetch;
  }
});
