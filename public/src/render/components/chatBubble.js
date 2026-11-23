/**
 * chatBubble.js — <chat-bubble> custom element (Phase 2 · Slice 2).
 *
 * Renders one chat message. Takes already-rendered HTML (e.g. markdown.js
 * output) in the `html` attribute and passes it through the single sanitize
 * boundary. Interactions are wired via addEventListener, never inline onclick,
 * so a DOMPurify sweep is safe.
 *
 * Attributes: role | html | ts
 * Emits: 'copy' { detail: { text } }
 */
import { sanitize } from '../sanitize.js';
import { escapeHtml } from '../escape.js';

export function createChatBubbleClass(doc) {
  const Ctor = doc.defaultView.HTMLElement;
  return class ChatBubble extends Ctor {
    static get observedAttributes() {
      return ['role', 'html', 'ts'];
    }

    connectedCallback() {
      this.render();
    }

    attributeChangedCallback() {
      if (this.isConnected) this.render();
    }

    render() {
      const role = this.getAttribute('role') || 'assistant';
      const ts = this.getAttribute('ts') || '';
      const html = this.getAttribute('html') || '';
      const safe = sanitize(html);

      this.innerHTML =
        `<div class="chatgpt-bubble ${escapeHtml(role)}">` +
        `<button class="chatgpt-bubble-copy" type="button" aria-label="Copy message">Copy</button>` +
        `<div class="chatgpt-bubble-content">${safe}</div>` +
        (ts ? `<div class="chatgpt-bubble-meta">${escapeHtml(ts)}</div>` : '') +
        `</div>`;

      const copyBtn = this.querySelector('.chatgpt-bubble-copy');
      if (copyBtn) {
        copyBtn.addEventListener('click', () => {
          const Evt = doc.defaultView.CustomEvent;
          this.dispatchEvent(new Evt('copy', { detail: { text: html } }));
        });
      }
    }
  };
}
