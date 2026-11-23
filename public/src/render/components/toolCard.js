/**
 * toolCard.js — <tool-card> custom element (Phase 2 · Slice 2).
 *
 * Renders a tool-call result card. Takes data as attributes; output HTML is
 * sanitized. Interactions wired via addEventListener.
 *
 * Attributes: name | status (running|completed|failed) | html | error
 * Emits: 'copy-output' { detail: { text } }
 */
import { sanitize } from '../sanitize.js';
import { escapeHtml } from '../escape.js';

export function createToolCardClass(doc) {
  const Ctor = doc.defaultView.HTMLElement;
  return class ToolCard extends Ctor {
    static get observedAttributes() {
      return ['name', 'status', 'html', 'error'];
    }

    connectedCallback() {
      this.render();
    }

    attributeChangedCallback() {
      if (this.isConnected) this.render();
    }

    render() {
      const name = this.getAttribute('name') || '';
      const status = this.getAttribute('status') || 'completed';
      const html = this.getAttribute('html') || '';
      const error = this.getAttribute('error') || '';

      const safeOutput = error ? `<div class="tool-output-error">${sanitize(error)}</div>` : sanitize(html);
      const statusIcon =
        status === 'running' ? '⏳' : status === 'failed' ? '❌' : '✅';

      this.innerHTML =
        `<div class="chatgpt-tool-card status-${escapeHtml(status)}">` +
        `<div class="chatgpt-tool-header">` +
        `<span class="chatgpt-tool-name">⚡ ${escapeHtml(name)}</span>` +
        `<span class="chatgpt-tool-status">${statusIcon} ${escapeHtml(status)}</span>` +
        (html || error
          ? `<button class="tool-copy-output" type="button">Copy</button>`
          : '') +
        `</div>` +
        `<div class="chatgpt-tool-output">${safeOutput}</div>` +
        `</div>`;

      const copyBtn = this.querySelector('.tool-copy-output');
      if (copyBtn) {
        copyBtn.addEventListener('click', () => {
          const Evt = doc.defaultView.CustomEvent;
          const text = error || html;
          this.dispatchEvent(new Evt('copy-output', { detail: { text } }));
        });
      }
    }
  };
}
