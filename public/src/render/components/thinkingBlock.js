/**
 * thinkingBlock.js — <thinking-block> custom element (Phase 2 · Slice 2).
 *
 * Collapsible reasoning box. Renders sanitized content and toggles via
 * addEventListener; keyboard-accessible (Enter/Space toggles when focused).
 *
 * Attributes: label | html | collapsed ("true" | "false")
 * Emits: 'toggle' { detail: { collapsed } }
 */
import { sanitize } from '../sanitize.js';
import { escapeHtml } from '../escape.js';

export function createThinkingBlockClass(doc) {
  const Ctor = doc.defaultView.HTMLElement;
  return class ThinkingBlock extends Ctor {
    static get observedAttributes() {
      return ['label', 'html', 'collapsed'];
    }

    connectedCallback() {
      this.render();
    }

    attributeChangedCallback() {
      if (this.isConnected) this.render();
    }

    _collapsed() {
      return this.getAttribute('collapsed') !== 'false';
    }

    render() {
      const label = this.getAttribute('label') || 'Thought Process';
      const html = this.getAttribute('html') || '';
      const collapsed = this._collapsed();
      const safe = sanitize(html);

      this.innerHTML =
        `<div class="chatgpt-thinking ${collapsed ? 'collapsed' : ''}">` +
        `<div class="chatgpt-thinking-header" role="button" tabindex="0" aria-expanded="${collapsed ? 'false' : 'true'}">` +
        `<div class="chatgpt-thinking-title">` +
        `<span class="chatgpt-thinking-brain">🧠</span>` +
        `<span class="chatgpt-thinking-label">${escapeHtml(label)}</span>` +
        `<span class="chatgpt-thinking-timer done">Reasoning</span>` +
        `</div>` +
        `<div class="chatgpt-thinking-toggle"><span class="toggle-text">${collapsed ? 'Show' : 'Hide'}</span></div>` +
        `</div>` +
        `<div class="chatgpt-thinking-content">${safe}</div>` +
        `</div>`;

      const header = this.querySelector('.chatgpt-thinking-header');
      if (header) {
        const dispatchToggle = next => {
          const Evt = doc.defaultView.CustomEvent;
          this.dispatchEvent(new Evt('toggle', { detail: { collapsed: next } }));
        };
        header.addEventListener('click', () => {
          const next = !this._collapsed();
          this.setAttribute('collapsed', String(next));
          dispatchToggle(next);
        });
        header.addEventListener('keydown', e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            const next = !this._collapsed();
            this.setAttribute('collapsed', String(next));
            dispatchToggle(next);
          }
        });
      }
    }
  };
}
