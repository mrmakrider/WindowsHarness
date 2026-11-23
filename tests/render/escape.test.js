import test from 'node:test';
import assert from 'node:assert/strict';

import { escapeHtml, escapeAttr, escapeJs } from '../../public/src/render/escape.js';

test('escapeHtml escapes the five dangerous characters', () => {
  assert.equal(escapeHtml('&<>\'"'), '&amp;&lt;&gt;&#39;&quot;');
});

test('escapeHtml leaves safe text untouched', () => {
  assert.equal(escapeHtml('hello world 123'), 'hello world 123');
});

test('escapeHtml coerces non-strings', () => {
  assert.equal(escapeHtml(0), '0');
  assert.equal(escapeHtml(''), '');
  assert.equal(escapeHtml(null), 'null');
});

test('escapeHtml neutralizes script injection', () => {
  const out = escapeHtml('<script>alert("xss")</script>');
  assert.ok(!out.includes('<script>'));
  assert.ok(!out.includes('</script>'));
  assert.ok(out.includes('&lt;script&gt;'));
});

test('escapeAttr matches escapeHtml', () => {
  assert.equal(escapeAttr('"onerror="x'), '&quot;onerror=&quot;x');
});

test('escapeJs escapes quotes, backslashes, newlines, and line/paragraph separators', () => {
  assert.equal(escapeJs("a'b"), "a\\'b");
  assert.equal(escapeJs('a"b'), 'a\\"b');
  assert.equal(escapeJs('a\\b'), 'a\\\\b');
  assert.equal(escapeJs('a\nb'), 'a\\nb');
  assert.equal(escapeJs('a\u2028b'), 'a\\u2028b');
});
