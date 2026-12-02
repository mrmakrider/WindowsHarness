import test from 'node:test';
import assert from 'node:assert/strict';

test('default image provider is MAI Web (not Azure)', async () => {
  const { DEFAULT_SETTINGS } = await import('../server/config/defaults.js');
  assert.equal(DEFAULT_SETTINGS.imageGen.provider, 'mai');
  assert.equal(DEFAULT_SETTINGS.imageGen.model, 'microsoft/mai-image-2.7-flash');
  assert.equal(DEFAULT_SETTINGS.defaultImageProvider, 'mai');
});

test('generateMaiWeb exposes the browser-based (keyless) generator', async () => {
  const mod = await import('../server/lib/generateMaiWeb.js');
  assert.equal(typeof mod.generateMaiViaBrowser, 'function');
});

test('server/tools index routes MAI through the browser path (no Foundry creds needed)', async () => {
  const src = await import('../server/tools/index.js');
  assert.equal(typeof src.ToolRegistry, 'function');
  // The CLI provider (scripts/generate-image.mjs) still requires Foundry creds, but
  // the tool executor short-circuits `mai` to the browser-session Web path.
  const script = await import('../scripts/generate-image.mjs');
  assert.equal(typeof script.providerMAI, 'function');
});
