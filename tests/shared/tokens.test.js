import test from 'node:test';
import assert from 'node:assert/strict';

import { createThemeResolver, THEMES, TOKEN_NAMES, lintCssPlainColors } from '../../public/src/shared/tokens.js';

test('resolver returns theme values and cssVars', () => {
  const r = createThemeResolver();
  assert.equal(r.color('bg', 'dark'), THEMES.dark.bg);
  assert.equal(r.color('accentText', 'highContrast'), '#000000');
  const vars = r.cssVars('dark');
  assert.ok(vars.includes('--bg: #0b0f19;'));
  assert.ok(vars.includes('--accent: #4f7cff;'));
});

test('unknown theme falls back to dark', () => {
  const r = createThemeResolver();
  assert.equal(r.color('text', 'nope'), THEMES.dark.text);
  assert.equal(r.color('missing', 'dark'), null);
});

test('all semantic tokens resolve for every theme', () => {
  const r = createThemeResolver();
  for (const name of Object.keys(THEMES)) {
    for (const token of TOKEN_NAMES) {
      const v = r.color(token, name);
      assert.ok(v !== null && v !== undefined, `${token} missing in ${name}`);
    }
  }
});

test('lintCssPlainColors flags raw literals but not var()/allowed', () => {
  const css = [
    '.a { color: var(--text); }',          // ok
    '.b { background: #fff; }',             // flagged
    '.c { border-color: rgb(0,0,0); }',     // flagged
    '.d { color: transparent; }',           // ok
    '.e { color: currentColor; }',          // ok
    '.f { box-shadow: 0 0 2px rgba(1,2,3,.4); }', // flagged
    '/* #comment ignored */',               // ok
  ].join('\n');
  const hits = lintCssPlainColors(css);
  assert.equal(hits.length, 3);
  assert.ok(hits.every(h => h.line >= 1));
  assert.equal(hits[0].match, '#fff');
});
