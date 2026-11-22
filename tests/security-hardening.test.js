import { test } from 'node:test';
import assert from 'node:assert';
import os from 'os';
import path from 'path';
import fs from 'fs';
import { isBlockedProxyHost } from '../server/lib/security.js';
import { isPrivateHost, isAllowedCloneUrl, ToolRegistry } from '../server/tools/index.js';
import { securityHeadersMiddleware } from '../server/middleware/securityHeaders.js';

test('isPrivateHost classifies private/reserved ranges', () => {
  assert.equal(isPrivateHost('localhost'), true);
  assert.equal(isPrivateHost('127.0.0.1'), true);
  assert.equal(isPrivateHost('0.0.0.0'), true);
  assert.equal(isPrivateHost('10.0.0.5'), true);
  assert.equal(isPrivateHost('172.16.0.1'), true);
  assert.equal(isPrivateHost('172.31.255.255'), true);
  assert.equal(isPrivateHost('192.168.1.1'), true);
  assert.equal(isPrivateHost('169.254.169.254'), true); // cloud metadata
  assert.equal(isPrivateHost('100.64.0.1'), true); // CGNAT
  assert.equal(isPrivateHost('8.8.8.8'), false);
  assert.equal(isPrivateHost('example.com'), false);
  assert.equal(isPrivateHost(''), true); // empty treated as not-remote
});

test('isAllowedCloneUrl rejects unsafe schemes/hosts, allows safe ones', () => {
  assert.equal(isAllowedCloneUrl(''), false);
  assert.equal(isAllowedCloneUrl('file:///etc/passwd'), false);
  assert.equal(isAllowedCloneUrl('http://127.0.0.1/repo.git'), false);
  assert.equal(isAllowedCloneUrl('https://192.168.0.5/repo.git'), false);
  assert.equal(isAllowedCloneUrl('https://169.254.169.254/repo.git'), false);
  assert.equal(isAllowedCloneUrl('https://github.com/org/repo.git'), true);
  assert.equal(isAllowedCloneUrl('git@github.com:org/repo.git'), true); // scp-style
});

test('isBlockedProxyHost allows loopback, blocks other private ranges', () => {
  assert.equal(isBlockedProxyHost('localhost'), false);
  assert.equal(isBlockedProxyHost('127.0.0.1'), false);
  assert.equal(isBlockedProxyHost('::1'), false);
  assert.equal(isBlockedProxyHost('10.0.0.5'), true);
  assert.equal(isBlockedProxyHost('192.168.1.1'), true);
  assert.equal(isBlockedProxyHost('169.254.169.254'), true);
  assert.equal(isBlockedProxyHost('8.8.8.8'), false);
  assert.equal(isBlockedProxyHost('example.com'), false);
});

test('assertInsideWorkspace rejects out-of-workspace and prefix-confusable paths', () => {
  const root = path.join(os.tmpdir(), 'wh-sandbox-test-' + Date.now());
  const registry = new ToolRegistry(root);

  // Valid in-workspace paths pass (even when files do not exist yet).
  assert.doesNotThrow(() => registry.assertInsideWorkspace(path.join(root, 'src', 'app.js')));
  assert.doesNotThrow(() => registry.assertInsideWorkspace('src/app.js'));

  // Prefix-confusable sibling must be rejected (C:\proj-other is NOT inside C:\proj).
  assert.throws(() => registry.assertInsideWorkspace(root + '-other' + path.sep + 'x.txt'));
  assert.throws(() => registry.assertInsideWorkspace(root + '-other'));

  // Absolute paths outside the workspace must be rejected.
  assert.throws(() => registry.assertInsideWorkspace('/outside/workspace/file.txt'));

  // Full Access lifts the restriction.
  assert.doesNotThrow(() => registry.assertInsideWorkspace('/outside/workspace/file.txt', true));
});

test('shell refuses risky commands unless confirmRisky or Full Access', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-risky-'));
  const registry = new ToolRegistry(dir);

  // git push is flagged risky (not blocked).
  const risky = await registry.executeTool('shell', { command: 'git push origin main' }, { fullAccess: false });
  assert.ok(risky.error, 'risky command should be refused without Full Access');
  assert.ok(risky.error.includes('risky'), 'error should cite the risky classification');
  assert.ok(risky.guardrail && risky.guardrail.risky, 'guardrail should be attached');

  // confirmRisky:true allows it through to execution (it will fail at the git
  // layer, but not at the guardrail).
  const confirmed = await registry.executeTool(
    'shell',
    { command: 'git push origin main', confirmRisky: true },
    { fullAccess: false },
  );
  assert.ok(
    !confirmed.error || confirmed.error.includes('git'),
    'with confirmRisky, the command proceeds (git-level result expected)',
  );

  // Full Access also lifts the refusal.
  const full = await registry.executeTool('shell', { command: 'git push origin main' }, { fullAccess: true });
  assert.ok(!full.error || full.error.includes('git'), 'Full Access allows risky commands');

  // Benign commands are unaffected.
  const benign = await registry.executeTool('shell', { command: 'echo ok' }, { fullAccess: false });
  assert.ok(!benign.error, 'benign command should run');
});

test('securityHeadersMiddleware sets CSP permitting required fonts, scripts, and inline styles', () => {
  const mw = securityHeadersMiddleware();
  const headers = {};
  const res = {
    setHeader(name, value) {
      headers[name.toLowerCase()] = value;
    },
  };
  let nextCalled = false;
  mw({}, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true, 'middleware should invoke next()');
  const csp = headers['content-security-policy'];
  assert.ok(csp, 'Content-Security-Policy header must be present');
  assert.ok(csp.includes("'unsafe-inline'"), 'CSP must allow unsafe-inline for UI scripts & styles');
  assert.ok(csp.includes('https://fonts.googleapis.com'), 'CSP must allow Google Fonts stylesheets');
  assert.ok(csp.includes('https://fonts.gstatic.com'), 'CSP must allow Google Fonts webfonts');
  assert.ok(csp.includes('https://cdn.jsdelivr.net'), 'CSP must allow jsDelivr for CodeMirror & Mermaid');
  assert.equal(headers['x-content-type-options'], 'nosniff');
  assert.equal(headers['x-frame-options'], 'SAMEORIGIN');
});
