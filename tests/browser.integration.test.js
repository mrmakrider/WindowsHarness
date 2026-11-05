import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { BrowserController } from '../server/browser/browserController.js';

function startFixtureServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.url === '/data.json') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ ok: true }));
      }
      res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
      res.end(`<!doctype html><title>Fixture</title><body>
        <h1 id="status">pending</h1>
        <script>
          fetch('/data.json').then(r=>r.json()).then(d=>{
            document.getElementById('status').textContent = d.ok ? 'FETCH_OK' : 'FETCH_BAD';
          }).catch(()=>{ document.getElementById('status').textContent='FETCH_ERR'; });
        </script>
      </body>`);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function startClickServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
      res.end(`<!doctype html><title>Click</title><body>
        <button id="btn" onclick="document.getElementById('log').textContent='CLICKED'">Press me</button>
        <div id="log">nothing</div>
      </body>`);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function edgeAvailable() {
  return !!new BrowserController().findEdgeExecutable();
}

test('headless Edge: real mouse click lands on the intended element', async (t) => {
  if (!edgeAvailable()) return t.skip('Microsoft Edge / Chrome not installed');
  const ctrl = new BrowserController();
  const server = await startClickServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const nav = await ctrl.navigate(base);
    assert.equal(nav.success, true, `navigate failed: ${nav.error}`);

    // captureState ran inside navigate, so interactiveElements (with ids) is fresh.
    const btn = ctrl.latestState.interactiveElements.find((e) => e.text.includes('Press me'));
    assert.ok(btn, 'button should be detected as an interactive element');

    const clickRes = await ctrl.click({ id: btn.id });
    assert.equal(clickRes.success, true);

    await new Promise((r) => setTimeout(r, 300));
    const ev = await ctrl.evalCode({ code: `document.getElementById('log').textContent` });
    assert.equal(ev.success, true);
    assert.equal(ev.result, 'CLICKED');
  } finally {
    await ctrl.close();
    server.close();
  }
});

test('headless Edge: localhost HTTP + same-origin fetch works with web-security bypass OFF', async (t) => {
  if (!edgeAvailable()) return t.skip('Microsoft Edge / Chrome not installed');
  const ctrl = new BrowserController();
  const server = await startFixtureServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await ctrl.navigate(base);
    assert.equal(res.success, true, `navigate should succeed, got error: ${res.error}`);

    await new Promise((r) => setTimeout(r, 600)); // let the fetch settle

    const ev = await ctrl.evalCode({ code: `document.getElementById('status').textContent` });
    assert.equal(ev.success, true, `eval failed: ${ev.error}`);
    assert.equal(ev.result, 'FETCH_OK', 'same-origin fetch should succeed with bypass off');
  } finally {
    await ctrl.close();
    server.close();
  }
});

test('headless Edge: file:// workspace page still renders with bypass OFF', async (t) => {
  if (!edgeAvailable()) return t.skip('Microsoft Edge / Chrome not installed');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-int-'));
  const ctrl = new BrowserController(dir);
  try {
    const fp = path.join(dir, 'page.html');
    fs.writeFileSync(fp, '<!doctype html><title>Local</title><h1>hello-local</h1>');

    const res = await ctrl.navigate(fp);
    assert.equal(res.success, true, `navigate should succeed, got error: ${res.error}`);

    const ev = await ctrl.evalCode({ code: `document.querySelector('h1').textContent` });
    assert.equal(ev.success, true, `eval failed: ${ev.error}`);
    assert.equal(ev.result, 'hello-local');
  } finally {
    await ctrl.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
