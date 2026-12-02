import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

import { collectA11yViolations } from '../../public/src/shared/a11y.js';

function dom(html, attrs = '') {
  return new JSDOM(`<!DOCTYPE html><html${attrs}><body>${html}</body></html>`).window.document;
}

test('flags common violations', () => {
  const doc = dom(`
    <img src="x.png">
    <button><span></span></button>
    <input type="text" placeholder="Search">
    <div id="a"></div>
    <div id="a"></div>
  `);
  const codes = collectA11yViolations({ document: doc }).map(v => v.code);
  assert.ok(codes.includes('img-missing-alt'));
  assert.ok(codes.includes('control-no-name'));
  assert.ok(codes.includes('input-no-label'));
  assert.ok(codes.includes('duplicate-id'));
  assert.ok(codes.includes('missing-lang'));
});

test('clean document yields no violations', () => {
  const doc = dom(
    `
    <img src="x.png" alt="x">
    <button aria-label="Save">Save</button>
    <label for="q">Query</label><input id="q" type="text">
    <div id="u"></div>
  `,
    ' lang="en"',
  );
  assert.equal(collectA11yViolations({ document: doc }).length, 0);
});

test('input inside a label or with aria-label is satisfied', () => {
  const doc = dom(`
    <label>Name <input type="text"></label>
    <input type="text" aria-label="Email">
  `);
  const codes = collectA11yViolations({ document: doc }).map(v => v.code);
  assert.ok(!codes.includes('input-no-label'));
});

test('image with empty alt is considered fine (decorative)', () => {
  const doc = dom(`<img src="s.png" alt="">`);
  const codes = collectA11yViolations({ document: doc }).map(v => v.code);
  assert.ok(!codes.includes('img-missing-alt'));
});
