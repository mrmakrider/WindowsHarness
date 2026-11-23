import test from 'node:test';
import assert from 'node:assert/strict';

import { JSDOM } from 'jsdom';
import createDOMPurify from 'dompurify';

import { installComponents } from '../../public/src/render/components/index.js';
import { configureSanitizer } from '../../public/src/render/sanitize.js';

function makeHost() {
  const dom = new JSDOM('<div id="host"></div>');
  const DOMPurify = createDOMPurify(dom.window);
  configureSanitizer((html, opts) => DOMPurify.sanitize(html, opts));
  return dom;
}

test('installComponents registers the three tags on a host window', () => {
  const dom = makeHost();
  const tags = installComponents(dom.window);
  assert.deepEqual(tags, ['chat-bubble', 'tool-card', 'thinking-block']);
  assert.ok(dom.window.customElements.get('chat-bubble'));
  assert.ok(dom.window.customElements.get('tool-card'));
  assert.ok(dom.window.customElements.get('thinking-block'));
});

test('chat-bubble sanitizes html and emits copy on button click', () => {
  const dom = makeHost();
  installComponents(dom.window);
  const host = dom.window.document.getElementById('host');
  const html = '<b>hi</b><script>bad()</script>';
  host.innerHTML = `<chat-bubble role="assistant" html="${html.replace(/"/g, '&quot;')}" ts="now"></chat-bubble>`;
  const bubble = host.firstElementChild;

  assert.ok(bubble.querySelector('.chatgpt-bubble.assistant'));
  assert.ok(bubble.querySelector('.chatgpt-bubble-content b'));
  assert.equal(bubble.querySelectorAll('script').length, 0);

  let copied = null;
  bubble.addEventListener('copy', e => (copied = e.detail.text));
  bubble.querySelector('.chatgpt-bubble-copy').click();
  assert.equal(copied, html);
});

test('tool-card renders name/status/output; error variant and copy-output', () => {
  const dom = makeHost();
  installComponents(dom.window);
  const host = dom.window.document.getElementById('host');

  host.innerHTML = `<tool-card name="web_search" status="completed" html="<pre>results</pre>"></tool-card>`;
  const card = host.firstElementChild;
  assert.ok(card.textContent.includes('web_search'));
  assert.ok(card.textContent.includes('completed'));
  assert.ok(card.querySelector('.chatgpt-tool-output pre'));
  let copied = null;
  card.addEventListener('copy-output', e => (copied = e.detail.text));
  card.querySelector('.tool-copy-output').click();
  assert.equal(copied, '<pre>results</pre>');

  host.innerHTML = `<tool-card name="fs_read" status="failed" error="EACCES denied"></tool-card>`;
  const failed = host.firstElementChild;
  assert.ok(failed.querySelector('.tool-output-error'));
  assert.ok(failed.textContent.includes('EACCES'));
});

test('thinking-block defaults collapsed, toggles on click and keyboard', () => {
  const dom = makeHost();
  installComponents(dom.window);
  const host = dom.window.document.getElementById('host');

  host.innerHTML = `<thinking-block label="Thoughts" html="<p>reasoning</p>"></thinking-block>`;
  const block = host.firstElementChild;
  assert.ok(block.querySelector('.chatgpt-thinking.collapsed'));
  assert.ok(block.textContent.includes('reasoning'));

  let toggled = null;
  block.addEventListener('toggle', e => (toggled = e.detail.collapsed));
  const header = block.querySelector('.chatgpt-thinking-header');
  header.click();
  assert.equal(toggled, false);
  assert.equal(block.getAttribute('collapsed'), 'false');
  assert.ok(!block.querySelector('.chatgpt-thinking.collapsed'));

  const kd = new dom.window.KeyboardEvent('keydown', { key: ' ' });
  header.dispatchEvent(kd);
  assert.equal(toggled, true);
});
