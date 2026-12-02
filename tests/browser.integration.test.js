import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { BrowserController } from '../server/browser/browserController.js';

function startFixtureServer() {
  return new Promise(resolve => {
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
  return new Promise(resolve => {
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

test('headless Edge: real mouse click lands on the intended element', async t => {
  if (!edgeAvailable()) return t.skip('Microsoft Edge / Chrome not installed');
  const ctrl = new BrowserController();
  const server = await startClickServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const nav = await ctrl.navigate(base);
    assert.equal(nav.success, true, `navigate failed: ${nav.error}`);

    // captureState ran inside navigate, so interactiveElements (with ids) is fresh.
    const btn = ctrl.latestState.interactiveElements.find(e => e.text.includes('Press me'));
    assert.ok(btn, 'button should be detected as an interactive element');

    const clickRes = await ctrl.click({ id: btn.id });
    assert.equal(clickRes.success, true);

    await new Promise(r => setTimeout(r, 300));
    const ev = await ctrl.evalCode({ code: `document.getElementById('log').textContent` });
    assert.equal(ev.success, true);
    assert.equal(ev.result, 'CLICKED');
  } finally {
    await ctrl.close();
    server.close();
  }
});

function startScrollServer() {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
      res.end(`<!doctype html><title>Scroll</title>
        <style>#box{height:100vh;overflow-y:auto}#fill{height:2000px}</style>
        <div id="box"><div id="fill"></div></div>`);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

test('headless Edge: scroll moves an inner scrollable container', async t => {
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

    await new Promise(r => setTimeout(r, 200));
    const after = await ctrl.evalCode({ code: `document.getElementById('box').scrollTop` });
    assert.ok(Number(after.result) > 0, `inner container should have scrolled, got scrollTop=${after.result}`);
  } finally {
    await ctrl.close();
    server.close();
  }
});

function startLinkServer() {
  return new Promise(resolve => {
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

test('headless Edge: clicking a link navigates to its target URL', async t => {
  if (!edgeAvailable()) return t.skip('Microsoft Edge / Chrome not installed');
  const ctrl = new BrowserController();
  const server = await startLinkServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const nav = await ctrl.navigate(base);
    assert.equal(nav.success, true, `navigate failed: ${nav.error}`);

    const link = ctrl.latestState.interactiveElements.find(e => e.tag === 'a' && e.href && e.href.includes('/next'));
    assert.ok(link, 'link should be detected as an interactive element');

    const clickRes = await ctrl.click({ id: link.id });
    assert.equal(clickRes.success, true);
    assert.ok(String(clickRes.url).includes('/next'), `expected navigation to /next, got ${clickRes.url}`);
  } finally {
    await ctrl.close();
    server.close();
  }
});

test('headless Edge: localhost HTTP + same-origin fetch works with web-security bypass OFF', async t => {
  if (!edgeAvailable()) return t.skip('Microsoft Edge / Chrome not installed');
  const ctrl = new BrowserController();
  const server = await startFixtureServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await ctrl.navigate(base);
    assert.equal(res.success, true, `navigate should succeed, got error: ${res.error}`);

    await new Promise(r => setTimeout(r, 600)); // let the fetch settle

    const ev = await ctrl.evalCode({ code: `document.getElementById('status').textContent` });
    assert.equal(ev.success, true, `eval failed: ${ev.error}`);
    assert.equal(ev.result, 'FETCH_OK', 'same-origin fetch should succeed with bypass off');
  } finally {
    await ctrl.close();
    server.close();
  }
});

test('headless Edge: listTabs() resolves real page titles (not empty strings)', async t => {
  if (!edgeAvailable()) return t.skip('Microsoft Edge / Chrome not installed');
  const ctrl = new BrowserController();
  const server = await startFixtureServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const nav = await ctrl.navigate(base);
    assert.equal(nav.success, true, `navigate failed: ${nav.error}`);

    await new Promise(r => setTimeout(r, 400)); // let the title settle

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

test('headless Edge: file:// workspace page still renders with bypass OFF', async t => {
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

test('persistent profile: expiring cookies survive a browser relaunch', async t => {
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
    const hit = cookies.find(c => c.name === 'sess_token');
    assert.ok(hit, 'expiring cookie should survive the relaunch');
    assert.equal(hit.value, 'persisted');
  } finally {
    await ctrl.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('getReadability extracts the main article content', async t => {
  if (!edgeAvailable()) return t.skip('Microsoft Edge / Chrome not installed');
  const ctrl = new BrowserController();
  const server = await startFixtureServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  const html =
    '<!doctype html><title>Readable</title><body>' +
    '<nav>Nav boilerplate links that should be ignored</nav>' +
    '<article><h1>Main Heading</h1><p>This is the substantive body text of the article.</p></article>' +
    '<footer>Footer boilerplate</footer></body>';
  server.removeAllListeners('request');
  server.on('request', (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
    res.end(html);
  });
  try {
    const nav = await ctrl.navigate(base);
    assert.equal(nav.success, true, `navigate failed: ${nav.error}`);
    const r = await ctrl.getReadability({ maxLength: 5000 });
    assert.equal(r.success, true);
    assert.ok(r.title.includes('Readable'), `title should be extracted, got: ${r.title}`);
    assert.ok(r.content.includes('Main Heading'), 'content should include the article heading');
    assert.ok(r.content.includes('substantive body'), 'content should include the article body');
    assert.ok(!r.content.includes('Nav boilerplate'), 'boilerplate/nav should be stripped');
  } finally {
    await ctrl.close();
    server.close();
  }
});

test('detectCaptcha finds a hCaptcha-style widget and none when absent', async t => {
  if (!edgeAvailable()) return t.skip('Microsoft Edge / Chrome not installed');
  const ctrl = new BrowserController();
  const server = await startFixtureServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  const withCaptcha =
    '<!doctype html><title>Captcha</title><body>' +
    '<div class="h-captcha" data-sitekey="x" style="width:300px;height:80px;"></div>' +
    '</body>';
  const withoutCaptcha = '<!doctype html><title>Plain</title><body><p>no captcha here</p></body>';
  try {
    server.removeAllListeners('request');
    server.on('request', (req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
      res.end(req.url.includes('plain') ? withoutCaptcha : withCaptcha);
    });

    await ctrl.navigate(base);
    const det = await ctrl.detectCaptcha();
    assert.equal(det.success, true);
    assert.equal(det.present, true, 'should detect the hCaptcha widget');
    assert.ok(['hcaptcha', 'recaptcha'].includes(det.kind), `kind should be set, got ${det.kind}`);

    await ctrl.navigate(`${base}?plain=1`);
    const none = await ctrl.detectCaptcha();
    assert.equal(none.present, false, 'should not detect captcha on plain page');
  } finally {
    await ctrl.close();
    server.close();
  }
});

test('browser presents a realistic UA and hides the automation marker (anti "may not be secure")', async t => {
  if (!edgeAvailable()) return t.skip('Microsoft Edge / Chrome not installed');
  const ctrl = new BrowserController();
  const server = await startFixtureServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await ctrl.navigate(base);
    const info = await ctrl.page.evaluate(() => ({
      ua: navigator.userAgent,
      webdriver: navigator.webdriver,
      languages: navigator.languages,
    }));
    // Google's "This browser or app may not be secure" block is triggered by a
    // HeadlessChrome UA and/or navigator.webdriver===true. Assert we look like a
    // normal browser.
    assert.ok(!/HeadlessChrome/i.test(info.ua), `UA should not advertise headless: ${info.ua}`);
    assert.ok(/Chrome\/|Edg\//i.test(info.ua), `UA should be a normal Chrome/Edge UA: ${info.ua}`);
    assert.equal(info.webdriver, false, 'navigator.webdriver should be false (not flagged as automated)');
  } finally {
    await ctrl.close();
    server.close();
  }
});

test('multi-tab switching updates the active page (preview follows the active tab)', async t => {
  if (!edgeAvailable()) return t.skip('Microsoft Edge / Chrome not installed');
  const ctrl = new BrowserController();
  const server = await startFixtureServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    // Tab 0
    await ctrl.navigate(base);
    // Open a second tab on a distinct URL
    await ctrl.openNewTab(`${base}?tab=2`);
    let tabs = await ctrl.listTabs();
    assert.equal(tabs.length, 2, 'should have two tabs');
    assert.equal(tabs[1].active, true, 'new tab should be active');

    // Switch back to tab 0 and confirm the active page changed.
    await ctrl.switchTab(0);
    tabs = await ctrl.listTabs();
    assert.equal(tabs[0].active, true, 'tab 0 should be active after switch');
    assert.equal(ctrl.page, ctrl.context.pages()[0], 'this.page should point to tab 0');
    assert.ok(ctrl.latestState.url.includes('tab=2') === false, 'preview state should reflect tab 0 URL');

    // Switch to tab 1 again.
    await ctrl.switchToTab(1);
    tabs = await ctrl.listTabs();
    assert.equal(tabs[1].active, true, 'tab 1 should be active after switching back');
    assert.equal(ctrl.page, ctrl.context.pages()[1], 'this.page should point to tab 1');
    assert.ok(ctrl.latestState.url.includes('tab=2'), 'preview state should reflect tab 1 URL');

    // Closing the active tab should fall back to a remaining tab.
    await ctrl.closeTab(1);
    tabs = await ctrl.listTabs();
    assert.equal(tabs.length, 1, 'one tab should remain after close');
    assert.equal(ctrl.page, ctrl.context.pages()[0], 'this.page should fall back to the remaining tab');
  } finally {
    await ctrl.close();
    server.close();
  }
});

test('a new tab opened in the real browser (context.newPage) becomes the active preview', async t => {
  if (!edgeAvailable()) return t.skip('Microsoft Edge / Chrome not installed');
  const ctrl = new BrowserController();
  const server = await startFixtureServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await ctrl.navigate(base);
    const before = ctrl.page.url();
    assert.ok(before.startsWith(base), 'initial page should be the fixture');

    // Simulate a real-browser new tab (e.g. Ctrl+T): create a page directly on
    // the context. The controller should auto-activate it.
    const newPage = await ctrl.context.newPage();
    await newPage.goto(`${base}?real=1`, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    await new Promise(r => setTimeout(r, 600)); // allow auto-subscribe + capture

    assert.equal(ctrl.page, newPage, 'controller should auto-activate the real-browser new tab');
    assert.ok(ctrl.latestState.url.includes('real=1'), 'preview should reflect the new tab URL');
  } finally {
    await ctrl.close();
    server.close();
  }
});

test('a link that opens a popup (target=_blank) auto-activates the popup page', async t => {
  if (!edgeAvailable()) return t.skip('Microsoft Edge / Chrome not installed');
  const ctrl = new BrowserController();
  const server = await startFixtureServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  const html =
    '<!doctype html><title>PopupSrc</title><body>' +
    `<a id="pop" href="${base}?popup=1" target="_blank">open popup</a>` +
    '</body>';
  try {
    server.removeAllListeners('request');
    server.on('request', (req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
      res.end(html);
    });
    await ctrl.navigate(base);
    await ctrl.page.click('#pop', { timeout: 5000 });
    await new Promise(r => setTimeout(r, 800)); // allow popup + auto-subscribe + capture

    const pages = ctrl.context.pages();
    assert.equal(pages.length, 2, 'should be two pages after popup');
    const popup = pages.find(p => p.url().includes('popup=1'));
    assert.ok(popup, 'popup page should exist');
    assert.equal(ctrl.page, popup, 'controller should auto-activate the popup page');
    assert.ok(ctrl.latestState.url.includes('popup=1'), 'preview should reflect the popup URL');
  } finally {
    await ctrl.close();
    server.close();
  }
});

test('headless Edge: human-like hover, right-click, double-click, drag, and mouse wheel', async t => {
  if (!edgeAvailable()) return t.skip('Microsoft Edge / Chrome not installed');
  const ctrl = new BrowserController();
  const server = await startFixtureServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  const html = `<!doctype html><title>MouseLab</title><body>
    <div id="menu" onmouseenter="document.getElementById('submenu').style.display='inline-block'" style="display:inline-block;padding:10px;border:1px solid #000;">Menu Trigger</div>
    <button id="submenu" style="display:none;" onclick="document.getElementById('out').textContent='HOVER_CLICKED'">SubItem</button>
    <div id="target" oncontextmenu="event.preventDefault();this.dataset.ctx='1'" ondblclick="this.dataset.dbl='1'" style="width:120px;height:40px;border:1px solid #333;margin-top:10px;" tabindex="0">Target Box</div>
    <div id="dragSrc" role="slider" style="width:60px;height:30px;background:#ccc;margin-top:10px;">DragMe</div>
    <canvas id="pad" width="200" height="100" style="border:1px solid #666;display:block;margin-top:10px;"></canvas>
    <div id="out">init</div>
    <script>
      window.dragEvents = [];
      const src = document.getElementById('dragSrc');
      src.addEventListener('mousedown', () => window.dragEvents.push('down'));
      document.addEventListener('mousemove', () => { if (window.dragEvents.includes('down')) window.dragEvents.push('move'); });
      document.addEventListener('mouseup', () => { if (window.dragEvents.includes('down')) window.dragEvents.push('up'); });
      window.wheelTotal = 0;
      document.getElementById('pad').addEventListener('wheel', e => { window.wheelTotal += e.deltaY; }, { passive: true });
    </script>
  </body>`;
  try {
    server.removeAllListeners('request');
    server.on('request', (req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
      res.end(html);
    });

    await ctrl.navigate(base);
    // 1. Hover reveals submenu button in interactiveElements
    const menuEl = ctrl.latestState.interactiveElements.find(e => e.text.includes('Menu Trigger'));
    assert.ok(menuEl, 'onmouseenter menu trigger should be captured in interactiveElements');
    const hov = await ctrl.hover({ id: menuEl.id });
    assert.equal(hov.success, true);
    const subEl = ctrl.latestState.interactiveElements.find(e => e.text.includes('SubItem'));
    assert.ok(subEl, 'hovered submenu button should become visible and indexed');
    await ctrl.click({ id: subEl.id });
    const out = await ctrl.evalCode({ code: `document.getElementById('out').textContent` });
    assert.equal(out.result, 'HOVER_CLICKED');

    // 2. Right-click + double-click on target box
    const boxEl = ctrl.latestState.interactiveElements.find(e => e.text.includes('Target Box'));
    assert.ok(boxEl, 'target box should be captured');
    await ctrl.click({ id: boxEl.id, button: 'right' });
    await ctrl.click({ id: boxEl.id, clickCount: 2 });
    const flags = await ctrl.evalCode({
      code: `({ ctx: document.getElementById('target').dataset.ctx, dbl: document.getElementById('target').dataset.dbl })`,
    });
    assert.deepEqual(JSON.parse(flags.result), { ctx: '1', dbl: '1' });

    // 3. Drag element by ID to coordinates
    const dragEl = ctrl.latestState.interactiveElements.find(e => e.text.includes('DragMe'));
    assert.ok(dragEl, 'draggable element should be captured');
    const dragRes = await ctrl.drag({ fromId: dragEl.id, toX: 300, toY: 220, steps: 10, durationMs: 60 });
    assert.equal(dragRes.success, true);
    const dragEvs = await ctrl.evalCode({ code: `window.dragEvents` });
    const parsedDrag = JSON.parse(dragEvs.result);
    assert.ok(parsedDrag.includes('down') && parsedDrag.includes('move') && parsedDrag.includes('up'));

    // 4. Real mouse wheel event on <canvas>
    const canvasEl = ctrl.latestState.interactiveElements.find(e => e.tag === 'canvas');
    assert.ok(canvasEl, 'canvas element should be captured');
    await ctrl.mouseWheel({ x: canvasEl.x, y: canvasEl.y, deltaY: 180 });
    const wheelRes = await ctrl.evalCode({ code: `window.wheelTotal` });
    assert.ok(Number(wheelRes.result) > 0, `expected positive wheel deltaY on canvas, got ${wheelRes.result}`);
  } finally {
    await ctrl.close();
    server.close();
  }
});
