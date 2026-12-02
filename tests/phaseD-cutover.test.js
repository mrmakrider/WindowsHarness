import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createApp, resolveUiDir } from '../server/app.js';
import { createFeatureFlags } from '../public/src/shared/featureFlags.js';
import { createAgentStateReducer } from '../public/src/shared/agentStates.js';
import { createWidgetRegistry } from '../public/src/shared/widgetRegistry.js';
import { createSandboxBridge, ENVELOPE_FLAG } from '../public/src/shared/sandboxBridge.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeDeps(uiMode) {
  const tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-phased-'));
  const registry = {
    workspaceRoot: tmpWs,
    setWorkspace() {},
    resolvePath: rel => path.resolve(tmpWs, rel),
    getAllTools: () => [],
  };
  return {
    rootDir: ROOT_DIR,
    uiMode,
    userDataDir: tmpWs,
    activeWorkspace: tmpWs,
    toolRegistry: registry,
    terminalSession: { resizeCwd() {}, getState: () => ({ alive: false }) },
    automationsScheduler: { list: () => [] },
    agentEngine: { getStatus: () => ({ running: false }) },
  };
}

function getText(baseUrl, reqPath) {
  return new Promise((resolve, reject) => {
    http
      .get(`${baseUrl}${reqPath}`, res => {
        let data = '';
        res.on('data', chunk => {
          data += chunk;
        });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
      })
      .on('error', reject);
  });
}

test('Phase D: resolveUiDir supports classic and built dist/ui cutover modes', () => {
  const distDir = path.join(ROOT_DIR, 'dist', 'ui');
  const distBuilt =
    fs.existsSync(path.join(distDir, 'index.html')) && fs.existsSync(path.join(distDir, 'js', 'cockpit.js'));
  assert.equal(distBuilt, true, 'npm run build:ui should emit self-contained dist/ui with js/cockpit.js');

  assert.equal(resolveUiDir(ROOT_DIR, 'classic'), path.join(ROOT_DIR, 'public'));
  assert.equal(resolveUiDir(ROOT_DIR, 'dist'), distDir);
  assert.equal(resolveUiDir(ROOT_DIR, 'auto'), distDir);
});

test('Phase D: Express serves both built dist/ui and classic public runtimes cleanly', async () => {
  for (const mode of ['dist', 'classic']) {
    const app = createApp(makeDeps(mode));
    const server = await new Promise(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;
    try {
      const home = await getText(baseUrl, '/');
      assert.equal(home.status, 200, `${mode} / should return 200`);
      assert.ok(home.body.includes('Windows Harness'), `${mode} / should serve app HTML`);

      const cockpit = await getText(baseUrl, '/js/cockpit.js');
      assert.equal(cockpit.status, 200, `${mode} /js/cockpit.js should be served`);
      assert.ok(cockpit.body.includes('initHarnessCockpit'));

      const ff = await getText(baseUrl, '/src/shared/featureFlags.js');
      assert.equal(ff.status, 200, `${mode} /src/shared/featureFlags.js should be served`);

      const dompurify = await getText(baseUrl, '/vendor/dompurify/purify.min.js');
      assert.equal(dompurify.status, 200, `${mode} /vendor/dompurify/purify.min.js should be served`);
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  }
});

test('Phase D: featureFlags, agentStates, widgetRegistry, and sandboxBridge wire together cleanly', () => {
  const store = new Map([['harness.feature.sandboxBridge', '0']]);
  const flags = createFeatureFlags({
    get: k => store.get(k) ?? null,
    defaults: { cockpit: true, agentStates: true, widgetRegistry: true, sandboxBridge: true },
  });
  assert.equal(flags.enabled('cockpit'), true);
  assert.equal(flags.enabled('agentStates'), true);
  assert.equal(flags.enabled('sandboxBridge'), false, 'explicit storage disable must override default');
  assert.equal(flags.migration.fsm, false, 'migration subflags remain disabled by default');

  const fsm = createAgentStateReducer();
  assert.equal(fsm.apply('s1', 'starting').ok, true);
  assert.equal(fsm.apply('s1', 'running').ok, true);
  assert.equal(fsm.apply('s1', 'done').ok, true);

  const widgets = createWidgetRegistry();
  widgets.register({ id: 'w-git', name: 'Review Diff', tags: ['git', 'review'] });
  assert.equal(widgets.search('git').length, 1);

  const handled = [];
  const bridge = createSandboxBridge({
    allowedTypes: ['ready', 'resize'],
    onMessage: (t, d) => handled.push([t, d]),
  });
  assert.equal(bridge.handle({ [ENVELOPE_FLAG]: 1, type: 'resize', id: 'm1', data: { height: 220 } }).ok, true);
  assert.equal(bridge.handle({ [ENVELOPE_FLAG]: 1, type: 'evil', id: 'm2', data: {} }).ok, false);
  assert.deepEqual(handled, [['resize', { height: 220 }]]);
});
