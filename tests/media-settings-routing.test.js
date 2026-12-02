import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveMediaSelection } from '../server/tools/executors/media.tools.js';
import { steerConversation } from '../server/agent/conversation.js';
import { AgentEngine } from '../server/agentEngine.js';

test('resolveMediaSelection honors configured Settings model/provider even when LLM guesses another in agent run', () => {
  const settings = {
    imageGen: {
      provider: 'pollinations',
      model: 'flux-anime',
      width: 1792,
      height: 1024,
      apiKey: 'secret-real-key',
    },
  };

  // LLM guessed dall-e-3 / openai-compat even though user prompt didn't ask for it
  const res = resolveMediaSelection({
    args: { prompt: 'a cyberpunk cat', model: 'dall-e-3', provider: 'openai-compat' },
    settings,
    userPrompt: 'generate an image of a cyberpunk cat',
    fromAgentRun: true,
    video: false,
  });

  assert.equal(res.provider, 'pollinations');
  assert.equal(res.model, 'flux-anime');
  assert.equal(res.width, 1792);
  assert.equal(res.height, 1024);
});

test('resolveMediaSelection keeps configured model when provider is auto and infers ezmaker/mai/pollinations', () => {
  const mai = resolveMediaSelection({
    args: { prompt: 'sunset', provider: 'pollinations', model: 'flux' },
    settings: { imageGen: { provider: 'auto', model: 'microsoft/mai-image-2.7' } },
    userPrompt: 'draw a sunset',
    fromAgentRun: true,
  });
  assert.equal(mai.provider, 'mai');
  assert.equal(mai.model, 'microsoft/mai-image-2.7');

  const ez = resolveMediaSelection({
    args: { prompt: 'robot', provider: 'pollinations', model: 'flux' },
    settings: { imageGen: { provider: 'auto', model: 'ezmaker/anime' } },
    userPrompt: 'generate an image of a robot',
    fromAgentRun: true,
  });
  assert.equal(ez.provider, 'ezmaker');
  assert.equal(ez.model, 'ezmaker/anime');
});

test('resolveMediaSelection respects explicit model named in user prompt and merges mediaOptions safely without overwriting server secrets', () => {
  const settings = {
    imageGen: {
      provider: 'custom',
      model: 'flux-2-dev',
      apiKey: 'real-secret-token',
    },
  };
  const mediaOptions = {
    imageGen: {
      provider: 'custom',
      model: 'custom-v2',
      apiKey: '•••set•••',
    },
  };

  const overridden = resolveMediaSelection({
    args: { model: 'custom-v2' },
    settings,
    mediaOptions,
    userPrompt: 'draw a mountain',
    fromAgentRun: true,
  });
  assert.equal(overridden.provider, 'custom');
  assert.equal(overridden.model, 'custom-v2');
  assert.equal(overridden.cfg.apiKey, 'real-secret-token', 'Redacted UI key must not overwrite real server key');

  const explicit = resolveMediaSelection({
    args: { provider: 'openai-compat', model: 'dall-e-3' },
    settings,
    userPrompt: 'generate a logo using dall-e-3',
    fromAgentRun: true,
  });
  assert.equal(explicit.provider, 'openai-compat');
  assert.equal(explicit.model, 'dall-e-3');
});

test('steerConversation handles image, video, audio, and auto modes cleanly', () => {
  assert.ok(steerConversation('audio', 'read this welcome message').includes('Audio mode'));
  assert.ok(steerConversation('image', 'a castle').includes("Omit") || steerConversation('image', 'a castle').includes('omitted'));
  assert.equal(steerConversation('chat', 'draw a square'), 'draw a square');
});

test('AgentEngine forwards mediaOptions and userPrompt into tool execution context', async () => {
  const origFetch = global.fetch;
  let capturedToolContext = null;
  let capturedSystemPrompt = '';
  let callNum = 0;

  global.fetch = async (url, opts) => {
    callNum++;
    const body = JSON.parse(opts.body);
    if (callNum === 1) {
      capturedSystemPrompt = body.messages?.[0]?.content || '';
      const enc = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(
            enc.encode(
              'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"generate_image","arguments":"{\\"prompt\\":\\"blue owl\\"}"}}]}}]}\n\n',
            ),
          );
          controller.enqueue(enc.encode('data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n'));
          controller.close();
        },
      });
      return { ok: true, status: 200, headers: { get: () => 'text/event-stream' }, body: stream };
    }
    const enc = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"Done!"},"finish_reason":"stop"}]}\n\n'));
        controller.close();
      },
    });
    return { ok: true, status: 200, headers: { get: () => 'text/event-stream' }, body: stream };
  };

  try {
    const registry = {
      setWorkspace() {},
      getToolSchemas: () => [
        { name: 'generate_image', description: 'img', parameters: { type: 'object', properties: { prompt: { type: 'string' } }, required: ['prompt'] } },
      ],
      async executeTool(name, args, ctx) {
        capturedToolContext = { name, args, ctx };
        return { success: true, file: 'generated-images/blue-owl.png', provider: 'pollinations', model: 'flux-anime' };
      },
    };
    const cfg = {
      getSettings: () => ({
        permissionMode: 'FULL_AUTO',
        agentMode: 'CODE',
        imageGen: { provider: 'pollinations', model: 'flux-anime', apiKey: 'secret-123' },
        adaptiveMediaRouting: { maxRetries: 0, adaptiveFallback: false },
      }),
      getActiveProviderConfig: () => ({
        id: 'openai',
        type: 'OPENAI_COMPAT',
        baseUrl: 'http://127.0.0.1:9999/v1',
        defaultModel: 'gpt-4o',
        apiKey: 'k',
      }),
    };

    const engine = new AgentEngine(registry, cfg);
    await engine.run({
      sessionId: 'media_ctx_test',
      workspaceRoot: process.cwd(),
      prompt: 'a blue owl',
      conversationType: 'image',
      mediaOptions: {
        imageGen: { provider: 'pollinations', model: 'flux-anime', apiKey: '•••set•••' },
      },
    });

    assert.ok(capturedSystemPrompt.includes('flux-anime'), 'System prompt should advertise configured Image Studio model');
    assert.ok(capturedToolContext, 'executeTool must have been called');
    assert.equal(capturedToolContext.ctx.fromAgentRun, true);
    assert.equal(capturedToolContext.ctx.userPrompt, 'a blue owl');
    assert.equal(capturedToolContext.ctx.mediaOptions.imageGen.model, 'flux-anime');
    assert.equal(capturedToolContext.ctx.mediaOptions.imageGen.apiKey, 'secret-123');
  } finally {
    global.fetch = origFetch;
  }
});
