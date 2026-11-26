import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isImageModel, isVideoModel, isMediaModel } from '../server/llm/catalog.js';

test('Agnes video models classify as video/media', () => {
  assert.equal(isVideoModel('agnes-video-2.5-flash'), true);
  assert.equal(isVideoModel('agnes-video-2.5'), true);
  assert.equal(isMediaModel('agnes-video-2.5-flash'), true);
  assert.equal(isMediaModel('agnes-video-2.5'), true);
});

test('Agnes video models are NOT misclassified as image models', () => {
  assert.equal(isImageModel('agnes-video-2.5-flash'), false);
  assert.equal(isImageModel('agnes-video-2.5'), false);
});

test('Agnes image models still classify as image', () => {
  assert.equal(isImageModel('agnes-image-2.5-flash'), true);
  assert.equal(isImageModel('agnes-image-2.1-flash'), true);
  assert.equal(isImageModel('agnes-image-2.0-flash'), true);
});
