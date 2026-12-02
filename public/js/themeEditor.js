/**
 * themeEditor.js — Live Design Tokens & Theme Editor (Phase 3 · T3.4).
 *
 * Allows live customization of semantic color tokens, with real-time visual
 * updates across all panels, persistence via /api/settings & localStorage,
 * and pixel-for-pixel reset-to-default.
 */

(function () {
  const EDITABLE_TOKENS = [
    { name: '--accent', label: 'Primary Accent', category: 'Accent' },
    { name: '--accent-2', label: 'Accent Light', category: 'Accent' },
    { name: '--accent-3', label: 'Accent Pale', category: 'Accent' },
    { name: '--bg-app', label: 'App Background', category: 'Surfaces' },
    { name: '--bg-panel', label: 'Panel Background', category: 'Surfaces' },
    { name: '--bg-elevated', label: 'Elevated Surface', category: 'Surfaces' },
    { name: '--bg-input', label: 'Input Background', category: 'Surfaces' },
    { name: '--border-color', label: 'Border Subtle', category: 'Borders' },
    { name: '--border-strong', label: 'Border Strong', category: 'Borders' },
    { name: '--border-focus', label: 'Focus Ring', category: 'Borders' },
    { name: '--text-1', label: 'Primary Text', category: 'Typography' },
    { name: '--text-2', label: 'Secondary Text', category: 'Typography' },
    { name: '--text-3', label: 'Muted Text', category: 'Typography' },
    { name: '--ok', label: 'Success Color', category: 'Status' },
    { name: '--warn', label: 'Warning Color', category: 'Status' },
    { name: '--err', label: 'Danger Color', category: 'Status' },
    { name: '--info', label: 'Info Color', category: 'Status' },
  ];

  let customTokensByTheme = { dark: {}, light: {}, hc: {} };
  let currentCustomTokens = {};
  let originalTokens = {};

  function activeThemeKey() {
    if (document.body.classList.contains('light-theme')) return 'light';
    if (document.body.classList.contains('high-contrast-theme')) return 'hc';
    return 'dark';
  }

  function tokensStorageKey() {
    return typeof hsScopeKey === 'function' ? hsScopeKey('custom_tokens_v2') : 'harness_custom_tokens_v2';
  }

  function clearInlineTokenOverrides() {
    EDITABLE_TOKENS.forEach(t => {
      document.documentElement.style.removeProperty(t.name);
    });
  }

  function syncActiveThemeTokens() {
    clearInlineTokenOverrides();
    const key = activeThemeKey();
    currentCustomTokens = { ...(customTokensByTheme[key] || {}) };
    applyCustomTokens(currentCustomTokens);
  }

  function normalizeTokensPayload(raw) {
    if (!raw || typeof raw !== 'object') return { dark: {}, light: {}, hc: {} };
    if (raw.dark || raw.light || raw.hc) {
      return {
        dark: { ...(raw.dark || {}) },
        light: { ...(raw.light || {}) },
        hc: { ...(raw.hc || {}) },
      };
    }
    return { dark: { ...raw }, light: {}, hc: {} };
  }

  function isEnabled() {
    try {
      const q = new URLSearchParams(window.location.search);
      if (q.get('feature.themeEditor') === 'false' || q.get('themeEditor') === '0' || q.get('themeEditor') === 'false')
        return false;
      if (localStorage.getItem('harness.feature.themeEditor') === 'false') return false;
      if (q.has('themeEditor') || q.get('feature') === 'themeEditor') return true;
      if (localStorage.getItem('harness.feature.themeEditor') === 'true') return true;
      if (window.__harnessSubstrate__?.flags?.enabled('themeEditor')) return true;
    } catch (_) {}
    return true; // enabled by default in neon-audit
  }

  function rgbToHex(rgbStr) {
    if (!rgbStr) return '#000000';
    rgbStr = rgbStr.trim();
    if (rgbStr.startsWith('#')) {
      if (rgbStr.length === 4) {
        return '#' + rgbStr[1] + rgbStr[1] + rgbStr[2] + rgbStr[2] + rgbStr[3] + rgbStr[3];
      }
      return rgbStr.slice(0, 7);
    }
    const match = rgbStr.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (!match) return '#4f46e5';
    const r = parseInt(match[1], 10).toString(16).padStart(2, '0');
    const g = parseInt(match[2], 10).toString(16).padStart(2, '0');
    const b = parseInt(match[3], 10).toString(16).padStart(2, '0');
    return `#${r}${g}${b}`;
  }

  function getComputedToken(name) {
    return window.getComputedStyle(document.body).getPropertyValue(name).trim();
  }

  function applyCustomTokens(tokens) {
    if (!tokens || typeof tokens !== 'object') return;
    for (const [k, v] of Object.entries(tokens)) {
      if (v) {
        document.documentElement.style.setProperty(k, v);
      } else {
        document.documentElement.style.removeProperty(k);
      }
    }
  }

  function renderGrid() {
    const grid = document.getElementById('themeEditorGrid');
    if (!grid) return;
    grid.innerHTML = '';

    const curTheme = document.body.classList.contains('light-theme')
      ? 'Light'
      : document.body.classList.contains('high-contrast-theme')
        ? 'High Contrast'
        : 'Dark';

    const activeBadge = document.getElementById('themeEditorActiveTheme');
    if (activeBadge) activeBadge.textContent = curTheme;

    let modifiedCount = 0;

    EDITABLE_TOKENS.forEach(t => {
      const computed = getComputedToken(t.name);
      const customVal = currentCustomTokens[t.name];
      const activeVal = customVal || computed;
      const hex = rgbToHex(activeVal);
      const isModified = Boolean(customVal && customVal !== originalTokens[t.name]);
      if (isModified) modifiedCount++;

      const item = document.createElement('div');
      item.className = 'theme-token-item' + (isModified ? ' is-modified' : '');
      item.id = 'token-item-' + t.name.replace(/^--/, '');

      item.innerHTML = `
        <div class="theme-token-info">
          <span class="theme-token-name" title="${t.name}">${t.label}</span>
          <span class="theme-token-val" id="val-${t.name}">${t.name}: ${activeVal}</span>
        </div>
        <div class="theme-token-controls">
          <input
            type="color"
            class="theme-token-picker"
            data-token="${t.name}"
            value="${hex}"
            title="Pick color for ${t.name}"
            aria-label="${t.label} color picker"
          />
          ${
            isModified
              ? `
            <button type="button" class="theme-token-reset-btn" data-action="reset-single-token" data-token="${t.name}" title="Reset ${t.name}">
              ↺
            </button>
          `
              : ''
          }
        </div>
      `;

      const picker = item.querySelector('.theme-token-picker');
      picker.addEventListener('input', e => {
        const newVal = e.target.value;
        currentCustomTokens[t.name] = newVal;
        document.documentElement.style.setProperty(t.name, newVal);
        const valSpan = item.querySelector(`#val-${CSS.escape(t.name)}`);
        if (valSpan) valSpan.textContent = `${t.name}: ${newVal}`;
        item.classList.add('is-modified');
        updateModifiedCount();
      });

      grid.appendChild(item);
    });

    updateModifiedCount(modifiedCount);
  }

  function updateModifiedCount(count) {
    if (count === undefined) {
      count = Object.keys(currentCustomTokens).length;
    }
    const label = document.getElementById('themeEditorModifiedCount');
    if (label) {
      label.textContent = count === 0 ? 'No modifications' : `${count} custom token(s) modified`;
    }
  }

  function openThemeEditor() {
    const modal = document.getElementById('themeEditorModal');
    if (!modal) return;

    // Cache original computed values before edits
    EDITABLE_TOKENS.forEach(t => {
      originalTokens[t.name] = getComputedToken(t.name);
    });

    renderGrid();
    modal.classList.remove('hidden');
    const firstPicker = modal.querySelector('input[type="color"]');
    if (firstPicker) firstPicker.focus({ preventScroll: true });
  }

  function closeThemeEditor() {
    const modal = document.getElementById('themeEditorModal');
    if (modal) modal.classList.add('hidden');
    const trigger = document.getElementById('themeEditorBtn');
    if (trigger && typeof trigger.focus === 'function') trigger.focus();
  }

  async function saveTokens() {
    try {
      const key = activeThemeKey();
      customTokensByTheme[key] = { ...currentCustomTokens };
      localStorage.setItem(tokensStorageKey(), JSON.stringify(customTokensByTheme));
      await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customTokens: customTokensByTheme }),
      });
      if (window.showToast) window.showToast('Theme tokens saved & persisted', 'success', 2500);
      closeThemeEditor();
    } catch (err) {
      console.error('[themeEditor] save failed:', err);
      if (window.showToast) window.showToast('Failed to save theme tokens', 'error', 3000);
    }
  }

  async function resetTokens() {
    clearInlineTokenOverrides();
    currentCustomTokens = {};
    customTokensByTheme[activeThemeKey()] = {};
    localStorage.setItem(tokensStorageKey(), JSON.stringify(customTokensByTheme));

    try {
      await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customTokens: customTokensByTheme }),
      });
    } catch (_) {}

    renderGrid();
    if (window.showToast) window.showToast('Theme reset to built-in defaults', 'info', 2500);
  }

  function applySettingsTokens(data) {
    if (data && data.customTokens && typeof data.customTokens === 'object') {
      customTokensByTheme = normalizeTokensPayload(data.customTokens);
      try {
        localStorage.setItem(tokensStorageKey(), JSON.stringify(customTokensByTheme));
      } catch (_) {}
      syncActiveThemeTokens();
    }
  }

  function init() {
    if (!isEnabled()) {
      const btn = document.getElementById('themeEditorBtn');
      if (btn) btn.classList.add('hidden');
      return;
    }

    // Load scoped persisted tokens from localStorage; server sync arrives via
    // applySettingsToUI() after auth resolves.
    try {
      const saved = localStorage.getItem(tokensStorageKey());
      if (saved) {
        customTokensByTheme = normalizeTokensPayload(JSON.parse(saved));
        syncActiveThemeTokens();
      }
    } catch (_) {}

    if (window.ModalManager) {
      window.ModalManager.registerModal('themeEditorModal', closeThemeEditor);
    }

    // Re-sync overrides when body theme class toggles (dark / light / high contrast).
    const bodyObserver = new MutationObserver(() => syncActiveThemeTokens());
    bodyObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });

    // Bind delegation
    document.addEventListener('click', e => {
      const t = e.target.closest('[data-action]');
      if (!t) return;
      const action = t.getAttribute('data-action');
      if (action === 'open-theme-editor') {
        openThemeEditor();
      } else if (action === 'close-theme-editor') {
        closeThemeEditor();
      } else if (action === 'save-theme-tokens') {
        saveTokens();
      } else if (action === 'reset-theme-tokens') {
        resetTokens();
      } else if (action === 'reset-single-token') {
        const tokenName = t.getAttribute('data-token');
        if (tokenName) {
          delete currentCustomTokens[tokenName];
          document.documentElement.style.removeProperty(tokenName);
          renderGrid();
        }
      }
    });

    window.openThemeEditor = openThemeEditor;
    window.closeThemeEditor = closeThemeEditor;
    window.resetThemeTokens = resetTokens;
    window.__applyThemeCustomTokens = applySettingsTokens;
    window.__syncThemeEditorTokens = syncActiveThemeTokens;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
