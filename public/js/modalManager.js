// modalManager.js — Unified modal open/close + Escape handling.
//
// Classic-script partial that gives every modal consistent behavior:
//   - A registry of close callbacks so Escape (and an optional close button)
//     always runs the right cleanup (e.g. settings modal resets its draft).
//   - Focus management: on open, focus the dialog; on close, restore focus to
//     the previously focused element.
//   - One document-level Escape handler instead of many ad-hoc ones.
//
// Provide `role="dialog"`, `aria-modal="true"`, and `aria-labelledby` on each
// overlay for accessibility. Close callbacks are registered via
// registerModal(overlay, closeFn).

(function () {
  const closeFns = new Map(); // overlay Element -> close function

  function overlayFor(elOrId) {
    return typeof elOrId === 'string' ? document.getElementById(elOrId) : elOrId;
  }

  function registerModal(elOrId, closeFn) {
    const overlay = overlayFor(elOrId);
    if (overlay) closeFns.set(overlay, closeFn || (() => overlay.classList.add('hidden')));
  }

  function isVisible(overlay) {
    return overlay && !overlay.classList.contains('hidden');
  }

  // Close the topmost visible overlay. Returns true if one was closed.
  function closeTopModal() {
    const visible = [];
    closeFns.forEach((fn, overlay) => {
      if (isVisible(overlay)) visible.push(overlay);
    });
    // Also catch any overlay not registered but left visible.
    document.querySelectorAll('.modal-overlay, .auth-overlay, .drawer-overlay').forEach(ov => {
      if (isVisible(ov) && !closeFns.has(ov)) visible.push(ov);
    });
    if (visible.length === 0) return false;
    // Close the last (topmost, by DOM order) visible overlay.
    const top = visible[visible.length - 1];
    const fn = closeFns.get(top);
    if (fn) fn();
    else top.classList.add('hidden');
    return true;
  }

  function closeAllModals() {
    closeFns.forEach(fn => fn && fn());
  }

  function openModal(elOrId, { focusSelector = null } = {}) {
    const overlay = overlayFor(elOrId);
    if (!overlay) return;
    overlay.classList.remove('hidden');
    let target = null;
    if (focusSelector) target = overlay.querySelector(focusSelector);
    if (!target) target = overlay.querySelector('[data-autofocus], input, textarea, button');
    if (target && typeof target.focus === 'function') {
      try {
        target.focus();
      } catch {
        /* ignore */
      }
    }
  }

  // Single global Escape handler.
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      const tag = (e.target && e.target.tagName) || '';
      // Don't swallow Escape in inputs that use it for their own closing
      // (autocomplete popovers, find boxes). Those call preventDefault.
      if (e.defaultPrevented) return;
      if (closeTopModal()) {
        e.preventDefault();
        e.stopPropagation();
      }
    }
  });

  window.ModalManager = {
    registerModal,
    openModal,
    closeTopModal,
    closeAllModals,
    isVisible,
  };
})();
