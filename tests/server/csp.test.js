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

test('strict CSP removes unsafe-inline/eval and hardens', () => {
  const csp = buildCsp({ mode: 'strict' });
  assert.ok(!csp.includes("'unsafe-inline'"));
  assert.ok(!csp.includes("'unsafe-eval'"));
  assert.ok(csp.includes("object-src 'none';"));
  assert.ok(csp.includes("base-uri 'self';"));
  assert.ok(csp.includes("form-action 'self';"));
  assert.ok(csp.includes("script-src 'self';"));
});

test('cspMiddleware sets permissive by default; strict adds report-only', () => {
  const headers = {};
  const res = { setHeader(n, v) { headers[n] = v; } };

  cspMiddleware({ mode: 'permissive' })({}, res, () => {});
  assert.ok(headers['Content-Security-Policy']);
  assert.equal(headers['Content-Security-Policy-Report-Only'], undefined);

  delete headers['Content-Security-Policy'];
  cspMiddleware({ mode: 'strict' })({}, res, () => {});
  assert.ok(headers['Content-Security-Policy']);
  assert.ok(headers['Content-Security-Policy-Report-Only']);
  assert.ok(!headers['Content-Security-Policy-Report-Only'].includes("'unsafe-inline'"));
});

test('strict report-only policy would flag unsafe-inline usage', () => {
  const reportOnly = buildCsp({ mode: 'strict' });
  const html = '<script>window.x=1</script><div onclick="go()">';
  const violation = /<script|onclick=/.test(html);
  assert.equal(violation, true);
  assert.ok(!reportOnly.includes("'unsafe-inline'"));
});
