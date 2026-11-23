/**
 * a11y.js — Accessible violation scanner (Phase 3 · T3.4).
 *
 * A lightweight, dependency-free WCAG check that walks a DOM (real or jsdom)
 * and returns common violations. Backs the automated accessibility gate; the
 * full axe-core sweep remains a visual/CI task.
 */

function selectorOf(el) {
  if (!el || !el.tagName) return '(root)';
  const id = el.id ? `#${el.id}` : '';
  let cls = '';
  if (typeof el.className === 'string' && el.className.trim()) {
    cls = '.' + el.className.trim().split(/\s+/).join('.');
  }
  return `${el.tagName.toLowerCase()}${id}${cls}`;
}

export function collectA11yViolations({ document } = {}) {
  const results = [];
  if (!document || typeof document.querySelectorAll !== 'function') return results;

  const add = (code, el, message) => results.push({ code, message, selector: selectorOf(el) });

  // IMG must have alt (even empty string is acceptable for decorative).
  document.querySelectorAll('img').forEach(img => {
    if (!img.hasAttribute('alt')) {
      add('img-missing-alt', img, 'Image is missing the alt attribute');
    }
  });

  // Buttons/links/inputs must expose an accessible name.
  document.querySelectorAll('button, a, [role="button"]').forEach(el => {
    const name = el.getAttribute('aria-label') || el.getAttribute('title') || (el.textContent || '').trim();
    if (!name) add('control-no-name', el, 'Control has no accessible name');
  });

  // Focusable inputs must have an associated label / aria-label.
  document.querySelectorAll('input:not([type="hidden"]), select, textarea').forEach(el => {
    if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) return;
    if (el.closest('label')) return;
    const id = el.id;
    if (id) {
      let labelled = false;
      document.querySelectorAll('label').forEach(lb => {
        if (lb.getAttribute('for') === id) labelled = true;
      });
      if (labelled) return;
    }
    add('input-no-label', el, `${el.tagName.toLowerCase()} has no associated label`);
  });

  // Duplicate ids.
  const seen = new Map();
  document.querySelectorAll('[id]').forEach(el => {
    const id = el.id;
    if (seen.has(id)) add('duplicate-id', el, `Duplicate id "${id}"`);
    else seen.set(id, el);
  });

  // Root <html> must declare a lang.
  const html = document.documentElement;
  if (html && !html.getAttribute('lang')) {
    add('missing-lang', html, '<html> is missing a lang attribute');
  }

  // Media controls need labels (aria-label).
  document.querySelectorAll('[role="slider"], [role="spinbutton"], [role="progressbar"]').forEach(el => {
    if (!el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby')) {
      add('widget-no-label', el, 'Widget has no accessible label');
    }
  });

  return results;
}
