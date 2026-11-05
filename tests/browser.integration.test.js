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

function startScrollServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
      res.end(`<!doctype html><title>Scroll</title>
        <style>#box{height:100vh;overflow-y:auto}#fill{height:2000px}</style>
        <div id="box"><div id="fill"></div></div>`);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

test('headless Edge: scroll moves an inner scrollable container', async (t) => {
  if (!edgeAvailable()) return t.skip('Microsoft Edge / Chrome not installed');
  const ctrl = new BrowserController();
  const server = await startScrollServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await ctrl.navigate(base);
    const before = await ctrl.evalCode({ code: `document.getElementById('box').scrollTop` });
    assert.equal(Number(before.result), 0);

    const res = await ctrl.scroll({ direction: 'down', amount: 300 });
    assert.equal(res.success, true);

    await new Promise((r) => setTimeout(r, 200));
    const after = await ctrl.evalCode({ code: `document.getElementById('box').scrollTop` });
    assert.ok(Number(after.result) > 0, `inner container should have scrolled, got scrollTop=${after.result}`);
  } finally {
    await ctrl.close();
    server.close();
  }
});

function startLinkServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.url === '/next') {
        res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
        return res.end('<!doctype html><title>Next</title><h1>next page</h1>');
      }
      res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
      res.end('<!doctype html><title>Home</title><a id="l" href="/next">Go</a>');
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

test('headless Edge: clicking a link navigates to its target URL', async (t) => {
  if (!edgeAvailable()) return t.skip('Microsoft Edge / Chrome not installed');
  const ctrl = new BrowserController();
  const server = await startLinkServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const nav = await ctrl.navigate(base);
    assert.equal(nav.success, true, `navigate failed: ${nav.error}`);

    const link = ctrl.latestState.interactiveElements.find(
      (e) => e.tag === 'a' && e.href && e.href.includes('/next'),
    );
    assert.ok(link, 'link should be detected as an interactive element');

    const clickRes = await ctrl.click({ id: link.id });
    assert.equal(clickRes.success, true);
    assert.ok(String(clickRes.url).includes('/next'), `expected navigation to /next, got ${clickRes.url}`);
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

test('headless Edge: listTabs() resolves real page titles (not empty strings)', async (t) => {
  if (!edgeAvailable()) return t.skip('Microsoft Edge / Chrome not installed');
  const ctrl = new BrowserController();
  const server = await startFixtureServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const nav = await ctrl.navigate(base);
    assert.equal(nav.success, true, `navigate failed: ${nav.error}`);

    await new Promise((r) => setTimeout(r, 400)); // let the title settle

    const tabs = await ctrl.listTabs();
    assert.ok(Array.isArray(tabs) && tabs.length >= 1, 'should report at least one tab');
    const tab = tabs[0];
    assert.equal(tab.title, 'Fixture', `expected resolved page title "Fixture", got ${JSON.stringify(tab.title)}`);
    assert.equal(String(tab.url).replace(/\/$/, ''), base, 'tab url should match the fixture origin');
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

test('persistent profile: expiring cookies survive a browser relaunch', async (t) => {
  if (!edgeAvailable()) return t.skip('Microsoft Edge / Chrome not installed');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-persist-'));
  const ctrl = new BrowserController(dir);
  ctrl.setProfileDir(path.join(dir, 'profile'));
  try {
    await ctrl.ensureBrowser();
    const expires = Math.floor(Date.now() / 1000) + 3600;
    await ctrl.context.addCookies([
      { name: 'sess_token', value: 'persisted', domain: 'example.com', path: '/', expires, httpOnly: true },
    ]);
    await ctrl.close();

    await ctrl.ensureBrowser();
    const cookies = await ctrl.context.cookies('https://example.com');
    const hit = cookies.find((c) => c.name === 'sess_token');
    assert.ok(hit, 'expiring cookie should survive the relaunch');
    assert.equal(hit.value, 'persisted');
  } finally {
    await ctrl.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
