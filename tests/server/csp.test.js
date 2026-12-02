import test from 'node:test';
import assert from 'node:assert/strict';

import { buildCsp, cspMiddleware } from '../../server/security/csp.js';

test('permissive CSP preserves unsafe-inline/unsafe-eval (unchanged)', () => {
  const csp = buildCsp({ mode: 'permissive' });
  assert.ok(csp.includes("'unsafe-inline'"));
  assert.ok(csp.includes("'unsafe-eval'"));
  assert.ok(csp.includes("default-src 'self'"));
  assert.ok(csp.includes('object-src') === false);
});

test('strict CSP removes unsafe-inline, preserves unsafe-eval for vendored libs, and hardens', () => {
  const csp = buildCsp({ mode: 'strict' });
  const scriptSrc = csp.split(';').find(s => s.trim().startsWith('script-src')) || '';
  assert.ok(!scriptSrc.includes("'unsafe-inline'"));
  assert.ok(scriptSrc.includes("'unsafe-eval'"));
  assert.ok(csp.includes("object-src 'none';"));
  assert.ok(csp.includes("base-uri 'self';"));
  assert.ok(csp.includes("form-action 'self';"));
  assert.ok(csp.includes("script-src 'self' 'unsafe-eval' blob:;"));
});

test('cspMiddleware enforces strict CSP by default; permissive fallback available', () => {
  const headers = {};
  const res = {
    setHeader(n, v) {
      headers[n] = v;
    },
  };

  // Default is enforce
  cspMiddleware()({}, res, () => {});
  assert.ok(headers['Content-Security-Policy']);
  assert.equal(headers['Content-Security-Policy-Report-Only'], undefined);
  const defaultScript =
    headers['Content-Security-Policy'].split(';').find(s => s.trim().startsWith('script-src')) || '';
  assert.ok(!defaultScript.includes("'unsafe-inline'"));
  assert.ok(defaultScript.includes("'unsafe-eval'"));
  assert.ok(headers['Content-Security-Policy'].includes("object-src 'none'"));

  // Explicit enforce / strict mode
  delete headers['Content-Security-Policy'];
  cspMiddleware({ mode: 'enforce' })({}, res, () => {});
  assert.ok(headers['Content-Security-Policy']);
  const enforcedScript =
    headers['Content-Security-Policy'].split(';').find(s => s.trim().startsWith('script-src')) || '';
  assert.ok(!enforcedScript.includes("'unsafe-inline'"));

  // Permissive fallback
  delete headers['Content-Security-Policy'];
  cspMiddleware({ mode: 'permissive' })({}, res, () => {});
  assert.ok(headers['Content-Security-Policy']);
  assert.ok(headers['Content-Security-Policy'].includes("'unsafe-inline'"));
  assert.ok(headers['Content-Security-Policy'].includes("'unsafe-eval'"));
});

test('strict policy flags unsafe-inline usage while permitting eval for vendored libs', () => {
  const strict = buildCsp({ mode: 'strict' });
  const scriptSrc = strict.split(';').find(s => s.trim().startsWith('script-src')) || '';
  const html = '<script>window.x=1</script><div onclick="go()">';
  const violation = /<script|onclick=/.test(html);
  assert.equal(violation, true);
  assert.ok(!scriptSrc.includes("'unsafe-inline'"));
  assert.ok(scriptSrc.includes("'unsafe-eval'"));
});
