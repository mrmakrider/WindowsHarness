import test from 'node:test';
import assert from 'node:assert/strict';
import {
  providerMAI,
  maiAspectRatio,
  MAI_API_DEFAULT_MODEL,
} from '../scripts/generate-image.mjs';

test('maiAspectRatio maps width/height to a standard ratio', () => {
  assert.equal(maiAspectRatio(1024, 1024), '1:1');
  assert.equal(maiAspectRatio(1792, 1024), '16:9');
  assert.equal(maiAspectRatio(1344, 768), '16:9');
  assert.equal(maiAspectRatio(1152, 896), '3:2');
  assert.equal(maiAspectRatio(1024, 1792), '9:16');
  assert.equal(maiAspectRatio(896, 1152), '2:3');
  assert.equal(maiAspectRatio(1200, 1000), '4:3');
  assert.equal(maiAspectRatio(0, 0), '1:1');
  assert.equal(maiAspectRatio(undefined, undefined), '1:1');
});

test('default MAI API model resolves to MAI Image 2.7', () => {
  assert.equal(MAI_API_DEFAULT_MODEL, 'microsoft/mai-image-2.7');
});

test('providerMAI refuses to run without Azure AI Foundry credentials', async () => {
  const prev = {
    f: process.env.FAL_KEY,
    e: process.env.MAI_FOUNDRY_ENDPOINT,
    k: process.env.MAI_FOUNDRY_KEY,
  };
  delete process.env.FAL_KEY;
  delete process.env.MAI_FOUNDRY_ENDPOINT;
  delete process.env.MAI_FOUNDRY_KEY;
  try {
    await assert.rejects(
      () => providerMAI('a red fox in snow', { width: 1024, height: 1024 }),
      /MAI provider needs/,
    );
  } finally {
    if (prev.f !== undefined) process.env.FAL_KEY = prev.f;
    if (prev.e !== undefined) process.env.MAI_FOUNDRY_ENDPOINT = prev.e;
    if (prev.k !== undefined) process.env.MAI_FOUNDRY_KEY = prev.k;
  }
});
