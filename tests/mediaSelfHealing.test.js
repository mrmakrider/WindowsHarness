import test from 'node:test';
import assert from 'node:assert/strict';
import { isImageModel, isVideoModel, isMediaModel, OpenAiCompatProvider } from '../server/llm/providers.js';
import { ConfigManager } from '../server/config.js';
import { ToolRegistry } from '../server/tools/index.js';

test('Model Classifiers: identify image and video models accurately', () => {
  // Image models
  assert.equal(isImageModel('agnes-image-2.5-flash'), true);
  assert.equal(isImageModel('flux-2-dev'), true);
  assert.equal(isImageModel('flux-1-schnell'), true);
  assert.equal(isImageModel('dall-e-3'), true);
  assert.equal(isImageModel('imagen-3.0-generate-002'), true);
  assert.equal(isImageModel('stable-diffusion-xl'), true);
  assert.equal(isImageModel('recraft-v3'), true);

  // Video models
  assert.equal(isVideoModel('veo-3.0-generate-001'), true);
  assert.equal(isVideoModel('fal-ai/ltx-video/v2/text-to-video'), true);
  assert.equal(isVideoModel('sora-2'), true);
  assert.equal(isVideoModel('kling-video-v1'), true);

  // Text models should not match
  assert.equal(isImageModel('kilo-auto/free'), false);
  assert.equal(isImageModel('gpt-4o'), false);
  assert.equal(isImageModel('deepseek/deepseek-chat'), false);
  assert.equal(isVideoModel('gpt-4o'), false);

  // isMediaModel union
  assert.equal(isMediaModel('agnes-image-2.5-flash'), true);
  assert.equal(isMediaModel('veo-3.0-generate-001'), true);
  assert.equal(isMediaModel('gpt-4o'), false);
});

test('OpenAiCompatProvider: pre-emptively routes image models to handleImageGeneration', async () => {
  const provider = new OpenAiCompatProvider();
  let handleImageCalled = false;
  let receivedParams = null;

  provider.handleImageGeneration = async (params, onEvent, opts) => {
    handleImageCalled = true;
    receivedParams = params;
    return { ok: true, provider: 'test' };
  };

  const events = [];
  const res = await provider.streamChat(
    {
      config: { baseUrl: 'https://api.example.com/v1', defaultModel: 'agnes-image-2.5-flash' },
      systemPrompt: 'You are an agent.',
      messages: [{ role: 'user', content: 'Generate a glowing crystal' }],
      options: { model: 'agnes-image-2.5-flash' },
    },
    ev => events.push(ev),
  );

  assert.equal(handleImageCalled, true);
  assert.equal(res.ok, true);
  assert.equal(receivedParams.options.model, 'agnes-image-2.5-flash');
});

test('OpenAiCompatProvider: reactively self-heals HTTP 400 "is an image model" rejections', async () => {
  const provider = new OpenAiCompatProvider();
  let handleImageCalled = false;
  let autoAdjustNotified = false;

  provider.handleImageGeneration = async (params, onEvent, opts) => {
    handleImageCalled = true;
    return { ok: true, healed: true };
  };

  // Mock global fetch to return the exact 400 error the user encountered
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    return {
      ok: false,
      status: 400,
      text: async () =>
        JSON.stringify({
          error: {
            message: 'Model custom-gen-art is an image model. Use /v1/images/generations.',
          },
        }),
    };
  };

  try {
    const events = [];
    const res = await provider.streamChat(
      {
        config: { baseUrl: 'https://api.example.com/v1', defaultModel: 'custom-gen-art' },
        systemPrompt: 'You are an agent.',
        // Use a model name that doesn't trigger pre-emptive check so it hits the fetch call
        messages: [{ role: 'user', content: 'Create a neon skyline' }],
        options: { model: 'custom-gen-art' },
      },
      ev => {
        events.push(ev);
        if (ev.type === 'thinking' && ev.delta && ev.delta.includes('Auto-Adjust')) {
          autoAdjustNotified = true;
        }
      },
    );

    assert.equal(handleImageCalled, true);
    assert.equal(autoAdjustNotified, true);
    assert.equal(res.healed, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('ToolRegistry: defines and allows media tools in all agent personas', () => {
  const tools = new ToolRegistry();
  const definitions = tools.getToolSchemas('ACT');
  const names = definitions.map(d => d.name);

  assert.ok(names.includes('generate_image'));
  assert.ok(names.includes('generate_video'));
  assert.ok(names.includes('generate_media'));

  // Test permission filter for architect
  const architectDefs = tools.getToolSchemas('ARCHITECT');
  const architectNames = architectDefs.map(d => d.name);
  assert.ok(architectNames.includes('generate_image'));
  assert.ok(architectNames.includes('generate_video'));

  setTimeout(() => process.exit(0), 100).unref?.();
});
