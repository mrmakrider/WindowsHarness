/**
 * markdown.js — Portable markdown → HTML pipeline (Phase 2 · Slice 1).
 *
 * Extracted from public/js/rendering.js so the transform rules are pure,
 * unit-testable, and reused by the future component layer.
 *
 * Security model: untrusted input is HTML-escaped BEFORE it is injected into
 * generated markup (safe-by-construction). A full DOMPurify sweep over the
 * final HTML is intentionally deferred to Slice 2, when components replace the
 * inline `onclick` handlers that DOMPurify would otherwise strip.
 *
 * Works in Node (no DOM) when the browser-only collaborators are injected or
 * defaulted. Non-pure hooks are injectable:
 *   - resolveMediaUrl(url)     -> resolved asset URL
 *   - renderMermaidBlock(code) -> html (default: escaped <pre>)
 *   - renderChartBlock(lang, code) -> html (default: escaped <pre>)
 *   - onLinkPreview(token, url)  -> called when a standalone URL is found
 */
import { escapeHtml, escapeJs } from './escape.js';

function defaultMermaid(code) {
  return `<pre><code class="language-mermaid">${escapeHtml(code)}</code></pre>`;
}
function defaultChart(lang, code) {
  return `<pre><code class="language-${escapeHtml(lang)}">${escapeHtml(code)}</code></pre>`;
}

/** Minimal markdown table parser → <table> with header + rows. */
export function parseMarkdownTable(text) {
  const lines = text
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.startsWith('|') && l.endsWith('|'));
  if (lines.length < 2) return `<pre>${escapeHtml(text)}</pre>`;

  const cell = s =>
    s
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map(c => c.trim());
  const header = cell(lines[0]);
  const body = lines.slice(2).filter(l => !/^\|[\s:\-|]+\|$/.test(l)).map(cell);

  const esc = escapeHtml;
  const thead = header.length
    ? `<thead><tr>${header.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>`
    : '';
  const tbody = body.length
    ? `<tbody>${body
        .map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`)
        .join('')}</tbody>`
    : '';
  return `<div class="table-wrapper"><table>${thead}${tbody}</table></div>`;
}

export function createMarkdownRenderer({
  resolveMediaUrl = u => u,
  renderMermaidBlock = defaultMermaid,
  renderChartBlock = defaultChart,
  parseTable = parseMarkdownTable,
  onLinkPreview = null,
} = {}) {
  return function renderMarkdown(md) {
    if (!md) return '';

    // 0. Unwrap a single JSON string envelope if present.
    let content = String(md).trim();
    if (content.startsWith('{') && content.endsWith('}')) {
      try {
        const parsed = JSON.parse(content);
        if (parsed && typeof parsed.text === 'string') content = parsed.text;
        else if (parsed && typeof parsed.content === 'string') content = parsed.content;
      } catch {
        /* not JSON; leave as-is */
      }
    }

    // 1. Extract <think> blocks.
    let extractedThinking = '';
    content = content
      .replace(/<think>([\s\S]*?)<\/think>/gi, (match, thinkText) => {
        extractedThinking += thinkText + '\n';
        return '';
      })
      .trim();
    if (content.includes('<think>') && !content.includes('</think>')) {
      const parts = content.split('<think>');
      content = parts[0];
      extractedThinking += parts[1] || '';
    }

    // 2. Protect fenced code blocks.
    const codeBlocks = [];
    content = content.replace(/```([a-z0-9_:-]*)\n([\s\S]*?)```/gi, (match, langTag, code) => {
      const rawLang = (langTag || '').trim().toLowerCase();
      const token = `%%%CODE_BLOCK_${codeBlocks.length}%%%`;
      if (rawLang === 'mermaid') {
        codeBlocks.push(renderMermaidBlock(code));
        return token;
      }
      if (rawLang.startsWith('chart')) {
        codeBlocks.push(renderChartBlock(rawLang, code));
        return token;
      }
      const langDisplay = rawLang ? rawLang.toUpperCase() : 'CODE';
      codeBlocks.push(
        `<div class="code-block-wrapper">` +
          `<div class="code-block-header">` +
          `<span class="code-lang-badge">${escapeHtml(langDisplay)}</span>` +
          `<button class="btn-copy-code" onclick="copyCodeSnippet(this)">` +
          `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>` +
          `<span>Copy</span></button></div>` +
          `<pre><code class="language-${escapeHtml(rawLang)}">${escapeHtml(code)}</code></pre>` +
          `</div>`,
      );
      return token;
    });

    // 3. Protect tables.
    const tableBlocks = [];
    content = content.replace(/(?:^|\n)(\|.+?\|\n\|[\s:\-|]+\|\n(?:\|.+?\|\n?)+)/g, (match, tableText) => {
      const token = `%%%TABLE_BLOCK_${tableBlocks.length}%%%`;
      tableBlocks.push(parseTable(tableText));
      return '\n' + token + '\n';
    });

    let html = escapeHtml(content);

    // 4. Headings.
    html = html.replace(/^#### (.*?)$/gm, '<h4>$1</h4>');
    html = html.replace(/^### (.*?)$/gm, '<h3>$1</h3>');
    html = html.replace(/^## (.*?)$/gm, '<h2>$1</h2>');
    html = html.replace(/^# (.*?)$/gm, '<h1>$1</h1>');

    // 5. GitHub callouts then plain blockquotes.
    html = html.replace(
      /^&gt; \[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:<br>|\n)([\s\S]*?)(?=(?:\n\n|$))/gim,
      (match, type, body) => {
        const up = type.toUpperCase();
        const iconMap = { NOTE: 'ℹ️', TIP: '💡', IMPORTANT: '⚡', WARNING: '⚠️', CAUTION: '🛑' };
        const cleanBody = body.replace(/^&gt;\s?/gm, '').trim();
        return (
          `<div class="chat-callout callout-${up.toLowerCase()}">` +
          `<div class="callout-header"><span class="callout-icon">${iconMap[up] || 'ℹ️'}</span><span class="callout-title">${up}</span></div>` +
          `<div class="callout-body">${cleanBody.replace(/\n/g, '<br>')}</div></div>`
        );
      },
    );
    html = html.replace(/^&gt; (.*?)$/gm, '<blockquote>$1</blockquote>');

    // 6. Task lists.
    html = html.replace(/^[\s]*[-*] \[([ xX])\] (.*?)$/gm, (match, checked, taskText) => {
      const isChecked = checked.toLowerCase() === 'x';
      return (
        `<div class="chat-task-item ${isChecked ? 'completed' : ''}">` +
        `<span class="chat-task-checkbox ${isChecked ? 'checked' : 'unchecked'}">${isChecked ? '☑' : '☐'}</span>` +
        `<span class="task-label">${taskText}</span></div>`
      );
    });

    // 7. Lists.
    html = html.replace(/^[\s]*[-*] (.*?)$/gm, '<li>$1</li>');
    html = html.replace(/((?:<li>.*?<\/li>\s*)+)/gs, '<ul>$1</ul>');

    // 8. Math.
    html = html.replace(/\$\$([\s\S]*?)\$\$/g, (match, formula) => {
      return `<div class="chat-math-block font-mono">$$\\ ${formula.trim()}\\ $$</div>`;
    });
    html = html.replace(/\$([^\$\n]+)\$/g, (match, formula) => {
      return `<span class="chat-math-inline font-mono">${formula.trim()}</span>`;
    });

    // 9. Images, audio & video.
    html = html.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (match, alt, rawUrl) => {
      const cleanUrl = rawUrl.trim();
      const resolvedUrl = resolveMediaUrl(cleanUrl);
      const fileName = cleanUrl.split(/[/\\]/).pop().split('?')[0];

      if (cleanUrl.match(/\.(mp3|wav|ogg|m4a)$/i)) {
        return `<div class="media-card audio-card"><audio controls preload="metadata" src="${resolvedUrl}"></audio></div>`;
      }
      if (cleanUrl.match(/\.(mp4|webm|mov|mkv)$/i)) {
        return `<div class="media-card video-card"><video controls preload="metadata" src="${resolvedUrl}"></video></div>`;
      }
      return (
        `<div class="chat-image-card">` +
        `<div class="chat-image-header"><div class="chat-image-title"><span>🖼️</span><span>${escapeHtml(alt || fileName || 'Image Preview')}</span></div>` +
        `<div class="chat-image-actions">` +
        `<button class="table-action-btn" onclick="openImageLightbox('${escapeJs(resolvedUrl)}', '${escapeJs(alt || fileName)}')">Zoom</button>` +
        `<a class="table-action-btn" href="${escapeHtml(resolvedUrl)}" download="${escapeHtml(fileName || 'image')}" target="_blank">Download</a>` +
        `</div></div>` +
        `<div class="chat-image-preview-wrapper">` +
        `<img src="${escapeHtml(resolvedUrl)}" alt="${escapeHtml(alt)}" data-original-src="${escapeHtml(cleanUrl)}" class="chat-image-element" onclick="openImageLightbox(this.src, '${escapeJs(alt || fileName)}')" onerror="handleChatImageError(this, '${escapeJs(alt || fileName)}')" />` +
        `</div></div>`
      );
    });

    // 10. Inline code.
    html = html.replace(/`([^`]+)`/g, '<code>$1</code>');

    // 11. Bold / italic / strikethrough.
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    html = html.replace(/~~([^~]+)~~/g, '<del>$1</del>');

    // 12. Links.
    html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

    // 13. Standalone URL -> link preview token (deferred to caller).
    html = html.replace(/\n(https?:\/\/[^\s<]+)\n/gm, (match, url) => {
      const token = `%%%LINK_PREVIEW_${Date.now()}_${Math.random().toString(36).slice(2)}%%%`;
      if (typeof onLinkPreview === 'function') onLinkPreview(token, url);
      return `\n${token}\n`;
    });

    // 14. Horizontal rule.
    html = html.replace(/^---$/gm, '<hr style="border:none;border-top:1px solid rgba(255,255,255,0.08);margin:16px 0;">');

    // 15. Restore protected blocks.
    tableBlocks.forEach((tb, i) => {
      html = html.replace(`%%%TABLE_BLOCK_${i}%%%`, tb);
    });
    codeBlocks.forEach((cb, i) => {
      html = html.replace(`%%%CODE_BLOCK_${i}%%%`, cb);
    });

    // 16. Paragraphs.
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

    // Prepend collapsible thinking box if present.
    if (extractedThinking.trim()) {
      return (
        `<div class="chatgpt-thinking collapsed">` +
        `<div class="chatgpt-thinking-header" role="button" tabindex="0" aria-expanded="false" title="Click to view agent thought process">` +
        `<div class="chatgpt-thinking-title"><span class="chatgpt-thinking-brain">🧠</span><span class="chatgpt-thinking-label">Thought Process</span><span class="chatgpt-thinking-timer done">Reasoning</span></div>` +
        `<div class="chatgpt-thinking-toggle"><span class="toggle-text">Show</span><svg class="chevron-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg></div>` +
        `</div>` +
        `<div class="chatgpt-thinking-content">${escapeHtml(extractedThinking.trim())}</div>` +
        `</div>` +
        html
      );
    }

    return html;
  };
}

/** Default renderer instance (browser-ready defaults). */
export const renderMarkdown = createMarkdownRenderer();
