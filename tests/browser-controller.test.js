import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BrowserController } from '../server/browser/browserController.js';

function mkworkspace() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'browser-ctrl-'));
}

test('resolveTargetUrl maps common inputs safely', () => {
  const dir = mkworkspace();
  try {
    const ctrl = new BrowserController(dir);
    assert.equal(ctrl.resolveTargetUrl('3000'), 'http://localhost:3000');
    assert.equal(ctrl.resolveTargetUrl(':3000'), 'http://localhost:3000');
    assert.equal(ctrl.resolveTargetUrl('localhost:9999'), 'http://localhost:9999');
    assert.equal(ctrl.resolveTargetUrl('about:blank'), 'about:blank');

    const relFile = path.join(dir, 'x.html');
    fs.writeFileSync(relFile, '<html></html>');
    assert.equal(ctrl.resolveTargetUrl('x.html'), `file://${relFile.replace(/\\/g, '/')}`);

    const wsFile = `file://${path.join(dir, 'a.html').replace(/\\/g, '/')}`;
    assert.equal(ctrl.resolveTargetUrl('https://harness.workspace/ws/a.html'), wsFile);

    assert.equal(ctrl.resolveTargetUrl('example.com'), 'http://example.com');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function fakeNavPage() {
  return {
    url: () => 'http://bad.example',
    goto: async () => {
      throw new Error('net::ERR_CONNECTION_REFUSED');
    },
    waitForLoadState: async () => {},
  };
}

function okNavPage() {
  return {
    url: () => 'http://ok.example',
    goto: async () => {},
    waitForLoadState: async () => {},
  };
}

test('navigate reports failure (not success) when the navigation throws', async () => {
  const ctrl = new BrowserController(mkworkspace());
  ctrl.ensurePage = async () => fakeNavPage();
  ctrl.captureState = async () => ({
    url: 'http://bad.example',
    title: 't',
    scrollY: 0,
    interactiveElements: [],
    textSummary: '',
    error: null,
  });
  ctrl.formatBrowserState = () => 'summary';
  const res = await ctrl.navigate('http://bad.example');
  assert.equal(res.success, false);
  assert.ok(res.error, 'nav error should be surfaced');
});

test('navigate succeeds when no error occurs', async () => {
  const ctrl = new BrowserController(mkworkspace());
  ctrl.ensurePage = async () => okNavPage();
  ctrl.captureState = async () => ({
    url: 'http://ok.example',
    title: 't',
    scrollY: 0,
    interactiveElements: [],
    textSummary: '',
    error: null,
  });
  ctrl.formatBrowserState = () => 'summary';
  const res = await ctrl.navigate('http://ok.example');
  assert.equal(res.success, true);
  assert.equal(res.error, undefined);
});

test('_elementCoordsById asks the page for the element and tolerates failure', async () => {
  const ctrl = new BrowserController(mkworkspace());
  let requested = null;
  const fakePage = {
    evaluate: async (fn, arg) => {
      requested = arg;
      return { x: 10, y: 20 };
    },
  };
  const coords = await ctrl._elementCoordsById(fakePage, 5);
  assert.equal(requested, '5');
  assert.deepEqual(coords, { x: 10, y: 20 });
  const brokenPage = { evaluate: async () => Promise.reject(new Error('nope')) };
  assert.equal(await ctrl._elementCoordsById(brokenPage, 7), null);
});

test('_serializeWrite queues disk writes so they never interleave', async () => {
  const dir = mkworkspace();
  try {
    const ctrl = new BrowserController(dir);
    const p = path.join(dir, 'a.txt');
    await ctrl._serializeWrite(() => fs.promises.writeFile(p, 'first'));
    await ctrl._serializeWrite(() => fs.promises.writeFile(p, 'second'));
    assert.equal(fs.readFileSync(p, 'utf-8'), 'second');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('dialog and web-security defaults are safe; setters reflect them', () => {
  const ctrl = new BrowserController(mkworkspace());
  assert.equal(ctrl.autoAcceptDialogs, false);
  assert.equal(ctrl.disableWebSecurity, false);
  assert.equal(ctrl.setAutoAcceptDialogs(true).autoAcceptDialogs, true);
  assert.equal(ctrl.setDisableWebSecurity(true).disableWebSecurity, true);
});

test('ensureBrowser is single-flight under concurrent calls', async () => {
  const ctrl = new BrowserController(mkworkspace());
  let launches = 0;
  ctrl._launch = async () => {
    launches += 1;
    await new Promise(r => setTimeout(r, 30));
    return { connected: true };
  };
  const [a, b] = await Promise.all([ctrl.ensureBrowser(), ctrl.ensureBrowser()]);
  assert.equal(launches, 1);
  assert.equal(a, b);
});

test('_cdpFor rebinds when the active page changes', async () => {
  const ctrl = new BrowserController(mkworkspace());
  const mkSess = () => ({ detach: async () => {}, send: async () => {}, on: () => {} });
  const sessA = mkSess();
  const sessB = mkSess();
  const pageA = { isClosed: () => false };
  const pageB = { isClosed: () => false };
  ctrl.context = { newCDPSession: async p => (p === pageA ? sessA : sessB) };
  assert.equal(await ctrl._cdpFor(pageA), sessA);
  assert.equal(await ctrl._cdpFor(pageB), sessB);
  assert.equal(await ctrl._cdpFor(pageA), sessA);
});

test('_withRetry retries transient failures then succeeds', async () => {
  const ctrl = new BrowserController(mkworkspace());
  let calls = 0;
  const out = await ctrl._withRetry(
    async () => {
      calls += 1;
      if (calls < 3) throw new Error('transient');
      return 'ok';
    },
    { attempts: 4, delayMs: 1 },
  );
  assert.equal(out, 'ok');
  assert.equal(calls, 3);
});

test('_retry alias works for back-compat', async () => {
  const ctrl = new BrowserController(mkworkspace());
  let calls = 0;
  const out = await ctrl._retry(
    async () => {
      calls += 1;
      if (calls < 2) throw new Error('again');
      return 'done';
    },
    { attempts: 3, delayMs: 1 },
  );
  assert.equal(out, 'done');
});

test('setProfileDir resolves and creates a persistent profile directory', () => {
  const ws = mkworkspace();
  try {
    const ctrl = new BrowserController(ws);
    assert.equal(ctrl.profileDir, null);
    const prof = path.join(ws, 'nested', 'profile');
    const res = ctrl.setProfileDir(prof);
    assert.ok(res.profileDir, 'returns the resolved profileDir');
    assert.equal(ctrl.profileDir, path.resolve(prof));
    assert.ok(fs.existsSync(ctrl.profileDir), 'profile directory is created');
    // null disables persistence
    ctrl.setProfileDir(null);
    assert.equal(ctrl.profileDir, null);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }

  test('setProxy stores a normalized proxy and clears it', () => {
    const ctrl = new BrowserController(mkworkspace());
    const res = ctrl.setProxy({ server: 'gateway.example.com:3128', username: 'u', password: 'p' });
    assert.ok(res.proxy, 'proxy should be returned');
    assert.equal(res.proxy.server, 'gateway.example.com:3128');
    assert.equal(res.proxy.username, 'u');
    assert.equal(res.proxy.password, 'p');
    // Clear
    const cleared = ctrl.setProxy(null);
    assert.equal(cleared.proxy, null);
    assert.equal(ctrl.proxy, null);
  });

  test('setProxy ignores invalid/empty server', () => {
    const ctrl = new BrowserController(mkworkspace());
    const res = ctrl.setProxy({ username: 'x' }); // no server
    assert.equal(res.proxy, null);
    assert.equal(ctrl.proxy, null);
  });

  test('rotateProxy without a running browser updates proxy state and rotation count', async () => {
    const ctrl = new BrowserController(mkworkspace());
    const before = ctrl._proxyRotationCount;
    const res = await ctrl.rotateProxy({ server: 'proxy.example.com:8080' });
    assert.equal(res.proxy.server, 'proxy.example.com:8080');
    assert.equal(res.rotationCount, before + 1);
  });
});

function createMockMousePage() {
  const calls = [];
  const state = {
    url: () => 'http://example.test',
    title: async () => 'Test Page',
    evaluate: async (fn, arg) => {
      if (arg !== undefined) {
        return { x: 120, y: 240 };
      }
      return { scrollY: 0, interactiveElements: [], textSummary: '' };
    },
    screenshot: async () => Buffer.from(''),
    waitForLoadState: async () => {},
    locator: () => ({
      first: () => ({
        count: async () => 0,
      }),
    }),
    mouse: {
      move: async (x, y) => calls.push({ op: 'move', x, y }),
      click: async (x, y, opts) => calls.push({ op: 'click', x, y, opts }),
      down: async opts => calls.push({ op: 'down', opts }),
      up: async opts => calls.push({ op: 'up', opts }),
      wheel: async (dx, dy) => calls.push({ op: 'wheel', dx, dy }),
    },
  };
  return { page: state, calls };
}

test('_humanMousePath produces curved trajectory ending on exact target', () => {
  const ctrl = new BrowserController(mkworkspace());
  const pts = ctrl._humanMousePath(10, 20, 410, 320, { steps: 16 });
  assert.equal(pts.length, 17);
  assert.deepEqual(pts[0], [10, 20]);
  assert.deepEqual(pts[pts.length - 1], [410, 320]);
  // Midpoint should deviate slightly from straight line due to human arc
  const mid = pts[8];
  const linearY = 20 + (320 - 20) * 0.5;
  assert.notEqual(mid[1], linearY);
});

test('clickCoords supports button and clickCount with human mouse movement', async () => {
  const ctrl = new BrowserController(mkworkspace());
  const { page, calls } = createMockMousePage();
  ctrl.ensurePage = async () => page;
  ctrl.captureState = async () => ({
    url: 'http://example.test',
    title: 'Test',
    scrollY: 0,
    interactiveElements: [],
    textSummary: '',
    error: null,
  });

  const res = await ctrl.clickCoords({ x: 300, y: 200, button: 'right', clickCount: 2 });
  assert.equal(res.success, true);
  assert.equal(res.button, 'right');
  assert.equal(res.clickCount, 2);
  const clickCall = calls.find(c => c.op === 'click');
  assert.ok(clickCall);
  assert.equal(clickCall.x, 300);
  assert.equal(clickCall.y, 200);
  assert.deepEqual(clickCall.opts, { button: 'right', clickCount: 2 });
});

test('dispatchMouseEvent moves before mousedown/mouseup and passes positional args to wheel', async () => {
  const ctrl = new BrowserController(mkworkspace());
  const { page, calls } = createMockMousePage();
  ctrl.ensurePage = async () => page;

  await ctrl.dispatchMouseEvent({ type: 'mousedown', x: 55, y: 75, button: 'left' });
  await ctrl.dispatchMouseEvent({ type: 'mouseup', x: 155, y: 175, button: 'left' });
  await ctrl.dispatchMouseEvent({ type: 'wheel', x: 250, y: 350, deltaX: 12, deltaY: -120 });

  assert.deepEqual(calls[0], { op: 'move', x: 55, y: 75 });
  assert.equal(calls[1].op, 'down');
  assert.deepEqual(calls[2], { op: 'move', x: 155, y: 175 });
  assert.equal(calls[3].op, 'up');
  assert.deepEqual(calls[4], { op: 'move', x: 250, y: 350 });
  assert.deepEqual(calls[5], { op: 'wheel', dx: 12, dy: -120 });
});

test('drag resolves element IDs and mouseWheel/mouseButton dispatch real mouse events', async () => {
  const ctrl = new BrowserController(mkworkspace());
  const { page, calls } = createMockMousePage();
  ctrl.ensurePage = async () => page;
  ctrl.captureState = async () => ({
    url: 'http://example.test',
    title: 'Test',
    scrollY: 120,
    interactiveElements: [],
    textSummary: '',
    error: null,
  });

  const dragRes = await ctrl.drag({ fromId: 2, toX: 400, toY: 260, steps: 6, durationMs: 10 });
  assert.equal(dragRes.success, true);
  assert.deepEqual(dragRes.from, { x: 120, y: 240 });
  assert.deepEqual(dragRes.to, { x: 400, y: 260 });
  assert.ok(calls.some(c => c.op === 'down'));
  assert.ok(calls.some(c => c.op === 'up'));

  calls.length = 0;
  const wheelRes = await ctrl.mouseWheel({ x: 320, y: 240, deltaX: 0, deltaY: 240 });
  assert.equal(wheelRes.success, true);
  assert.equal(wheelRes.scrollY, 120);
  assert.deepEqual(calls[calls.length - 1], { op: 'wheel', dx: 0, dy: 240 });

  calls.length = 0;
  const btnRes = await ctrl.mouseButton({ action: 'down', x: 90, y: 95, button: 'middle' });
  assert.equal(btnRes.success, true);
  assert.equal(btnRes.action, 'down');
  assert.equal(btnRes.button, 'middle');
  assert.equal(calls[calls.length - 1].op, 'down');
});

test('ToolRegistry exposes all human-like mouse tools across CODE, DEBUG, and RESEARCHER modes', async () => {
  const { ToolRegistry } = await import('../server/tools/index.js');
  const reg = new ToolRegistry(mkworkspace());
  for (const mode of ['CODE', 'DEBUG', 'RESEARCHER']) {
    const names = new Set(reg.getToolSchemas(mode).map(t => t.name));
    for (const expected of [
      'browser_click',
      'browser_click_coords',
      'browser_hover',
      'browser_mouse_move',
      'browser_mouse_drag',
      'browser_mouse_wheel',
      'browser_mouse_button',
    ]) {
      assert.ok(names.has(expected), `Expected ${expected} to be registered in ${mode} mode`);
    }
  }
  const clickSchema = reg.getToolSchemas('CODE').find(t => t.name === 'browser_click');
  assert.ok(clickSchema.parameters.properties.button);
  assert.ok(clickSchema.parameters.properties.click_count);
});

test('_detectInstalledBrowserVersion picks highest version folder and _defaultUserAgent matches', () => {
  const ws = mkworkspace();
  const appDir = path.join(ws, 'Edge', 'Application');
  fs.mkdirSync(path.join(appDir, '133.0.3065.59'), { recursive: true });
  fs.mkdirSync(path.join(appDir, '135.0.3179.12'), { recursive: true });
  const fakeExe = path.join(appDir, 'msedge.exe');
  fs.writeFileSync(fakeExe, '');
  try {
    const ctrl = new BrowserController(ws);
    ctrl.findEdgeExecutable = () => fakeExe;
    assert.equal(ctrl._detectInstalledBrowserVersion(fakeExe), '135.0.3179.12');
    const ua = ctrl._defaultUserAgent();
    assert.ok(ua.includes('Chrome/135.0.0.0'), `expected Chrome/135.0.0.0 in ${ua}`);
    assert.ok(ua.includes('Edg/135.0.0.0'), `expected Edg/135.0.0.0 in ${ua}`);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('openExternal rejects blank, invalid, and non-http(s) URLs', async () => {
  const ctrl = new BrowserController(mkworkspace());
  await assert.rejects(() => ctrl.openExternal({ url: 'about:blank' }), /Navigate to an http\/https page/);
  await assert.rejects(() => ctrl.openExternal({ url: 'file:///C:/Windows/win.ini' }), /Only http and https/);
  await assert.rejects(() => ctrl.openExternal({ url: 'not-a-valid-url' }), /Invalid URL/);
});
