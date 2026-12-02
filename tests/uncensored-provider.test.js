import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import { createMediaRouter } from '../server/routes/media.routes.js';
import { UNCENSORED_IMAGE_MODELS } from '../server/lib/image-models.js';
import { VIDEO_MODELS } from '../server/lib/audio-video-models.js';
import { DEFAULT_SETTINGS } from '../server/config/defaults.js';

/**
 * Regression tests for the Uncensored AI provider integration.
 *
 * The provider's API publishes models by category (`GET /v1/models?type=text|image|video`).
 * These tests guarantee our catalog wiring preserves that separation: chat,
 * image and video models never overlap, and the media discovery endpoints only
 * ever return their own category for the `uncensored` provider.
 */

const chatModels = DEFAULT_SETTINGS.providers.uncensored?.models || [];
const imageModels = UNCENSORED_IMAGE_MODELS;
const videoModels = VIDEO_MODELS.uncensored || [];

function idSet(models) {
  return new Set(models.map(m => m.id));
}

function intersection(a, b) {
  return [...a].filter(id => b.has(id));
}

// The provider exposes Wan 2.6 under two product areas (image T2I and video I2V)
// using the same model id — that is the ONLY id legitimately shared between the
// media namespaces. Chat must never share an id with either media category.
const PERMITTED_MEDIA_SHARED_IDS = new Set(['wan-2.6']);

test('Uncensored provider entry exists with the documented base URL and text catalog type', () => {
  const prov = DEFAULT_SETTINGS.providers.uncensored;
  assert.ok(prov, 'Uncensored provider should be defined in DEFAULT_SETTINGS');
  assert.equal(prov.type, 'OPENAI_COMPAT');
  assert.equal(prov.baseUrl, 'https://api.uncensored.com/api/v1');
  assert.equal(prov.catalogType, 'text');
  assert.ok(chatModels.length >= 1, 'chat provider should have at least a seed model');
});

test('Uncensored chat model IDs never overlap with image or video (no chat/media mixing)', () => {
  const chat = idSet(chatModels);
  const image = idSet(imageModels);
  const video = idSet(videoModels);

  assert.equal(intersection(chat, image).length, 0, 'chat and image model IDs must not overlap');
  assert.equal(intersection(chat, video).length, 0, 'chat and video model IDs must not overlap');
  assert.equal(intersection(chat, new Set([...image, ...video])).length, 0, 'chat must not overlap any media model');
});

test('Media model IDs are unique per category except the single documented cross-modal reuse', () => {
  // Every image model id must be unique within the image catalog.
  const imgIds = imageModels.map(m => m.id);
  assert.equal(new Set(imgIds).size, imgIds.length, 'duplicate ids inside the image catalog');

  const vidIds = videoModels.map(m => m.id);
  assert.equal(new Set(vidIds).size, vidIds.length, 'duplicate ids inside the video catalog');

  const shared = intersection(idSet(imageModels), idSet(videoModels));
  for (const id of shared) {
    assert.ok(PERMITTED_MEDIA_SHARED_IDS.has(id), `unexpected media id overlap: ${id}`);
    assert.ok(!idSet(chatModels).has(id), `shared media id ${id} must not appear in chat`);
  }
});

test('Every Uncensored image model is scoped to the uncensored provider', () => {
  assert.ok(imageModels.length >= 20, 'expected the curated image catalog to be populated');
  for (const m of imageModels) {
    assert.equal(m.provider, 'uncensored', `image model ${m.id} must carry provider=uncensored`);
  }
});

test('Uncensored video catalog is populated and only shares the documented cross-modal id with image', () => {
  assert.ok(videoModels.length >= 20, 'expected the curated video catalog to be populated');
  const image = idSet(imageModels);
  const leaked = videoModels.filter(m => image.has(m.id) && !PERMITTED_MEDIA_SHARED_IDS.has(m.id));
  assert.equal(leaked.length, 0, 'video models must not reuse image model IDs (except the documented cross-modal reuse)');
});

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

test('img-models: uncensored provider returns only Uncensored image models (no chat/video)', async () => {
  const app = await startApp();
  try {
    const q = new URLSearchParams({ provider: 'uncensored' });
    const res = await fetch(`${urlFor(app, '/api/img-models')}?${q.toString()}`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.provider, 'uncensored');
    assert.ok(data.imageModels.length > 0, 'expected Uncensored image models');

    const returned = idSet(data.imageModels);
    const chat = idSet(chatModels);
    const video = idSet(videoModels);

    assert.equal(intersection(returned, chat).length, 0, 'chat model leaked into image discovery');
    const badVideo = intersection(returned, video).filter(id => !PERMITTED_MEDIA_SHARED_IDS.has(id));
    assert.equal(badVideo.length, 0, 'video model leaked into image discovery');
  } finally {
    await new Promise(r => app.close(r));
  }
});

test('video-models: uncensored provider returns only Uncensored video models (no chat/image)', async () => {
  const app = await startApp();
  try {
    const q = new URLSearchParams({ provider: 'uncensored' });
    const res = await fetch(`${urlFor(app, '/api/video-models')}?${q.toString()}`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.provider, 'uncensored');
    assert.ok(data.videoModels.length > 0, 'expected Uncensored video models');

    const returned = idSet(data.videoModels);
    const chat = idSet(chatModels);
    const image = idSet(imageModels);

    assert.equal(intersection(returned, chat).length, 0, 'chat model leaked into video discovery');
    const badImage = intersection(returned, image).filter(id => !PERMITTED_MEDIA_SHARED_IDS.has(id));
    assert.equal(badImage.length, 0, 'image model leaked into video discovery');
  } finally {
    await new Promise(r => app.close(r));
  }
});
