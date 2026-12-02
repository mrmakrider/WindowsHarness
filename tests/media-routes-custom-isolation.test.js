import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';

import { createMediaRouter } from '../server/routes/media.routes.js';
import { OPENAI_IMAGE_MODELS } from '../server/lib/image-models.js';
import { VIDEO_MODELS, AUDIO_TTS_MODELS, AUDIO_STT_MODELS } from '../server/lib/audio-video-models.js';

/**
 * Regression tests for custom-provider model isolation.
 *
 * When a custom (OpenAI-compatible) provider is refreshed, the discovery
 * endpoints must return ONLY that endpoint's own models — never the full
 * built-in catalog merged in.
 */

function startMockModelsServer(models) {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: models }));
      } else {
        res.writeHead(404);
        res.end('Not found');
      }
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function startApp() {
  return new Promise(resolve => {
    const app = express();
    app.use('/api', createMediaRouter());
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function urlFor(server, path) {
  return `http://127.0.0.1:${server.address().port}${path}`;
}

test('img-models: custom provider returns only its own discovered models', async () => {
  const endpoint = await startMockModelsServer([{ id: 'custom-diffusion-v2', name: 'Custom Diffusion V2' }]);
  const app = await startApp();
  try {
    const q = new URLSearchParams({
      provider: 'custom',
      baseUrl: urlFor(endpoint, '/v1'),
      apiKey: 'test-key',
      refresh: '1',
    });
    const res = await fetch(`${urlFor(app, '/api/img-models')}?${q.toString()}`);
    assert.equal(res.status, 200);
    const data = await res.json();

    assert.equal(data.imageModels.length, 1, 'custom image refresh should return exactly the discovered model');
    assert.equal(data.imageModels[0].id, 'custom-diffusion-v2');

    // Ensure no built-in OpenAI catalog models leaked in.
    const builtinIds = new Set(OPENAI_IMAGE_MODELS.map(m => m.id));
    const leaked = data.imageModels.filter(m => builtinIds.has(m.id));
    assert.equal(leaked.length, 0, 'built-in image catalog models leaked into custom provider result');
  } finally {
    await new Promise(r => app.close(r));
    await new Promise(r => endpoint.close(r));
  }
});

test('img-models: chat custom provider id (custom_…) resolves as custom and returns only its own models', async () => {
  const endpoint = await startMockModelsServer([{ id: 'custom-gpt-image-x', name: 'Custom GPT Image X' }]);
  const app = await startApp();
  try {
    // A chat-added custom provider id like custom_123 never matches the built-in
    // catalog; it must go through the custom discovery branch instead.
    const q = new URLSearchParams({
      provider: 'custom_1234567890',
      baseUrl: urlFor(endpoint, '/v1'),
      apiKey: 'test-key',
      refresh: '1',
    });
    const res = await fetch(`${urlFor(app, '/api/img-models')}?${q.toString()}`);
    assert.equal(res.status, 200);
    const data = await res.json();

    assert.equal(data.imageModels.length, 1, 'chat custom provider should return exactly the discovered model');
    assert.equal(data.imageModels[0].id, 'custom-gpt-image-x');

    const builtinIds = new Set(OPENAI_IMAGE_MODELS.map(m => m.id));
    const leaked = data.imageModels.filter(m => builtinIds.has(m.id));
    assert.equal(leaked.length, 0, 'built-in image catalog models leaked into chat custom provider result');
  } finally {
    await new Promise(r => app.close(r));
    await new Promise(r => endpoint.close(r));
  }
});

test('video-models: custom provider returns only its own discovered models', async () => {
  const endpoint = await startMockModelsServer([{ id: 'custom-video-v1', name: 'Custom Video' }]);
  const app = await startApp();
  try {
    const q = new URLSearchParams({
      provider: 'custom',
      baseUrl: urlFor(endpoint, '/v1'),
      apiKey: 'test-key',
    });
    const res = await fetch(`${urlFor(app, '/api/video-models')}?${q.toString()}`);
    assert.equal(res.status, 200);
    const data = await res.json();

    assert.equal(data.videoModels.length, 1, 'custom video refresh should return exactly the discovered model');
    assert.equal(data.videoModels[0].id, 'custom-video-v1');

    const autoIds = new Set((VIDEO_MODELS.auto || []).map(m => m.id));
    const leaked = data.videoModels.filter(m => autoIds.has(m.id));
    assert.equal(leaked.length, 0, 'built-in video catalog models leaked into custom provider result');
  } finally {
    await new Promise(r => app.close(r));
    await new Promise(r => endpoint.close(r));
  }
});

test('audio-models: custom provider returns only its own discovered TTS models', async () => {
  const endpoint = await startMockModelsServer([{ id: 'custom-tts-v1', name: 'Custom TTS' }]);
  const app = await startApp();
  try {
    const q = new URLSearchParams({
      provider: 'custom',
      type: 'tts',
      baseUrl: urlFor(endpoint, '/v1'),
      apiKey: 'test-key',
    });
    const res = await fetch(`${urlFor(app, '/api/audio-models')}?${q.toString()}`);
    assert.equal(res.status, 200);
    const data = await res.json();

    assert.equal(data.audioModels.length, 1, 'custom audio refresh should return exactly the discovered model');
    assert.equal(data.audioModels[0].id, 'custom-tts-v1');

    const browserIds = new Set((AUDIO_TTS_MODELS.browser || []).map(m => m.id));
    const leaked = data.audioModels.filter(m => browserIds.has(m.id));
    assert.equal(leaked.length, 0, 'built-in audio catalog models leaked into custom provider result');
  } finally {
    await new Promise(r => app.close(r));
    await new Promise(r => endpoint.close(r));
  }
});

test('audio-models: custom STT provider returns only its own discovered models', async () => {
  const endpoint = await startMockModelsServer([{ id: 'custom-stt-v1', name: 'Custom STT' }]);
  const app = await startApp();
  try {
    const q = new URLSearchParams({
      provider: 'custom',
      type: 'stt',
      baseUrl: urlFor(endpoint, '/v1'),
      apiKey: 'test-key',
    });
    const res = await fetch(`${urlFor(app, '/api/audio-models')}?${q.toString()}`);
    assert.equal(res.status, 200);
    const data = await res.json();

    assert.equal(data.audioModels.length, 1, 'custom STT refresh should return exactly the discovered model');
    assert.equal(data.audioModels[0].id, 'custom-stt-v1');

    const browserIds = new Set((AUDIO_STT_MODELS.browser || []).map(m => m.id));
    const leaked = data.audioModels.filter(m => browserIds.has(m.id));
    assert.equal(leaked.length, 0, 'built-in STT catalog models leaked into custom provider result');
  } finally {
    await new Promise(r => app.close(r));
    await new Promise(r => endpoint.close(r));
  }
});
