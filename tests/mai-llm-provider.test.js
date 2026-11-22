import test from 'node:test';
import assert from 'node:assert/strict';
import { OpenAiCompatProvider } from '../server/llm/providers.js';
import { ConfigManager } from '../server/config.js';

function sseChunk(json) {
  return new TextEncoder().encode(`data: ${json}\n\n`);
}

function mockOkResponse() {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(sseChunk('{"choices":[{"delta":{"content":"hi"}}]}'));
      controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
      controller.close();
    },
  });
  return { ok: true, status: 200, body: stream };
}

function withEnv(vars, fn) {
  const prev = {};
  for (const [k, v] of Object.entries(vars)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return async () => {
    try {
      return await fn();
    } finally {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  };
}

test('Microsoft MAI provider is present in the default provider catalog', () => {
  const mgr = new ConfigManager();
  const providers = mgr.getSettings().providers || {};
  assert.ok(providers.microsoftMai, 'microsoftMai provider must exist');
  const p = providers.microsoftMai;
  assert.equal(p.type, 'OPENAI_COMPAT');
  assert.equal(p.defaultModel, 'mai-thinking-1');
  assert.ok(Array.isArray(p.models));
  assert.ok(p.models.some(m => m.id === 'mai-thinking-1'));
  assert.ok(p.models.some(m => m.id === 'mai-code-2-flash'));
  assert.ok(p.models.some(m => m.id === 'mai-cyber-2-flash'));
  assert.ok(p.models.some(m => m.id === 'mai-image-2.7'));
  assert.ok(p.models.some(m => m.id === 'mai-voice-2.1'));
  assert.ok(p.models.some(m => m.id === 'mai-transcribe-2'));
  assert.ok(p.models.some(m => m.id === 'mai-realtime-1'));
});

test('OpenAiCompatProvider: MAI resolves Foundry endpoint and uses api-key header', () => {
  return withEnv({ MAI_FOUNDRY_ENDPOINT: 'https://myresource.services.ai.azure.com' }, async () => {
    let captured = null;
    const originalFetch = global.fetch;
    global.fetch = async (url, options) => {
      captured = { url, headers: options.headers, body: JSON.parse(options.body) };
      return mockOkResponse();
    };
    const provider = new OpenAiCompatProvider();
    try {
      await provider.streamChat(
        {
          config: {
            id: 'microsoftMai',
            isMicrosoftMai: true,
            baseUrl: '',
            apiKey: 'foundry-key',
            maxTokens: 4096,
            defaultModel: 'mai-thinking-1',
            stream: true,
          },
          systemPrompt: 'You are a test assistant.',
          messages: [{ role: 'user', content: 'hello' }],
          tools: [],
          options: {},
        },
        () => {},
      );
    } finally {
      global.fetch = originalFetch;
    }
    assert.ok(captured, 'fetch must be called');
    assert.equal(captured.url, 'https://myresource.services.ai.azure.com/mai/v1/chat/completions');
    assert.equal(captured.headers['api-key'], 'foundry-key');
    assert.equal(captured.headers.Authorization, undefined, 'no bearer when api-key is provided');
    assert.equal(captured.body.model, 'mai-thinking-1');
    assert.equal(captured.body.max_completion_tokens, 4096);
    assert.equal(captured.body.max_tokens, undefined, 'reasoning models use max_completion_tokens');
  });
});

test('OpenAiCompatProvider: MAI supports Entra ID bearer auth from env', () => {
  return withEnv(
    {
      MAI_FOUNDRY_ENDPOINT: 'https://myresource.services.ai.azure.com',
      AZURE_ENTRA_TOKEN: 'entra-token-123',
    },
    async () => {
      let captured = null;
      const originalFetch = global.fetch;
      global.fetch = async (url, options) => {
        captured = { url, headers: options.headers };
        return mockOkResponse();
      };
      const provider = new OpenAiCompatProvider();
      try {
        await provider.streamChat(
          {
            config: {
              id: 'microsoftMai',
              isMicrosoftMai: true,
              baseUrl: '',
              apiKey: '',
              defaultModel: 'mai-thinking-1',
              stream: true,
            },
            systemPrompt: '',
            messages: [{ role: 'user', content: 'hello' }],
            tools: [],
            options: {},
          },
          () => {},
        );
      } finally {
        global.fetch = originalFetch;
      }
      assert.equal(captured.headers.Authorization, 'Bearer entra-token-123');
      assert.equal(captured.headers['api-key'], undefined, 'no api-key when Entra token is used');
    },
  );
});
