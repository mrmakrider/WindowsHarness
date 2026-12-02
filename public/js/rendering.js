// Escape key listener for image modal
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeImageLightbox();
});

/**
 * Enhanced renderMarkdown:
 * Supports Tables (with CSV export), SVG Charts (Bar, Line, Pie),
 * Images & Media, GitHub-style Callouts, Task Lists, Math, and Code Blocks.
 */
function renderMarkdown(md) {
  if (!md) return '';
  if (typeof window !== 'undefined' && window.__harnessMarkdownRenderer__) {
    return window.__harnessMarkdownRenderer__(md);
  }

  // 0. Unwrap any raw JSON envelopes or AndroidHarness RichResponse blocks into clean markdown text
  md = unwrapClientJson(md);

  // 1. First extract embedded <think>...</think> tags if any
  let extractedThinking = '';
  let content = md
    .replace(/<think>([\s\S]*?)<\/think>/gi, (match, thinkText) => {
      extractedThinking += thinkText + '\n';
      return '';
    })
    .trim();

  // If the content was only a think block and it's not closed yet (during streaming):
  if (content.includes('<think>') && !content.includes('</think>')) {
    const parts = content.split('<think>');
    content = parts[0];
    extractedThinking += parts[1];
  }

  // 2. Protect fenced code blocks (including charts and mermaid) from regex interference
  const codeBlocks = [];
  content = content.replace(/```([a-z0-9_:-]*)\n([\s\S]*?)```/gi, (match, langTag, code) => {
    const rawLang = (langTag || '').trim().toLowerCase();
    const token = `%%%CODE_BLOCK_${codeBlocks.length}%%%`;

    // A. Mermaid Diagram
    if (rawLang === 'mermaid') {
      codeBlocks.push(renderMermaidBlock(code));
      return token;
    }

    // B. Interactive SVG Chart block
    if (rawLang.startsWith('chart')) {
      codeBlocks.push(renderChartBlock(rawLang, code));
      return token;
    }

    // C. Standard Code Block with language badge, optional sandbox preview, and copy button
    const langDisplay = rawLang ? rawLang.toUpperCase() : 'CODE';
    const isPreviewable = /^(html?|svg)$/i.test(rawLang || '');
    const previewBtnHtml = isPreviewable
      ? `<button type="button" class="btn-copy-code btn-sandbox-preview" data-action="preview-sandbox-code" title="Render safely inside sandboxed iframe">▶ Preview</button>`
      : '';
    const blockHtml = `
      <div class="code-block-wrapper">
        <div class="code-block-header">
          <span class="code-lang-badge">${escapeHtml(langDisplay)}</span>
          <div class="code-header-actions">
            ${previewBtnHtml}
            <button type="button" class="btn-copy-code" data-action="copy-code-snippet">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
              <span>Copy</span>
            </button>
          </div>
        </div>
        <pre><code class="language-${escapeHtml(rawLang)}">${escapeHtml(code)}</code></pre>
      </div>`;
    codeBlocks.push(blockHtml);
    return token;
  });

  // 3. Protect tables
  const tableBlocks = [];
  content = content.replace(/(?:^|\n)(\|.+?\|\n\|[-: |]+\|\n(?:\|.+?\|\n?)+)/g, (match, tableText) => {
    const token = `%%%TABLE_BLOCK_${tableBlocks.length}%%%`;
    tableBlocks.push(parseMarkdownTable(tableText));
    return '\n' + token + '\n';
  });

  let html = escapeHtml(content);

  // 4. Headings
  html = html.replace(/^#### (.*?)$/gm, '<h4>$1</h4>');
  html = html.replace(/^### (.*?)$/gm, '<h3>$1</h3>');
  html = html.replace(/^## (.*?)$/gm, '<h2>$1</h2>');
  html = html.replace(/^# (.*?)$/gm, '<h1>$1</h1>');

  // 5. GitHub-style Callouts / Alerts: > [!NOTE], > [!TIP], etc.
  html = html.replace(
    /^&gt; \[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(?:<br>|\n)?([\s\S]*?)(?=(?:\n\n|$|&gt;))/gim,
    (match, type, body) => {
      type = type.toUpperCase();
      const iconMap = {
        NOTE: 'ℹ️',
        TIP: '💡',
        IMPORTANT: '⚡',
        WARNING: '⚠️',
        CAUTION: '🛑',
      };
      const icon = iconMap[type] || 'ℹ️';
      const cleanBody = body.replace(/^&gt;\s?/gm, '').trim();
      return `<div class="chat-callout callout-${type.toLowerCase()}">
      <div class="callout-header">
        <span class="callout-icon">${icon}</span>
        <span class="callout-title">${type}</span>
      </div>
      <div class="callout-body">${cleanBody.replace(/\n/g, '<br>')}</div>
    </div>`;
    },
  );

  // Standard blockquotes
  html = html.replace(/^&gt; (.*?)$/gm, '<blockquote>$1</blockquote>');

  // 6. Task Lists (- [ ] / - [x])
  html = html.replace(/^[\s]*[-*] \[([ xX])\] (.*?)$/gm, (match, checked, taskText) => {
    const isChecked = checked.toLowerCase() === 'x';
    return `<div class="chat-task-item ${isChecked ? 'completed' : ''}">
      <span class="chat-task-checkbox ${isChecked ? 'checked' : 'unchecked'}">${isChecked ? '☑' : '☐'}</span>
      <span class="task-label">${taskText}</span>
    </div>`;
  });

  // 7. Unordered and Ordered Lists
  html = html.replace(/^[\s]*[-*] (.*?)$/gm, '<li>$1</li>');
  html = html.replace(/((?:<li>.*?<\/li>\s*)+)/gs, '<ul>$1</ul>');

  // 8. Math Formulas: $$...$$ and $...$
  html = html.replace(/\$\$([\s\S]*?)\$\$/g, (match, formula) => {
    return `<div class="chat-math-block font-mono">$$\ ${formula.trim()}\ $$</div>`;
  });
  html = html.replace(/\$([^\$\n]+)\$/g, (match, formula) => {
    return `<span class="chat-math-inline font-mono">${formula.trim()}</span>`;
  });

  // 9. Images, Audio & Video
  html = html.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (match, alt, rawUrl) => {
    const cleanUrl = rawUrl.trim();
    const resolvedUrl = resolveMediaUrl(cleanUrl);
    const fileName = cleanUrl.split(/[/\\]/).pop().split('?')[0];

    // Audio
    if (cleanUrl.match(/\.(mp3|wav|ogg|m4a)$/i)) {
      return `<div class="media-card audio-card">
        <audio controls preload="metadata" src="${resolvedUrl}"></audio>
      </div>`;
    }

    // Video
    if (cleanUrl.match(/\.(mp4|webm|mov|mkv)$/i)) {
      return `<div class="media-card video-card">
        <video controls preload="metadata" src="${resolvedUrl}"></video>
      </div>`;
    }

    // Image Card with Zoom Lightbox
    return `
      <div class="chat-image-card">
        <div class="chat-image-header">
          <div class="chat-image-title">
            <span>🖼️</span>
            <span>${escapeHtml(alt || fileName || 'Image Preview')}</span>
          </div>
          <div class="chat-image-actions">
            <button class="table-action-btn" data-action="open-image-lightbox" data-src="${escapeHtml(resolvedUrl)}" data-alt="${escapeHtml(alt || fileName)}">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/></svg>
              <span>Zoom</span>
            </button>
            <a class="table-action-btn" href="${escapeHtml(resolvedUrl)}" download="${escapeHtml(fileName || 'image')}" target="_blank">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
              <span>Download</span>
            </a>
          </div>
        </div>
        <div class="chat-image-preview-wrapper">
          <img src="${escapeHtml(resolvedUrl)}" alt="${escapeHtml(alt)}" data-original-src="${escapeHtml(cleanUrl)}" class="chat-image-element" data-action="open-image-lightbox" data-alt="${escapeHtml(alt || fileName)}" />
        </div>
      </div>
    `;
  });

  // 10. Inline code
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');

  // 11. Bold, Italics & Strikethrough
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  html = html.replace(/~~([^~]+)~~/g, '<del>$1</del>');

  // 12. Links (reject dangerous schemes like javascript:/vbscript:/data:)
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (match, label, href) => {
    const rawHref = String(href || '').trim();
    const safeHref =
      /^(https?:|mailto:|tel:)/i.test(rawHref) ||
      rawHref.startsWith('/') ||
      rawHref.startsWith('#') ||
      rawHref.startsWith('./') ||
      rawHref.startsWith('../') ||
      !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawHref)
        ? rawHref
        : '#blocked-link';
    return `<a href="${safeHref}" target="_blank" rel="noopener">${label}</a>`;
  });

  // 12b. Source Citation Cards (balanced DOM without unclosed container)
  html = html.replace(
    /^(Source|Sources?):?\s*$/gm,
    '<div class="chatgpt-sources-header" style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--text-3);margin:8px 0 6px;">Sources</div>',
  );
  html = html.replace(/^([A-Z][A-Za-z0-9 .&-]+)\s*\+\s*(\d+)$/gm, (match, sourceName, count) => {
    return `\n<div class="chatgpt-source-card">
        <span class="source-icon">📎</span>
        <div class="source-content">
          <div class="source-title">${escapeHtml(sourceName.trim())}</div>
          <div class="source-count">+${count} more sources</div>
        </div>
      </div>\n`;
  });

  // 12c. Link Preview Cards (ChatGPT-style link previews)
  // Detect standalone URLs on their own line and enrich them
  html = html.replace(/\n(https?:\/\/[^\s<]+)\n/gm, (match, url) => {
    const token = `%%%LINK_PREVIEW_${Date.now()}_${Math.random().toString(36).slice(2)}%%%`;
    window.__pendingLinkPreviews = window.__pendingLinkPreviews || [];
    window.__pendingLinkPreviews.push({ token, url });
    return `\n${token}\n`;
  });

  // 13. Horizontal Rule
  html = html.replace(/^---$/gm, '<hr style="border:none;border-top:1px solid rgba(255,255,255,0.08);margin:16px 0;">');

  // 14. Restore protected tables and code blocks
  tableBlocks.forEach((tb, i) => {
    html = html.replace(`%%%TABLE_BLOCK_${i}%%%`, tb);
  });
  codeBlocks.forEach((cb, i) => {
    html = html.replace(`%%%CODE_BLOCK_${i}%%%`, cb);
  });

  // 15. Paragraphs
  html = html
    .split('\n\n')
    .map(p => {
      p = p.trim();
      if (!p) return '';
      if (
        p.startsWith('<div') ||
        p.startsWith('<table') ||
        p.startsWith('<ul') ||
        p.startsWith('<ol') ||
        p.startsWith('<h') ||
        p.startsWith('<blockquote') ||
        p.startsWith('<hr')
      ) {
        return p;
      }
      return `<p>${p.replace(/\n/g, '<br>')}</p>`;
    })
    .filter(Boolean)
    .join('');

  // Prepend collapsible thinking box if present
  if (extractedThinking.trim()) {
    const thinkBoxHtml = `
      <div class="chatgpt-thinking collapsed">
        <div class="chatgpt-thinking-header" role="button" tabindex="0" aria-expanded="false" title="Click to view agent thought process">
          <div class="chatgpt-thinking-title">
            <span class="chatgpt-thinking-brain">🧠</span>
            <span class="chatgpt-thinking-label">Thought Process</span>
            <span class="chatgpt-thinking-timer done">Reasoning</span>
          </div>
          <div class="chatgpt-thinking-toggle">
            <span class="toggle-text">Show</span>
            <svg class="chevron-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>
          </div>
        </div>
        <div class="chatgpt-thinking-content">${escapeHtml(extractedThinking.trim())}</div>
      </div>
    `;
    return thinkBoxHtml + html;
  }

  return html;
}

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
