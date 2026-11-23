import test from 'node:test';
import assert from 'node:assert/strict';

import { JSDOM } from 'jsdom';
import createDOMPurify from 'dompurify';

import { sanitize, configureSanitizer } from '../../public/src/render/sanitize.js';
import { renderMarkdown } from '../../public/src/render/markdown.js';
import { installComponents } from '../../public/src/render/components/index.js';

const VECTORS = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '<svg onload=alert(1)></svg>',
  '<a href="javascript:alert(1)">x</a>',
  '" onmouseover="alert(1)',
  '<iframe srcdoc="<script>alert(2)</script>"></iframe>',
  '<math><mtext><img src=x onerror=alert(1)></mtext></math>',
  '<div onclick=alert(1)>x</div>',
];

const DANGEROUS = [
  /<script/i,
  /<iframe/i,
  /<[\w-]+[^>]*\bonerror\s*=/i,
  /<[\w-]+[^>]*\bonload\s*=/i,
  /<[\w-]+[^>]*\bonclick\s*=/i,
  /<[\w-]+[^>]*\bonmouseover\s*=/i,
  /href\s*=\s*["']?\s*javascript:/i,
];

function assertSafe(html, label) {
  for (const re of DANGEROUS) {
    assert.ok(!re.test(html), `${label} leaked dangerous pattern ${re} in: ${html}`);
  }
}

test('fail-closed sanitize escapes every XSS vector', () => {
  configureSanitizer(null);
  for (const v of VECTORS) {
    assertSafe(sanitize(v), 'fail-closed');
  }
});

test('DOMPurify sanitize strips handlers but keeps safe markup', () => {
  const dom = new JSDOM('');
  const DOMPurify = createDOMPurify(dom.window);
  configureSanitizer((html, opts) => DOMPurify.sanitize(html, opts));
  for (const v of VECTORS) {
    assertSafe(sanitize(v), 'dompurify');
  }
  assert.ok(sanitize('<b>keep</b>').includes('<b>keep</b>'));
});

test('markdown render escapes raw HTML in markdown', () => {
  for (const v of VECTORS) {
    assertSafe(renderMarkdown(v), 'markdown');
  }
});

test('components sanitize payloads through the shared boundary', () => {
  const dom = new JSDOM('<div id="host"></div>');
  const DOMPurify = createDOMPurify(dom.window);
  configureSanitizer((html, opts) => DOMPurify.sanitize(html, opts));
  installComponents(dom.window);
  const host = dom.window.document.getElementById('host');

  for (const v of VECTORS) {
    host.innerHTML = `<chat-bubble role="assistant" html="${v.replace(/"/g, '&quot;')}"></chat-bubble>`;
    const bubble = host.firstElementChild;
    assertSafe(bubble.innerHTML, 'chat-bubble');
  }
});
