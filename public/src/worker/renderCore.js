/**
 * renderCore.js — Off-thread markdown rendering core (Phase 2 · Slice 4).
 *
 * Pure handler: routes a render request to the markdown renderer and returns
 * the HTML string. No DOM access, so it runs identically in a worker or on the
 * main thread. The main thread still applies the sanitize boundary at the DOM
 * write point (the worker output is treated as untrusted markup).
 */
import { renderMarkdown } from '../render/markdown.js';

export function createRenderHandler({ render = renderMarkdown } = {}) {
  return function handleRenderMessage(msg, post) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.kind !== 'render_markdown') return;

    const reply = { id: msg.id };
    if (typeof msg.text !== 'string') {
      post({ ...reply, ok: false, error: 'render_markdown requires a string text' });
      return;
    }
    try {
      post({ ...reply, ok: true, html: render(msg.text) });
    } catch (error) {
      post({ ...reply, ok: false, error: String((error && error.message) || error) });
    }
  };
}
