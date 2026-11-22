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
