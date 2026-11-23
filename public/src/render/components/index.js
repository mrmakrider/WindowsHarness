/**
 * components/index.js — register the Phase 2 render components.
 *
 * Components are registered onto a provided host (browser window, or a jsdom
 * window in tests) so the modules carry no global side effects.
 */
import { createChatBubbleClass } from './chatBubble.js';
import { createToolCardClass } from './toolCard.js';
import { createThinkingBlockClass } from './thinkingBlock.js';

const TAGS = ['chat-bubble', 'tool-card', 'thinking-block'];

export function installComponents(root = globalThis) {
  if (!root || !root.customElements || !root.document) {
    throw new TypeError('installComponents requires a Window-like host (customElements + document)');
  }
  const doc = root.document;
  const defs = [
    ['chat-bubble', createChatBubbleClass(doc)],
    ['tool-card', createToolCardClass(doc)],
    ['thinking-block', createThinkingBlockClass(doc)],
  ];
  for (const [tag, klass] of defs) {
    if (!root.customElements.get(tag)) root.customElements.define(tag, klass);
  }
  return TAGS.slice();
}
