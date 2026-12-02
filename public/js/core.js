// Windows Harness Frontend Application Logic

let ws = null;
let currentSettings = {};
let chatHistory = [];
let isAgentRunning = false;

// Per-OS-user identity (filled by loadIdentity()). All localStorage keys are
// scoped with this so two users on one machine never share a session.
let identityUserId = 'default';
let currentSessionId = null;
try {
  Object.defineProperty(window, 'currentSessionId', {
    get: () => currentSessionId,
    set: val => {
      currentSessionId = val;
    },
    configurable: true,
  });
} catch (_) {}

/** Announce message to assistive technology via live region */
function announceA11y(message, priority = 'polite') {
  if (!message) return;
  let announcer = document.getElementById('a11y-announcer');
  if (!announcer) {
    announcer = document.createElement('div');
    announcer.id = 'a11y-announcer';
    announcer.className = 'sr-only';
    announcer.setAttribute('aria-live', priority);
    announcer.setAttribute('aria-atomic', 'true');
    document.body.appendChild(announcer);
  }
  announcer.setAttribute('aria-live', priority);
  announcer.textContent = '';
  setTimeout(() => {
    announcer.textContent = message;
  }, 40);
}
window.announceA11y = announceA11y;

/** Build a user-scoped storage key to prevent cross-user collisions. */
function hsScopeKey(base) {
  return `harness_${identityUserId}_${base}`;
}

const freshlyMintedSessionIds = new Set();

function mintSessionId() {
  const id = `session_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  freshlyMintedSessionIds.add(id);
  return id;
}

/**
 * Resolve the current user and (re)scope the active session.
 * - Prefers the user-scoped per-tab sessionStorage id.
 * - Falls back to the user-scoped localStorage "last active" id.
 * - Never reads an unscoped legacy id, so a second user can't inherit the
 *   previous user's conversation.
 */
async function loadIdentity() {
  try {
    const r = await fetch('/api/identity');
    const d = await r.json();
    if (d && d.userId) identityUserId = String(d.userId);
  } catch (e) {
    /* default identity */
  }

  // Clear legacy unscoped keys if present so they never cross-contaminate accounts
  try {
    sessionStorage.removeItem('harness_tab_session_id');
    sessionStorage.removeItem('harness_open_tabs');
  } catch (_) {}

  const scopedTab = sessionStorage.getItem(hsScopeKey('tab_session_id'));
  const scopedActive = localStorage.getItem(hsScopeKey('active_session_id'));
  if (scopedTab) {
    currentSessionId = scopedTab;
  } else if (scopedActive) {
    currentSessionId = scopedActive;
  } else {
    currentSessionId = mintSessionId();
  }
  sessionStorage.setItem(hsScopeKey('tab_session_id'), currentSessionId);
  localStorage.setItem(hsScopeKey('active_session_id'), currentSessionId);
}

const runningSessionIds = new Set();
let allCachedSessions = [];

// Active Agent Run State
let currentAssistantRow = null;
let currentBubbleBody = null;
let currentAssistantBubble = null;
let currentThinkingBox = null;
let currentThinkingContent = null;
let currentThinkingStartTime = null;
let currentThinkingTimer = null;
let currentToolCard = null;

// ==========================================================================
// IN-APP NOTIFICATION & DIALOG SYSTEM (Replaces alert, confirm, prompt)
// ==========================================================================
function showToast(message, type = 'info', duration = 4000) {
  const container = document.getElementById('toastContainer');
  if (!container) {
    console.log(`[Toast ${type}]`, message);
    return null;
  }

  const iconMap = {
    success: '✅',
    error: '❌',
    warning: '⚠️',
    info: 'ℹ️',
  };

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.setAttribute('role', 'alert');
  toast.innerHTML = `
    <span class="toast-icon">${iconMap[type] || 'ℹ️'}</span>
    <div class="toast-body">
      <div class="toast-message">${escapeHtml(message)}</div>
    </div>
    <button class="toast-close" aria-label="Close notification">&times;</button>
  `;

  toast.querySelector('.toast-close').addEventListener('click', () => dismissToast(toast));
  container.appendChild(toast);

  if (duration > 0) {
    setTimeout(() => dismissToast(toast), duration);
  }
  return toast;
}

function dismissToast(toast) {
  if (!toast || toast.classList.contains('removing')) return;
  toast.classList.add('removing');
  toast.addEventListener('animationend', () => toast.remove(), { once: true });
  setTimeout(() => {
    if (toast.parentNode) toast.remove();
  }, 300);
}

// Keep Tab/Shift+Tab trapped inside an open dialog (a11y).
function focusTrapKeydown(e, container) {
  if (e.key !== 'Tab') return;
  const focusables = Array.from(
    container.querySelectorAll('button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])'),
  ).filter(el => !el.disabled && el.offsetParent !== null);
  if (!focusables.length) {
    e.preventDefault();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

function showConfirm(
  message,
  { title = 'Confirm Action', okText = 'Confirm', cancelText = 'Cancel', danger = false } = {},
) {
  return new Promise(resolve => {
    const prevFocused = document.activeElement;
    const overlay = document.createElement('div');
    overlay.className = 'confirm-overlay';
    overlay.innerHTML = `
      <div class="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirmTitle">
        <h3 id="confirmTitle">${escapeHtml(title)}</h3>
        <p>${escapeHtml(message)}</p>
        <div class="confirm-actions">
          <button class="btn-confirm-cancel">${escapeHtml(cancelText)}</button>
          <button class="btn-confirm-ok ${danger ? 'danger' : ''}">${escapeHtml(okText)}</button>
        </div>
      </div>
    `;

    const keyHandler = e => {
      if (e.key === 'Escape') {
        cleanup(false);
      } else {
        focusTrapKeydown(e, overlay);
      }
    };

    const cleanup = val => {
      document.removeEventListener('keydown', keyHandler);
      overlay.remove();
      if (prevFocused && prevFocused.focus) prevFocused.focus();
      resolve(val);
    };

    overlay.querySelector('.btn-confirm-cancel').addEventListener('click', () => cleanup(false));
    overlay.querySelector('.btn-confirm-ok').addEventListener('click', () => cleanup(true));
    overlay.addEventListener('click', e => {
      if (e.target === overlay) cleanup(false);
    });
    document.addEventListener('keydown', keyHandler);

    document.body.appendChild(overlay);
    overlay.querySelector('.btn-confirm-ok').focus();
  });
}

function showPrompt(message, { title = 'Input Required', placeholder = '', defaultValue = '' } = {}) {
  return new Promise(resolve => {
    const prevFocused = document.activeElement;
    const overlay = document.createElement('div');
    overlay.className = 'confirm-overlay';
    overlay.innerHTML = `
      <div class="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="promptTitle">
        <h3 id="promptTitle">${escapeHtml(title)}</h3>
        <p>${escapeHtml(message)}</p>
        <input type="text" id="customPromptInput" value="${escapeHtml(defaultValue)}" placeholder="${escapeHtml(placeholder)}"
          style="width:100%;box-sizing:border-box;padding:8px 12px;border-radius:var(--radius-xs);border:1px solid var(--border-strong);background:var(--bg-input);color:var(--text-1);font-size:13px;margin-bottom:16px;outline:none;">
        <div class="confirm-actions">
          <button class="btn-confirm-cancel">Cancel</button>
          <button class="btn-confirm-ok">OK</button>
        </div>
      </div>
    `;

    const input = overlay.querySelector('#customPromptInput');

    const keyHandler = e => {
      if (e.key === 'Escape') {
        cleanup(null);
      } else {
        focusTrapKeydown(e, overlay);
      }
    };

    const cleanup = val => {
      document.removeEventListener('keydown', keyHandler);
      overlay.remove();
      if (prevFocused && prevFocused.focus) prevFocused.focus();
      resolve(val);
    };

    overlay.querySelector('.btn-confirm-cancel').addEventListener('click', () => cleanup(null));
    overlay.querySelector('.btn-confirm-ok').addEventListener('click', () => cleanup(input.value));
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') cleanup(input.value);
    });
    overlay.addEventListener('click', e => {
      if (e.target === overlay) cleanup(null);
    });
    document.addEventListener('keydown', keyHandler);

    document.body.appendChild(overlay);
    input.focus();
    input.select();
  });
}

// ══════════════ THEME SWITCHER (Dark / Light / High Contrast) ══════════════
const THEME_ORDER = ['dark-theme', 'light-theme', 'high-contrast-theme'];
const THEME_LABEL = {
  'dark-theme': 'Dark',
  'light-theme': 'Light',
  'high-contrast-theme': 'High Contrast',
};
const THEME_ICON_MOON = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
const THEME_ICON_SUN =
  '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>';

function applyTheme(theme) {
  if (!THEME_ORDER.includes(theme)) theme = 'dark-theme';
  document.body.classList.remove(...THEME_ORDER);
  document.body.classList.add(theme);
  try {
    localStorage.setItem('harness_theme', theme);
  } catch {}
  const btn = document.getElementById('themeToggleBtn');
  if (btn) btn.title = `Switch theme (currently ${THEME_LABEL[theme]})`;
  const icon = document.getElementById('themeIcon');
  if (icon) icon.innerHTML = theme === 'dark-theme' ? THEME_ICON_MOON : THEME_ICON_SUN;
}

function setupThemeToggle() {
  let saved = null;
  try {
    saved = localStorage.getItem('harness_theme');
  } catch {}
  applyTheme(saved || 'dark-theme');
  const btn = document.getElementById('themeToggleBtn');
  if (!btn) return;
  btn.addEventListener('click', () => {
    const cur = THEME_ORDER.find(c => document.body.classList.contains(c)) || 'dark-theme';
    const next = THEME_ORDER[(THEME_ORDER.indexOf(cur) + 1) % THEME_ORDER.length];
    applyTheme(next);
    showToast(`Theme set to ${THEME_LABEL[next]}`, 'info', 2000);
  });
}

// ══════════════ DELEGATED GLOBAL EVENT DISPATCH (CSP P4.1) ══════════════
(function setupGlobalActionDelegation() {
  if (window.__harnessActionDelegationInstalled) return;
  window.__harnessActionDelegationInstalled = true;

  if (!window.copyCodeSnippet) {
    window.copyCodeSnippet = function (btn) {
      const wrapper = btn.closest('.code-block-wrapper') || btn.closest('.mermaid-card');
      const code = wrapper
        ? wrapper.querySelector('code, .mermaid')?.innerText || wrapper.querySelector('code, .mermaid')?.textContent
        : '';
      if (code) {
        navigator.clipboard.writeText(code).then(() => {
          const span = btn.querySelector('span');
          const prev = span ? span.textContent : '';
          if (span) span.textContent = 'Copied!';
          btn.classList.add('copied');
          setTimeout(() => {
            if (span) span.textContent = prev || 'Copy';
            btn.classList.remove('copied');
          }, 2000);
        });
      }
    };
  }

  document.addEventListener('click', e => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const action = el.dataset.action;
    if (!action) return;

    switch (action) {
      case 'copy-table-markdown':
        if (typeof window.copyTableMarkdown === 'function') window.copyTableMarkdown(el);
        else if (typeof copyTableMarkdown === 'function') copyTableMarkdown(el);
        break;
      case 'export-table-csv':
        if (typeof window.exportTableToCsv === 'function') window.exportTableToCsv(el);
        else if (typeof exportTableToCsv === 'function') exportTableToCsv(el);
        break;
      case 'copy-code-snippet':
        if (typeof window.copyCodeSnippet === 'function') window.copyCodeSnippet(el);
        break;
      case 'export-chart-svg':
        if (typeof window.exportChartSvg === 'function') window.exportChartSvg(el);
        else if (typeof exportChartSvg === 'function') exportChartSvg(el);
        break;
      case 'copy-chart-data':
        if (typeof window.copyChartData === 'function') window.copyChartData(el);
        else if (typeof copyChartData === 'function') copyChartData(el);
        break;
      case 'open-image-lightbox': {
        const src = el.dataset.src || (el.tagName === 'IMG' ? el.currentSrc || el.src : '');
        const title = el.dataset.title || el.dataset.alt || el.getAttribute('alt') || '';
        if (typeof window.openImageLightbox === 'function') window.openImageLightbox(src, title);
        else if (typeof openImageLightbox === 'function') openImageLightbox(src, title);
        break;
      }
      case 'move-queued-message': {
        const id = el.dataset.id;
        const delta = parseInt(el.dataset.delta || '0', 10);
        if (typeof window.moveQueuedMessage === 'function') window.moveQueuedMessage(id, delta);
        else if (typeof moveQueuedMessage === 'function') moveQueuedMessage(id, delta);
        break;
      }
      case 'send-queued-directly': {
        const id = el.dataset.id;
        if (typeof window.sendQueuedDirectly === 'function') window.sendQueuedDirectly(id);
        else if (typeof sendQueuedDirectly === 'function') sendQueuedDirectly(id);
        break;
      }
      case 'start-edit-queued-message': {
        const id = el.dataset.id;
        if (typeof window.startEditQueuedMessage === 'function') window.startEditQueuedMessage(id);
        else if (typeof startEditQueuedMessage === 'function') startEditQueuedMessage(id);
        break;
      }
      case 'remove-queued-message': {
        const id = el.dataset.id;
        if (typeof window.removeQueuedMessage === 'function') window.removeQueuedMessage(id);
        else if (typeof removeQueuedMessage === 'function') removeQueuedMessage(id);
        break;
      }
      case 'save-edit-queued-message': {
        const id = el.dataset.id;
        if (typeof window.saveEditQueuedMessage === 'function') window.saveEditQueuedMessage(id);
        else if (typeof saveEditQueuedMessage === 'function') saveEditQueuedMessage(id);
        break;
      }
      case 'cancel-edit-queued-message': {
        const id = el.dataset.id;
        if (typeof window.cancelEditQueuedMessage === 'function') window.cancelEditQueuedMessage(id);
        else if (typeof cancelEditQueuedMessage === 'function') cancelEditQueuedMessage(id);
        break;
      }
      case 'copy-bubble-text':
        if (typeof window.copyBubbleText === 'function') window.copyBubbleText(el);
        else if (typeof copyBubbleText === 'function') copyBubbleText(el);
        break;
      case 'open-skill-editor': {
        const id = el.dataset.id;
        if (typeof window.openSkillEditorModal === 'function') window.openSkillEditorModal(id);
        else if (typeof openSkillEditorModal === 'function') openSkillEditorModal(id);
        break;
      }
      case 'delete-skill': {
        const id = el.dataset.id;
        if (typeof window.handleDeleteSkill === 'function') window.handleDeleteSkill(id);
        else if (typeof handleDeleteSkill === 'function') handleDeleteSkill(id);
        break;
      }
      case 'run-skill': {
        const id = el.dataset.id;
        if (typeof window.runSkillInAgent === 'function') window.runSkillInAgent(id);
        else if (typeof runSkillInAgent === 'function') runSkillInAgent(id);
        break;
      }
      case 'dispatch-browser-click': {
        const id = parseInt(el.dataset.id, 10);
        if (typeof window.dispatchBrowserClick === 'function') window.dispatchBrowserClick(id);
        else if (typeof dispatchBrowserClick === 'function') dispatchBrowserClick(id);
        break;
      }
      case 'delete-automation': {
        const id = el.dataset.id;
        if (typeof window.deleteAutomation === 'function') window.deleteAutomation(id);
        else if (typeof deleteAutomation === 'function') deleteAutomation(id);
        break;
      }
    }
  });

  document.addEventListener('change', e => {
    const el = e.target.closest('[data-action="toggle-skill"]');
    if (el) {
      const id = el.dataset.id;
      if (typeof window.handleToggleSkillEnabled === 'function') window.handleToggleSkillEnabled(id);
      else if (typeof handleToggleSkillEnabled === 'function') handleToggleSkillEnabled(id);
    }
  });

  window.addEventListener(
    'error',
    e => {
      const target = e.target;
      if (
        target &&
        target.tagName === 'IMG' &&
        (target.classList.contains('chat-image-element') || target.dataset.actionError === 'chat-image-error')
      ) {
        if (typeof window.handleChatImageError === 'function') {
          window.handleChatImageError(target, target.alt || target.dataset.alt || '');
        } else if (typeof handleChatImageError === 'function') {
          handleChatImageError(target, target.alt || target.dataset.alt || '');
        }
      }
    },
    true,
  );
})();

// ══════════════ IMAGE GENERATION (Generative) ══════════════
