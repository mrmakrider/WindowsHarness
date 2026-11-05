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

test('navigate reports failure (not success) when the navigation throws', async () => {
  const dir = mkworkspace();
  try {
    const ctrl = new BrowserController(dir);
    const fakePage = {
      url: () => 'http://bad.example',
      goto: async () => {
        throw new Error('net::ERR_CONNECTION_REFUSED');
      },
      waitForNetworkIdle: async () => {},
    };
    ctrl.ensurePage = async () => fakePage;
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
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('navigate succeeds when no error occurs', async () => {
  const dir = mkworkspace();
  try {
    const ctrl = new BrowserController(dir);
    const fakePage = {
      url: () => 'http://ok.example',
      goto: async () => {},
      waitForNetworkIdle: async () => {},
    };
    ctrl.ensurePage = async () => fakePage;
    ctrl.captureState = async () => ({ url: 'http://ok.example', title: 't', scrollY: 0, interactiveElements: [], textSummary: '', error: null });
    ctrl.formatBrowserState = () => 'summary';

    const res = await ctrl.navigate('http://ok.example');
    assert.equal(res.success, true);
    assert.equal(res.error, undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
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
  assert.equal(ctrl.autoAcceptDialogs, false); // dismiss by default
  assert.equal(ctrl.disableWebSecurity, false); // bypass off by default
  assert.equal(ctrl.setAutoAcceptDialogs(true).autoAcceptDialogs, true);
  assert.equal(ctrl.setDisableWebSecurity(true).disableWebSecurity, true);
});

test('ensureBrowser is single-flight under concurrent calls', async () => {
  const ctrl = new BrowserController(mkworkspace());
  let launches = 0;
  ctrl._launch = async () => {
    launches += 1;
    await new Promise((r) => setTimeout(r, 30));
    return { connected: true };
  };
  const [a, b] = await Promise.all([ctrl.ensureBrowser(), ctrl.ensureBrowser()]);
  assert.equal(launches, 1);
  assert.equal(a, b);
});

test('ensureCDP rebinds when the active tab changed', async () => {
  const ctrl = new BrowserController(mkworkspace());
  let made = 0;
  const mkPage = () => ({
    createCDPSession: async () => {
      made += 1;
      return { connection: { isConnected: () => true }, send: async () => {}, on: () => {} };
    },
  });
  const p1 = mkPage();
  const p2 = mkPage();
  ctrl.ensurePage = async () => p1;
  const s1 = await ctrl.ensureCDP();
  ctrl.ensurePage = async () => p2; // simulate tab switch
  const s2 = await ctrl.ensureCDP();
  assert.notEqual(s1, s2);
  assert.equal(made, 2);
});

test('_retry retries transient failures then succeeds', async () => {
  const ctrl = new BrowserController(mkworkspace());
  let calls = 0;
  const out = await ctrl._retry(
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

test('_retry gives up after exhausting attempts', async () => {
  const ctrl = new BrowserController(mkworkspace());
  await assert.rejects(
    () => ctrl._retry(async () => Promise.reject(new Error('persistent')), { attempts: 2, delayMs: 1 }),
    /persistent/,
  );
});

test('_waitForVisible returns visibility status without throwing', async () => {
  const ctrl = new BrowserController(mkworkspace());
  const okPage = { waitForSelector: async () => {} };
  const badPage = { waitForSelector: async () => Promise.reject(new Error('timeout')) };
  assert.equal(await ctrl._waitForVisible(okPage, '#x', 100), true);
  assert.equal(await ctrl._waitForVisible(badPage, '#x', 50), false);
  assert.equal(await ctrl._waitForVisible(okPage, '', 50), true);
});
