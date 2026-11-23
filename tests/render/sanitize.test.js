import test from 'node:test';
import assert from 'node:assert/strict';

import {
  sanitize,
  configureSanitizer,
  getSanitizer,
} from '../../public/src/render/sanitize.js';

test('unconfigured sanitize fails closed (escapes everything)', () => {
  assert.equal(getSanitizer(), null);
  const out = sanitize('<script>alert(1)</script>');
  assert.ok(!out.includes('<script>'));
  assert.ok(out.includes('&lt;script&gt;'));
  assert.equal(out, '&lt;script&gt;alert(1)&lt;/script&gt;');
});

test('sanitize is deterministic for the same input', () => {
  assert.equal(sanitize('<b>x</b>'), sanitize('<b>x</b>'));
});

test('configureSanitizer injects an implementation and sanitize uses it', () => {
  const calls = [];
  const fake = (html, opts) => {
    calls.push({ html, opts });
    return `<safe>${html}</safe>`;
  };
  configureSanitizer(fake);
  assert.equal(getSanitizer(), fake);
  const out = sanitize('<script>x</script>', { ALLOWED_TAGS: ['b'] });
  assert.equal(out, '<safe><script>x</script></safe>');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].html, '<script>x</script>');
  assert.deepEqual(calls[0].opts, { ALLOWED_TAGS: ['b'] });
});

test('configureSanitizer(null) resets to fail-closed', () => {
  configureSanitizer(() => 'never');
  configureSanitizer(null);
  assert.equal(getSanitizer(), null);
  assert.ok(!sanitize('<i>y</i>').includes('<i>'));
});
