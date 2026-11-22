path = 'public/js/rendering.js'
with open(path, 'r', encoding='utf-8') as f:
    content = f.read()

append_code = '''

// ── Link Preview Processing ──────────────────────────────────────────
// Fetches OpenGraph metadata for pending link preview tokens and replaces
// them with rendered chatgpt-link-preview cards.
async function processLinkPreviews() {
  if (!window.__pendingLinkPreviews || window.__pendingLinkPreviews.length === 0) return;
  const pending = window.__pendingLinkPreviews;
  window.__pendingLinkPreviews = [];

  for (const { token, url } of pending) {
    let meta = { url, title: null, description: null, image: null, siteName: null };
    try {
      const r = await fetch('/api/link-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      if (r.ok) meta = await r.json();
    } catch (e) {
      /* silent fallback */
    }

    const cardHtml = `
      <div class="chatgpt-link-preview">
        <div class="link-title">${escapeHtml(meta.title || meta.siteName || 'Link')}</div>
        ${meta.description ? `<div class="link-description">${escapeHtml(meta.description)}</div>` : ''}
        <a class="link-url" href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(url)}</a>
      </div>
    `;

    // Replace token occurrences in the document text nodes
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let node;
    while ((node = walker.nextNode())) {
      if (node.nodeValue.includes(token)) nodes.push(node);
    }
    for (const n of nodes) {
      const parent = n.parentElement;
      const html = n.nodeValue.split(token).join(cardHtml);
      const temp = document.createElement('div');
      temp.innerHTML = html;
      while (temp.firstChild) parent.insertBefore(temp.firstChild, n);
      parent.removeChild(n);
    }
  }
}

window.processLinkPreviews = processLinkPreviews;
'''

if content.endswith('\r\n'):
    content = content[:-2]  # strip trailing CRLF

content += append_code

with open(path, 'w', encoding='utf-8', newline='') as f:
    f.write(content)

print('Appended link preview processing code')
