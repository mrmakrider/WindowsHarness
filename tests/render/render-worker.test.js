import test from 'node:test';
import assert from 'node:assert/strict';

import { createRenderHandler } from '../../public/src/worker/renderCore.js';
import { createRenderWorkerClient } from '../../public/src/render/renderWorkerClient.js';

// Minimal fake worker implementing the render protocol (id + kind + text).
function fakeWorkerFactory() {
  let onmessage = null;
  let onerror = null;
  const worker = {
    postMessage(msg) {
      const handler = createRenderHandler();
      queueMicrotask(() => handler(msg, reply => onmessage({ data: reply })));
    },
    terminate() {},
  };
  Object.defineProperty(worker, 'onmessage', {
    get: () => onmessage,
    set: fn => (onmessage = fn),
  });
  Object.defineProperty(worker, 'onerror', {
    get: () => onerror,
    set: fn => (onerror = fn),
  });
  return worker;
}

test('createRenderHandler renders markdown to HTML', async () => {
  const posted = [];
  const handler = createRenderHandler();
  handler({ id: 1, kind: 'render_markdown', text: '# Hi' }, m => posted.push(m));
  assert.equal(posted.length, 1);
  assert.equal(posted[0].ok, true);
  assert.ok(posted[0].html.includes('<h1>Hi</h1>'));
});

test('createRenderHandler reports errors for non-string input', async () => {
  const posted = [];
  const handler = createRenderHandler();
  handler({ id: 2, kind: 'render_markdown', text: 7 }, m => posted.push(m));
  assert.equal(posted[0].ok, false);
  assert.match(posted[0].error, /string/);
});

test('createRenderHandler escapes injected script in rendered output', async () => {
  const posted = [];
  const handler = createRenderHandler();
  handler({ id: 3, kind: 'render_markdown', text: '<script>alert(1)</script>' }, m => posted.push(m));
  assert.ok(!posted[0].html.includes('<script>'));
  assert.ok(posted[0].html.includes('&lt;script&gt;'));
});

test('renderWorkerClient renders via worker and falls back when worker unavailable', async () => {
  // With a real worker class, the fake worker path is used.
  const wc = createRenderWorkerClient({ WorkerCtor: fakeWorkerFactory });
  const html = await wc.render('## Two');
  assert.ok(html.includes('<h2>Two</h2>'));
  wc.dispose();

  // With no worker (fallback), main-thread renderer is used directly.
  const fc = createRenderWorkerClient({});
  const html2 = await fc.render('**bold**');
  assert.ok(html2.includes('<strong>bold</strong>'));
});
