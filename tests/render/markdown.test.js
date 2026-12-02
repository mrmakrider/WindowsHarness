import test from 'node:test';
import assert from 'node:assert/strict';

import { renderMarkdown, createMarkdownRenderer, parseMarkdownTable } from '../../public/src/render/markdown.js';

test('renders headings', () => {
  assert.ok(renderMarkdown('# One').includes('<h1>One</h1>'));
  assert.ok(renderMarkdown('### Three').includes('<h3>Three</h3>'));
});

test('renders unordered lists', () => {
  const out = renderMarkdown('- alpha\n- beta');
  assert.ok(out.includes('<ul>'));
  assert.ok(out.includes('<li>alpha</li>'));
  assert.ok(out.includes('<li>beta</li>'));
});

test('neutralizes raw HTML/script injection', () => {
  const out = renderMarkdown('<script>alert(1)</script>');
  assert.ok(!out.includes('<script>'));
  assert.ok(out.includes('&lt;script&gt;'));
});

test('escapes code inside fenced blocks', () => {
  const out = renderMarkdown('```js\n<script>alert(1)</script>\n```');
  assert.ok(out.includes('class="language-js"'));
  assert.ok(!out.includes('<script>'));
  assert.ok(out.includes('&lt;script&gt;'));
  assert.ok(out.includes('data-action="copy-code-snippet"'));
  assert.ok(!out.includes('onclick='));
});

test('renders bold/italic/inline code', () => {
  assert.ok(renderMarkdown('**bold**').includes('<strong>bold</strong>'));
  assert.ok(renderMarkdown('*em*').includes('<em>em</em>'));
  assert.ok(renderMarkdown('`code`').includes('<code>code</code>'));
});

test('renders links with noopener', () => {
  const out = renderMarkdown('[docs](https://example.com)');
  assert.ok(out.includes('<a href="https://example.com" target="_blank" rel="noopener">docs</a>'));
});

test('renders images with resolved URL and escaped alt', () => {
  const out = renderMarkdown('![my alt](pic.png)');
  assert.ok(out.includes('<img src="pic.png" alt="my alt"'));
  assert.ok(out.includes('data-action="open-image-lightbox"'));
  assert.ok(!out.includes('onclick='));
  assert.ok(!out.includes('onerror='));
});

test('parses markdown tables', () => {
  const out = parseMarkdownTable('| a | b |\n|--- |---|\n| 1 | 2 |');
  assert.ok(out.includes('>a</th>'));
  assert.ok(out.includes('>b</th>'));
  assert.ok(out.includes('>1</td>'));
  assert.ok(out.includes('>2</td>'));
  assert.ok(out.includes('data-action="copy-table-markdown"'));
  assert.ok(out.includes('data-action="export-table-csv"'));
  assert.ok(!out.includes('onclick='));
});

test('extracts think blocks into a collapsible box', () => {
  const out = renderMarkdown('<think>deep reasoning</think>\nvisible');
  assert.ok(out.includes('chatgpt-thinking-content'));
  assert.ok(out.includes('deep reasoning'));
  assert.ok(out.includes('visible'));
});

test('renders GitHub callouts', () => {
  const out = renderMarkdown('> [!WARNING]\n> be careful');
  assert.ok(out.includes('callout-warning'));
  assert.ok(out.includes('be careful'));
});

test('createMarkdownRenderer uses injected hooks', () => {
  const previews = [];
  const mermaid = code => `<div class="mermaid">${code}</div>`;
  const render = createMarkdownRenderer({
    onLinkPreview: (token, url) => previews.push({ token, url }),
    renderMermaidBlock: mermaid,
  });
  const out = render('```mermaid\ngraph TD\n```');
  assert.ok(out.includes('<div class="mermaid">'));
  const out2 = render('before\nhttps://example.com/foo\nafter');
  assert.equal(previews.length, 1);
  assert.equal(previews[0].url, 'https://example.com/foo');
  assert.ok(out2.includes('%%%LINK_PREVIEW_'));
});
