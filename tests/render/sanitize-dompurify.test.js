import test from 'node:test';
import assert from 'node:assert/strict';

import { JSDOM } from 'jsdom';
import createDOMPurify from 'dompurify';

import { sanitize, configureSanitizer } from '../../public/src/render/sanitize.js';

// Construct a real DOMPurify bound to a jsdom window, exactly as the browser
// path exposes it via window.DOMPurify.
function installRealSanitizer() {
  const dom = new JSDOM('');
  const DOMPurify = createDOMPurify(dom.window);
  configureSanitizer((html, opts) => DOMPurify.sanitize(html, opts));
}

test('DOMPurify-backed sanitize removes scripts and event handlers', () => {
  installRealSanitizer();
  const out = sanitize('<script>alert(1)</script><b>ok</b>');
  assert.ok(!out.includes('<script>'));
  assert.ok(out.includes('<b>ok</b>'));

  const out2 = sanitize('<img src=x onerror=alert(1)>');
  assert.ok(!out2.includes('onerror'));
  assert.ok(out2.includes('<img'));
});

test('DOMPurify-backed sanitize respects an allow-list', () => {
  installRealSanitizer();
  const out = sanitize('<b>x</b><i>y</i>', { ALLOWED_TAGS: ['b'] });
  assert.ok(out.includes('<b>x</b>'));
  assert.ok(!out.includes('<i>'));
});

test('DOMPurify-backed sanitize keeps safe inline markup', () => {
  installRealSanitizer();
  const out = sanitize('<code>let x = 1;</code>');
  assert.ok(out.includes('<code>'));
  assert.ok(out.includes('let x = 1;'));
});
