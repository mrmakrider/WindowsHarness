import test, { before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

/**
 * End-to-end spec for the Uncensored AI provider integration.
 *
 * This exercises the real `/api/generate-image` HTTP flow through the real
 * Express media router, including `resolveMediaSelection` dispatch, the
 * Uncensored web-generation branch, and the documented response contract.
 *
 * The only thing stubbed is the external dependency we cannot satisfy in a
 * hermetic run: the signed-in uncensored.com browser session. `mock.module`
 * swaps `generateUncensoredViaBrowser` for a spy that records the arguments
 * the route passes it and returns a valid result, proving the full internal
 * pipeline (HTTP -> route -> resolve -> Uncensored browser dispatch -> response)
 * works end-to-end without hitting the live site.
 */

// --- Record every call the route makes to the Uncensored browser path ---
const browserCalls = [];

// The /api/generate-image handler dynamically imports the web generator, and
// statically imports getBrowserController. Replace both BEFORE the router is
// imported so the real code path still runs but cannot touch the network.
await mock.module('../../server/lib/generateUncensoredWeb.js', {
  exports: {
    generateUncensoredViaBrowser: async (browserController, opts) => {
      browserCalls.push({ browserController, opts });
      return {
        file: 'generated-images/uncensored-e2e-12345.png',
        abs: path.join(process.cwd(), 'generated-images', 'uncensored-e2e-12345.png'),
        provider: 'uncensored',
        model: 'GPT Image 1.5 (Web)',
        format: 'png',
        url: '',
        note: 'Uncensored AI Image (Web) — e2e',
      };
    },
  },
});

await mock.module('../../server/browser/browserController.js', {
  exports: {
    getBrowserController: () => ({ __e2eFakeBrowser: true }),
  },
});

const { createMediaRouter } = await import('../../server/routes/media.routes.js');

const tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'uncensored-e2e-'));

let server = null;
let baseUrl = '';

function startApp() {
  return new Promise((resolve) => {
    const app = express();
    app.use(express.json());
    app.use(
      '/api',
      createMediaRouter({
        toolRegistry: { workspaceRoot: tmpWorkspace },
      }),
    );
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

before(async () => {
  server = await startApp();
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  if (server) server.close();
  try {
    fs.rmSync(tmpWorkspace, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

test('E2E: POST /api/generate-image with provider=uncensored dispatches to the Uncensored web path', async () => {
  const res = await fetch(`${baseUrl}/api/generate-image`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      prompt: 'an astronaut riding a horse on Mars',
      provider: 'uncensored',
      model: 'nano-banana',
      width: 1024,
      height: 768,
      seed: 42,
    }),
  });

  const bodyText = await res.text();
  assert.equal(res.status, 200, `expected 200, got ${res.status}; ${bodyText}`);
  const body = JSON.parse(bodyText);

  // Documented success contract.
  assert.equal(body.ok, true);
  assert.equal(body.provider, 'uncensored');
  assert.equal(body.kind, 'image');
  assert.equal(body.model, 'GPT Image 1.5 (Web)');
  assert.ok(String(body.file).endsWith('.png'), `expected a png path, got ${body.file}`);
  assert.ok(body.abs && fs.existsSync(body.abs) === false, 'abs is the server-side path (file need not exist in hermetic run)');
  assert.equal(body.width, 1024);
  assert.equal(body.height, 768);
  assert.equal(body.seed, 42);
  assert.ok(body.note.includes('Uncensored'));
});

test('E2E: the route forwards prompt, model, dims, seed and outDir to the Uncensored generator', async () => {
  assert.equal(browserCalls.length, 1, 'generateUncensoredViaBrowser should have been called exactly once');
  const { browserController, opts } = browserCalls[0];

  assert.ok(browserController.__e2eFakeBrowser, 'route should pass the (seamed) browser controller');
  assert.equal(opts.prompt, 'an astronaut riding a horse on Mars');
  assert.equal(opts.model, 'nano-banana');
  assert.equal(opts.width, 1024);
  assert.equal(opts.height, 768);
  assert.equal(opts.seed, 42);
  assert.ok(String(opts.outDir).endsWith('generated-images'), `outDir should point at generated-images, got ${opts.outDir}`);
  assert.equal(opts.outDir, path.join(tmpWorkspace, 'generated-images'));
});

test('E2E: missing prompt is rejected with 400 before any provider dispatch', async () => {
  const before = browserCalls.length;
  const res = await fetch(`${baseUrl}/api/generate-image`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ provider: 'uncensored' }),
  });
  assert.equal(res.status, 400);
  assert.equal(browserCalls.length, before, 'no generation should be attempted without a prompt');
});
