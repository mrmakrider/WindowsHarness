import test from 'node:test';
import assert from 'node:assert/strict';

test('image-models exposes EzMaker Web models', async () => {
  const { EZMAKER_IMAGE_MODELS } = await import('../server/lib/image-models.js');
  assert.ok(Array.isArray(EZMAKER_IMAGE_MODELS) && EZMAKER_IMAGE_MODELS.length > 0);
  const first = EZMAKER_IMAGE_MODELS[0];
  assert.equal(first.provider, 'ezmaker');
  assert.equal(first.mode, 'web');
  assert.match(first.id, /^ezmaker\//);
});

test('generateEzmakerWeb exposes the browser-based (keyless) generator', async () => {
  const mod = await import('../server/lib/generateEzmakerWeb.js');
  assert.equal(typeof mod.generateEzmakerViaBrowser, 'function');
});

test('default image provider remains MAI Web (EzMaker is an opt-in alternative)', async () => {
  const { DEFAULT_SETTINGS } = await import('../server/config/defaults.js');
  assert.equal(DEFAULT_SETTINGS.imageGen.provider, 'mai');
});
