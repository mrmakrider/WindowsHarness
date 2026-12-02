// Full Dedicated Chat History Tab Implementation
let currentHistoryWorkspaceFilter = 'all';

// ── Sign-in-required helpers ──────────────────────────────────────────────
// Protected endpoints return `401 { error: 'login_required' }` when the
// browser has no session cookie. Detect it and render a friendly prompt
// instead of a raw error / empty panel.
async function isLoginRequiredResponse(res) {
  if (!res || res.status !== 401) return false;
  try {
    const body = await res.clone().json();
    return body && body.error === 'login_required';
  } catch (e) {
    return false;
  }
}

function renderSignInRequired(container, { inline = false } = {}) {
  if (!container) return;
  if (inline) {
    container.classList.add('auth-required-inline');
  }
  container.innerHTML = `
    <div class="auth-required-card">
      <div class="auth-required-icon">🔒</div>
      <p class="auth-required-title">Sign in required</p>
      <p class="auth-required-sub">Your conversations are stored per account. Sign in (or create the first account) to view and resume them.</p>
      <button type="button" class="btn-primary" id="authRequiredSignInBtn">Sign In / Create Account</button>
    </div>
  `;
  const btn = document.getElementById('authRequiredSignInBtn');
  if (btn)
    btn.addEventListener('click', () => {
      if (typeof openAuthModal === 'function') openAuthModal();
    });
}

async function updateHistoryCountBadge() {
  try {
    const res = await fetch('/api/sessions');
    if (await isLoginRequiredResponse(res)) {
      allCachedSessions = [];
      const badge = document.getElementById('historySessionsCountBadge');
      if (badge) badge.textContent = '0';
      return;
    }
    const sessions = await res.json();
    allCachedSessions = sessions || [];
    const count = allCachedSessions.length;
    const badge = document.getElementById('historySessionsCountBadge');
    if (badge) badge.textContent = count;
    const statsEl = document.getElementById('historyTabStatsCount');
    if (statsEl) {
      const totalMsgs = allCachedSessions.reduce((acc, s) => acc + (s.messages ? s.messages.length : 0), 0);
      statsEl.textContent = `${count} conversations (${totalMsgs} total turns)`;
    }
  } catch (e) {}
}

async function loadHistoryTab() {
  const container = document.getElementById('historyTabListContainer');
  if (container)
    container.innerHTML = '<p class="empty-hint loading-hint-centered">Loading conversation history...</p>';
  try {
    const res = await fetch('/api/sessions');
    if (await isLoginRequiredResponse(res)) {
      renderSignInRequired(container, { inline: true });
      updateHistoryCountBadge();
      return;
    }
    allCachedSessions = (await res.json()) || [];
    updateHistoryCountBadge();
    const searchInput = document.getElementById('historyTabSearchInput');
    const query = searchInput ? searchInput.value.trim().toLowerCase() : '';
    renderHistoryTabSessions(query, currentHistoryWorkspaceFilter);
  } catch (err) {
    if (container)
      container.innerHTML = `<p class="empty-hint loading-hint-centered error-hint">Error loading history: ${escapeHtml(err.message)}</p>`;
  }
}

function historyBucketLabel(date) {
  const now = new Date();
  const d = new Date(date);
  const startOfDay = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const dayMs = 86400000;
  const diffDays = Math.round((startOfDay(now) - startOfDay(d)) / dayMs);
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays <= 7) return 'This Week';
  return 'Earlier';
}

const HISTORY_PAGE_SIZE = 40;
let historyRenderLimit = HISTORY_PAGE_SIZE;
let historySelectedIds = new Set();
let historyLastShown = [];

function renderHistoryTabSessions(query = '', wsFilter = 'all') {
  const container = document.getElementById('historyTabListContainer');
  const statsEl = document.getElementById('historyTabStatsCount');
  if (!container) return;

  let filtered = allCachedSessions;

  // Workspace filter
  if (wsFilter === 'current' && currentSettings.currentWorkspace) {
    const curWs = currentSettings.currentWorkspace.toLowerCase();
    filtered = filtered.filter(s => (s.workspace || '').toLowerCase() === curWs);
  }

  // Search query filter
  if (query) {
    filtered = filtered.filter(s => {
      const title = (s.title || '').toLowerCase();
      const ws = (s.workspace || '').toLowerCase();
      const id = (s.id || '').toLowerCase();
      const msgs = (s.messages || [])
        .map(m => m.content || '')
        .join(' ')
        .toLowerCase();
      return title.includes(query) || ws.includes(query) || id.includes(query) || msgs.includes(query);
    });
  }

  if (statsEl) {
    const totalMsgs = filtered.reduce((acc, s) => acc + (s.messages ? s.messages.length : 0), 0);
    statsEl.textContent = `Showing ${filtered.length} of ${allCachedSessions.length} conversations (${totalMsgs} turns)`;
  }

  if (filtered.length === 0) {
    if (query || wsFilter === 'current') {
      container.innerHTML = `
        <div class="empty-state-centered">
          <div class="empty-state-icon">🔍</div>
          <div class="empty-state-title">No matching conversations</div>
          <p class="empty-state-description">No saved sessions matched "${escapeHtml(query)}" in the selected filter.</p>
        </div>
      `;
    } else {
      container.innerHTML = `
        <div class="empty-state-centered">
          <div class="empty-state-large-icon">📜</div>
          <div class="empty-state-large-title">No conversation history yet</div>
          <p class="empty-state-description">Every prompt and agent conversation is automatically tracked, indexed, and saved here.</p>
          <button class="btn-primary" id="btnEmptyStateNewChat">
            <span>Start a New Conversation</span>
          </button>
        </div>
      `;
      const btn = container.querySelector('#btnEmptyStateNewChat');
      if (btn) {
        btn.addEventListener('click', () => {
          createNewChat();
          const chatTab = document.querySelector('.nav-tab[data-tab="chat"]');
          if (chatTab) chatTab.click();
        });
      }
    }
    return;
  }

  // Sort newest-first, then group by recency.
  const sorted = [...filtered].sort((a, b) => {
    const tA = new Date(a.updatedAt || a.createdAt || 0);
    const tB = new Date(b.updatedAt || b.createdAt || 0);
    return tB - tA;
  });
  container.innerHTML = '';
  const visible = sorted.slice(0, historyRenderLimit);
  historyLastShown = visible;
  let lastBucket = null;
  visible.forEach(sess => {
    const _t = new Date(sess.updatedAt || sess.createdAt || Date.now());
    const _bucket = historyBucketLabel(_t);
    if (_bucket !== lastBucket) {
      lastBucket = _bucket;
      const _h = document.createElement('div');
      _h.className = 'history-group-header';
      _h.textContent = _bucket;
      container.appendChild(_h);
    }
    const isCurrent = sess.id === currentSessionId;
    const card = document.createElement('div');
    card.className = `history-card ${isCurrent ? 'is-active' : ''}`;
    const dateStr = sess.updatedAt
      ? new Date(sess.updatedAt).toLocaleString()
      : sess.createdAt
        ? new Date(sess.createdAt).toLocaleString()
        : '';
    const wsName = sess.workspace ? sess.workspace.split(/[\\/]/).pop() : 'Workspace';

    // Get preview snippet from first user or assistant msg
    let preview = '';
    if (sess.messages && sess.messages.length > 0) {
      const firstUser = sess.messages.find(m => m.role === 'user');
      const firstAsst = sess.messages.find(m => m.role === 'assistant' && m.content);
      if (firstUser && firstAsst) {
        preview = `User: ${firstUser.content}\nAgent: ${firstAsst.content}`;
      } else if (firstUser) {
        preview = firstUser.content;
      } else if (firstAsst) {
        preview = firstAsst.content;
      }
    }

    card.innerHTML = `
      <div class="history-card-header">
        <div class="history-card-title-group">
          <label class="history-select-check" title="Select for bulk actions">
            <input type="checkbox" class="history-sel" data-sess-id="${escapeHtml(sess.id)}" ${historySelectedIds.has(String(sess.id)) ? 'checked' : ''}>
          </label>
          <span class="history-card-title">${escapeHtml(sess.title || 'Untitled Session')}</span>
          ${isCurrent ? '<span class="history-card-active-pill">ACTIVE NOW</span>' : ''}
        </div>
        <div class="history-card-meta">
          <span class="history-meta-badge">📅 ${escapeHtml(dateStr)}</span>
          <span class="history-meta-badge folder">📁 ${escapeHtml(wsName)}</span>
          <span class="history-meta-badge">💬 ${sess.messages ? sess.messages.length : 0} msgs</span>
        </div>
      </div>
      ${preview ? `<div class="history-card-preview">${escapeHtml(preview)}</div>` : ''}
      <div class="history-card-footer">
        <span class="history-card-id font-mono">${escapeHtml(sess.id)}</span>
        <div class="history-card-actions">
          <button class="btn-history-action resume" title="Resume this conversation">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="12" height="12"><polygon points="5 3 19 12 5 21 5 3"/></svg>
            <span>Resume</span>
          </button>
          <button class="btn-history-action export" title="Export conversation to Markdown">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="12" height="12"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            <span>Export</span>
          </button>
          <button class="btn-history-action danger" title="Delete conversation">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="12" height="12"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg>
            <span>Delete</span>
          </button>
        </div>
      </div>
    `;

    card.addEventListener('click', e => {
      if (e.target.closest('.btn-history-action')) return;
      resumeArchivedSession(sess);
    });

    card.querySelector('.btn-history-action.resume').addEventListener('click', e => {
      e.stopPropagation();
      resumeArchivedSession(sess);
    });

    card.querySelector('.btn-history-action.export').addEventListener('click', e => {
      e.stopPropagation();
      exportSingleSession(sess);
    });

    card.querySelector('.btn-history-action.danger').addEventListener('click', async e => {
      e.stopPropagation();
      if (
        await showConfirm(`Delete conversation "${sess.title}" from history?`, {
          title: 'Delete Conversation',
          okText: 'Delete',
          danger: true,
        })
      ) {
        await deleteArchivedSession(sess.id);
      }
    });

    const cb = card.querySelector('.history-sel');
    if (cb) {
      cb.addEventListener('click', e => e.stopPropagation());
      cb.addEventListener('change', () => {
        if (cb.checked) historySelectedIds.add(String(sess.id));
        else historySelectedIds.delete(String(sess.id));
        updateHistoryBulkUI();
      });
    }

    container.appendChild(card);
  });

  if (sorted.length > historyRenderLimit) {
    const moreBtn = document.createElement('button');
    moreBtn.className = 'btn-secondary history-load-more';
    moreBtn.textContent = `Show more (${sorted.length - historyRenderLimit} more)`;
    moreBtn.addEventListener('click', () => {
      historyRenderLimit += HISTORY_PAGE_SIZE;
      const qEl = document.getElementById('historyTabSearchInput');
      renderHistoryTabSessions(qEl ? qEl.value.trim().toLowerCase() : '', currentHistoryWorkspaceFilter);
    });
    container.appendChild(moreBtn);
  }

  updateHistoryBulkUI();
}

function updateHistoryBulkUI() {
  const n = historySelectedIds.size;
  const countEl = document.getElementById('historyBulkCount');
  const delBtn = document.getElementById('btnHistoryBulkDelete');
  const expBtn = document.getElementById('btnHistoryBulkExport');
  if (countEl) countEl.textContent = `${n} selected`;
  if (delBtn) delBtn.disabled = n === 0;
  if (expBtn) expBtn.disabled = n === 0;
}

async function bulkDeleteSelected() {
  const ids = [...historySelectedIds];
  if (!ids.length) return;
  const ok = await showConfirm(`Delete ${ids.length} selected conversation(s)?`, {
    title: 'Delete Selected',
    okText: 'Delete',
    danger: true,
  });
  if (!ok) return;
  try {
    const res = await fetch('/api/sessions/bulk-delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.error || 'Bulk delete failed');
    historySelectedIds.clear();
    allCachedSessions = (allCachedSessions || []).filter(s => !ids.includes(String(s.id)));
    await updateHistoryCountBadge();
    loadHistoryTab();
    showToast(`Deleted ${ids.length} conversation(s)`, 'success');
  } catch (err) {
    showToast(`Failed to delete selected: ${err.message}`, 'error');
  }
}

function bulkExportSelected() {
  const sessions = allCachedSessions || [];
  let n = 0;
  historySelectedIds.forEach(id => {
    const s = sessions.find(x => String(x.id) === id);
    if (s) {
      exportSingleSession(s);
      n++;
    }
  });
  if (n > 0) showToast(`Exported ${n} conversation(s)`, 'info');
}

async function clearAllHistorySessions() {
  if (
    !(await showConfirm('Are you sure you want to delete ALL saved conversation history? This cannot be undone.', {
      title: 'Clear All History',
      okText: 'Delete All',
      danger: true,
    }))
  )
    return;
  try {
    await fetch('/api/sessions', { method: 'DELETE' });
    allCachedSessions = [];
    updateHistoryCountBadge();
    loadHistoryTab();
    showToast('All conversation history cleared', 'info');
  } catch (err) {
    showToast(`Failed to clear history: ${err.message}`, 'error');
  }
}

function setupHistoryTab() {
  const newChatBtn = document.getElementById('btnHistoryTabNewChat');
  if (newChatBtn) {
    newChatBtn.addEventListener('click', () => {
      createNewChat();
      const chatTab = document.querySelector('.nav-tab[data-tab="chat"]');
      if (chatTab) chatTab.click();
    });
  }

  const exportAllBtn = document.getElementById('btnHistoryTabExportAll');
  if (exportAllBtn) exportAllBtn.addEventListener('click', exportAllSessions);

  const importBackupBtn = document.getElementById('btnHistoryImportBackup');
  const importFileInput = document.getElementById('historyImportFileInput');
  if (importBackupBtn && importFileInput) {
    importBackupBtn.addEventListener('click', () => importFileInput.click());
    importFileInput.addEventListener('change', async () => {
      const file = importFileInput.files?.[0];
      importFileInput.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const sessions = Array.isArray(parsed) ? parsed : parsed.sessions;
        const payload = {
          schema: 'windows-harness/backup',
          version: 1,
          kind: 'chat',
          sessions,
          mode: 'keep_both',
        };
        const res = await fetch('/api/backup/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Import failed');
        showToast(`Restored ${data.imported} conversation(s) (duplicates kept as copies)`, 'success');
        loadHistoryTab();
      } catch (err) {
        showToast(`Backup restore failed: ${err.message}`, 'error');
      }
    });
  }

  const clearAllBtn = document.getElementById('btnHistoryTabClearAll');
  if (clearAllBtn) clearAllBtn.addEventListener('click', clearAllHistorySessions);

  const searchInput = document.getElementById('historyTabSearchInput');
  const clearSearchBtn = document.getElementById('clearHistoryTabSearchBtn');
  if (searchInput) {
    searchInput.addEventListener('input', e => {
      const q = e.target.value.trim().toLowerCase();
      if (clearSearchBtn) {
        if (q) clearSearchBtn.classList.remove('hidden');
        else clearSearchBtn.classList.add('hidden');
      }
      historyRenderLimit = HISTORY_PAGE_SIZE;
      renderHistoryTabSessions(q, currentHistoryWorkspaceFilter);
    });
  }

  if (clearSearchBtn && searchInput) {
    clearSearchBtn.addEventListener('click', () => {
      searchInput.value = '';
      clearSearchBtn.classList.add('hidden');
      historyRenderLimit = HISTORY_PAGE_SIZE;
      renderHistoryTabSessions('', currentHistoryWorkspaceFilter);
      searchInput.focus();
    });
  }

  const wsFilterBtns = document.querySelectorAll('#historyWorkspaceFilters .cat-pill');
  wsFilterBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      wsFilterBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentHistoryWorkspaceFilter = btn.dataset.ws || 'all';
      const q = searchInput ? searchInput.value.trim().toLowerCase() : '';
      historyRenderLimit = HISTORY_PAGE_SIZE;
      renderHistoryTabSessions(q, currentHistoryWorkspaceFilter);
    });
  });

  const bulkDeleteBtn = document.getElementById('btnHistoryBulkDelete');
  if (bulkDeleteBtn) bulkDeleteBtn.addEventListener('click', bulkDeleteSelected);

  const bulkExportBtn = document.getElementById('btnHistoryBulkExport');
  if (bulkExportBtn) bulkExportBtn.addEventListener('click', bulkExportSelected);

  const selectAll = document.getElementById('historySelectAllShown');
  if (selectAll) {
    selectAll.addEventListener('change', () => {
      if (selectAll.checked) historyLastShown.forEach(s => historySelectedIds.add(String(s.id)));
      else historyLastShown.forEach(s => historySelectedIds.delete(String(s.id)));
      updateHistoryBulkUI();
      const qEl = document.getElementById('historyTabSearchInput');
      renderHistoryTabSessions(qEl ? qEl.value.trim().toLowerCase() : '', currentHistoryWorkspaceFilter);
    });
  }

  updateHistoryBulkUI();
}

function appendAssistantNotification(md) {
  const container = document.getElementById('chatMessages');
  const row = document.createElement('div');
  row.className = 'chatgpt-message assistant';
  row.innerHTML = `<div class="chatgpt-bubble"><div class="chatgpt-bubble-content">${renderMarkdown(md)}</div></div>`;
  container.appendChild(row);
  attachBubbleCopyBtn(row);
  container.scrollTop = container.scrollHeight;
}

function renderMessageItem(m, container) {
  if (m.role === 'user') {
    const row = document.createElement('div');
    row.className = 'chatgpt-message user';
    row.innerHTML = `<div class="chatgpt-bubble">${escapeHtml(m.content)}</div>`;
    container.appendChild(row);
    attachBubbleCopyBtn(row);
  } else if (m.role === 'assistant') {
    const hasThinking = m.thinking && m.thinking.trim();
    const hasContent = m.content && m.content.trim();
    const hasToolCalls = m.toolCalls && m.toolCalls.length > 0;

    // Avoid rendering empty assistant bubbles
    if (!hasThinking && !hasContent && !hasToolCalls) return;

    const row = document.createElement('div');
    row.className = 'chatgpt-message assistant';
    const body = document.createElement('div');
    body.className = 'chatgpt-bubble';

    // 1. Thinking content
    if (hasThinking) {
      const thinkBox = document.createElement('div');
      thinkBox.className = 'chatgpt-thinking collapsed';
      thinkBox.innerHTML = `
        <div class="chatgpt-thinking-header" role="button" tabindex="0" aria-expanded="false" title="Click to view agent thought process">
          <div class="chatgpt-thinking-title">
            <span class="chatgpt-thinking-brain">🧠</span>
            <span class="chatgpt-thinking-label">Thought Process</span>
            <span class="chatgpt-thinking-timer done">Reasoning</span>
          </div>
          <div class="chatgpt-thinking-toggle">
            <span class="toggle-text">Show</span>
            <svg class="chevron-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="6 9 12 15 18 9"/>
            </svg>
          </div>
        </div>
        <div class="chatgpt-thinking-content">${escapeHtml(m.thinking.trim())}</div>
      `;
      body.appendChild(thinkBox);
    }

    // 2. Historical tool calls
    if (hasToolCalls) {
      m.toolCalls.forEach(call => {
        const card = document.createElement('div');
        card.className = 'chatgpt-tool-card';
        const cardId = call.id || Math.random().toString(36).substring(2);
        card.id = `history-tool-${cardId}`;
        card.dataset.toolName = call.name || '';
        const paramDisplay = formatToolCallParams(call.name, call.arguments);
        card.innerHTML = `
          <div class="chatgpt-tool-header">
            <span><strong class="chatgpt-tool-name">⚡ ${escapeHtml(call.name)}</strong></span>
            <span class="chatgpt-tool-status success">Completed</span>
          </div>
          <div class="chatgpt-tool-body">
            <div class="chatgpt-tool-action-pill">${paramDisplay}</div>
          </div>
        `;
        body.appendChild(card);
      });
    }

    // 3. Text bubble with rich markdown (only if content exists)
    if (hasContent) {
      const textDiv = document.createElement('div');
      textDiv.className = 'chatgpt-bubble-content';
      textDiv.innerHTML = renderMarkdown(m.content);
      body.appendChild(textDiv);
    }

    row.appendChild(body);
    container.appendChild(row);
    attachBubbleCopyBtn(row);
  } else if (m.role === 'tool') {
    // If there is an existing tool card for this toolCallId, append output
    let matchedCard = null;
    if (m.toolCallId) {
      matchedCard =
        container.querySelector(`#tool-${m.toolCallId}`) || container.querySelector(`#history-tool-${m.toolCallId}`);
    }
    if (matchedCard) {
      const body = matchedCard.querySelector('.chatgpt-tool-body');
      if (body && !body.querySelector('.tool-output-block')) {
        const outDiv = document.createElement('div');
        outDiv.className = 'tool-output-block tool-output-separator';
        const toolName =
          matchedCard.dataset.toolName ||
          (matchedCard.querySelector('.chatgpt-tool-name')
            ? matchedCard
                .querySelector('.chatgpt-tool-name')
                .textContent.replace(/^⚡\s*/, '')
                .trim()
            : '');
        outDiv.innerHTML = formatToolOutputContent(toolName, m.content);
        body.appendChild(outDiv);
      }
    }
  }
}

// Chat Persistence
async function loadHistory() {
  try {
    // Prefer restoring the active conversation from its own archived session so
    // each conversation restores its own content (including fresh mid-stream
    // autosaves) instead of whatever last wrote the shared global history file.
    // Only fall back to the legacy global /api/history when no per-session
    // archive exists yet (e.g. a brand-new, freshly-minted conversation).
    let data = null;
    const sessId =
      typeof currentSessionId === 'string' && currentSessionId ? currentSessionId : null;
    const isFreshSession =
      sessId &&
      typeof freshlyMintedSessionIds !== 'undefined' &&
      freshlyMintedSessionIds.has(sessId);
    if (sessId && !isFreshSession) {
      try {
        const sres = await fetch(`/api/sessions/${encodeURIComponent(sessId)}`);
        if (sres.ok) {
          const sess = await sres.json();
          if (sess && Array.isArray(sess.messages) && sess.messages.length > 0) {
            data = { messages: sess.messages };
          }
        }
      } catch (e) {}
    }
    if (!data) {
      const res = await fetch('/api/history');
      if (await isLoginRequiredResponse(res)) {
        const container = document.getElementById('chatMessages');
        if (container) renderSignInRequired(container);
        return;
      }
      data = await res.json();
    }
    // Guard against cross-tab clobbering: the legacy /api/history is a single
    // global history. If the active tab already carries its own (restored or
    // in-memory) messages, do NOT overwrite them — otherwise distinct tab
    // conversations would be collapsed into one.
    const tabMsgs =
      window.convTabs && typeof window.convTabs.getTabMessages === 'function'
        ? window.convTabs.getTabMessages(currentSessionId)
        : null;
    const activeHasOwn = Array.isArray(tabMsgs) && tabMsgs.length > 0;
    if (data.messages && data.messages.length > 0 && !activeHasOwn && !isFreshSession) {
      chatHistory = data.messages;
      const container = document.getElementById('chatMessages');
      container.innerHTML = '<div class="chat-virtual-content" id="virtualContent"></div>';
      const vc = document.getElementById('virtualContent') || container;
      data.messages.forEach(m => {
        renderMessageItem(m, vc);
      });
      container.scrollTop = container.scrollHeight;
      if (window.convTabs) {
        window.convTabs.setTabMessages(currentSessionId, data.messages);
        const firstUser = data.messages.find(m => m.role === 'user');
        if (firstUser && firstUser.content) {
          window.convTabs.updateTabTitleFromPrompt(currentSessionId, firstUser.content);
        }
      }
    }
  } catch (e) {}
}

async function saveHistory() {
  if (!chatHistory || chatHistory.length === 0) return;
  try {
    await fetch('/api/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: chatHistory }),
    });
    // Also keep current session updated in sessions archive
    await saveCurrentSessionToArchive();
  } catch (e) {}
}

async function clearChatHistory() {
  if (
    !(await showConfirm('Clear all conversation history in this tab?', {
      title: 'Clear Chat',
      okText: 'Clear',
      danger: true,
    }))
  )
    return;

  // If agent is running in this session, stop it
  if (runningSessionIds.has(currentSessionId) && typeof handleStopAgent === 'function') {
    handleStopAgent(currentSessionId);
  }

  chatHistory = [];
  if (window.convTabs) {
    window.convTabs.setTabMessages(currentSessionId, []);
    window.convTabs.updateTabTitle(currentSessionId, 'New Conversation');
  }

  const container = document.getElementById('chatMessages');
  if (container && typeof renderWelcomeCard === 'function') {
    renderWelcomeCard(container);
  }

  try {
    await fetch('/api/history', { method: 'DELETE' });
  } catch (e) {}
  updateHistoryCountBadge();
  showToast('Chat history cleared', 'info');
}

// Helpers
function escapeHtml(text) {
  if (window.__harnessEscapeHtml) return window.__harnessEscapeHtml(text);
  if (!text) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

window.copyCodeSnippet = function (btn) {
  const wrapper = btn.closest('.code-block-wrapper');
  const code = wrapper ? wrapper.querySelector('code')?.innerText || wrapper.querySelector('code')?.textContent : '';
  if (code) {
    navigator.clipboard.writeText(code).then(() => {
      const span = btn.querySelector('span');
      if (span) span.textContent = 'Copied!';
      btn.classList.add('copied');
      setTimeout(() => {
        if (span) span.textContent = 'Copy';
        btn.classList.remove('copied');
      }, 2000);
    });
  }
};

// Copy the full conversation transcript (user + assistant turns) to clipboard
window.copyConversationText = async function () {
  const btn = document.getElementById('copyConversationBtn');
  const msgs = Array.isArray(chatHistory) ? chatHistory : [];
  const nonEmpty = msgs.filter(m => m && typeof m.content === 'string' && m.content.trim().length > 0);

  if (nonEmpty.length === 0) {
    showToast('No conversation to copy yet', 'info');
    return;
  }

  const lines = nonEmpty.map(m => {
    const roleLabel = m.role === 'assistant' ? 'Assistant' : 'User';
    return `[${roleLabel}]\n${m.content}`;
  });
  const text = lines.join('\n\n');

  let copied = false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      copied = true;
    }
  } catch (e) {
    // fall through to fallback below
  }

  if (!copied) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      copied = document.execCommand('copy');
    } catch (e) {
      copied = false;
    }
    document.body.removeChild(ta);
  }

  if (!copied) {
    showToast('Could not copy conversation', 'error');
    return;
  }

  showToast(`Conversation copied (${nonEmpty.length} messages)`, 'success');

  if (btn) {
    const label = btn.querySelector('span');
    const original = label ? label.textContent : 'Copy Chat';
    btn.classList.add('copied');
    if (label) label.textContent = 'Copied!';
    setTimeout(() => {
      btn.classList.remove('copied');
      if (label) label.textContent = original;
    }, 2000);
  }
};

// Attach a small copy button to a message bubble so users can copy that bubble's text
function attachBubbleCopyBtn(row) {
  const body = row && row.querySelector('.chatgpt-bubble');
  if (!body || body.querySelector('.chatgpt-bubble-copy')) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'chatgpt-bubble-copy';
  btn.title = 'Copy message text';
  btn.setAttribute('aria-label', 'Copy message text');
  btn.innerHTML =
    '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2">' +
    '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>' +
    '<path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
  btn.addEventListener('click', () => window.copyBubbleText(btn));
  body.appendChild(btn);
}

// Copy a single bubble's text to the clipboard
window.copyBubbleText = async function (btn) {
  const bubble = btn.closest('.chatgpt-bubble');
  if (!bubble) return;
  const target = bubble.querySelector(':scope > .chatgpt-bubble-content') || bubble;
  let text = (target.innerText || target.textContent || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\r?\n[ \t]+/g, '\n')
    .trim();

  if (!text) {
    showToast('Nothing to copy in this message', 'info');
    return;
  }

  let copied = false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      copied = true;
    }
  } catch (e) {
    // fall through to fallback below
  }

  if (!copied) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      copied = document.execCommand('copy');
    } catch (e) {
      copied = false;
    }
    document.body.removeChild(ta);
  }

  if (!copied) {
    showToast('Could not copy message', 'error');
    return;
  }

  showToast('Message copied to clipboard', 'success');
  btn.classList.add('copied');
  setTimeout(() => btn.classList.remove('copied'), 1500);
};

function unwrapClientJson(text) {
  if (!text || typeof text !== 'string') return text || '';
  let trimmed = text.trim();

  // 1. Strip harness-ui or json code blocks that contain JSON
  trimmed = trimmed.replace(/```(?:harness-ui|json)?\s*(\{[\s\S]*?\})\s*```/g, (match, jsonStr) => {
    try {
      const parsed = JSON.parse(jsonStr);
      if (typeof parsed === 'object' && parsed !== null) {
        return formatJsonObjectToClientText(parsed);
      }
    } catch (e) {}
    return match;
  });

  // 2. Check whole string for raw JSON object/array
  let candidate = trimmed;
  if (candidate.startsWith('```') && candidate.endsWith('```')) {
    candidate = candidate
      .replace(/^```[a-z0-9_-]*\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();
  }

  if (
    (candidate.startsWith('{') && candidate.endsWith('}')) ||
    (candidate.startsWith('[') && candidate.endsWith(']'))
  ) {
    try {
      const parsed = JSON.parse(candidate);
      if (typeof parsed === 'object' && parsed !== null) {
        return formatJsonObjectToClientText(parsed);
      }
    } catch (e) {}
  }

  return trimmed;
}

function formatJsonObjectToClientText(obj) {
  if (!obj || typeof obj !== 'object') return String(obj || '');
  if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim();
  if (typeof obj.content === 'string' && obj.content.trim()) return obj.content.trim();
  if (typeof obj.response === 'string' && obj.response.trim()) return obj.response.trim();
  if (typeof obj.text === 'string' && obj.text.trim()) return obj.text.trim();
  if (typeof obj.answer === 'string' && obj.answer.trim()) return obj.answer.trim();
  if (typeof obj.output === 'string' && obj.output.trim()) return obj.output.trim();
  if (typeof obj.result === 'string' && obj.result.trim()) return obj.result.trim();

  if (obj.type === 'card') {
    const title = obj.title ? `### ${obj.title}\n\n` : '';
    const body = obj.content || obj.text || obj.description || '';
    return `${title}${body}`.trim();
  }
  if (obj.type === 'callout') {
    const title = obj.title ? `**${obj.title}**: ` : '';
    const body = obj.text || obj.content || '';
    return `> ${title}${body}`.trim();
  }
  if (obj.type === 'steps' && Array.isArray(obj.steps)) {
    return obj.steps
      .map((s, idx) => `${idx + 1}. ${typeof s === 'string' ? s : s.title || s.step || JSON.stringify(s)}`)
      .join('\n');
  }
  if (obj.type === 'metrics' && Array.isArray(obj.items)) {
    return obj.items.map(m => `- **${m.label || m.name || 'Metric'}**: ${m.value}`).join('\n');
  }

  if (Array.isArray(obj)) {
    return obj
      .map(item => {
        if (typeof item === 'string') return `- ${item}`;
        if (typeof item === 'object' && item !== null) return formatJsonObjectToClientText(item);
        return `- ${item}`;
      })
      .join('\n');
  }

  const lines = [];
  for (const [key, value] of Object.entries(obj)) {
    if (key === 'type' && typeof value === 'string') continue;
    const formattedKey = key
      .replace(/([A-Z])/g, ' $1')
      .replace(/[_-]/g, ' ')
      .replace(/^./, str => str.toUpperCase())
      .trim();

    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      lines.push(`**${formattedKey}**: ${value}`);
    } else if (Array.isArray(value)) {
      lines.push(`**${formattedKey}**:`);
      value.forEach(item => {
        lines.push(`- ${typeof item === 'object' ? JSON.stringify(item) : item}`);
      });
    } else if (typeof value === 'object' && value !== null) {
      lines.push(`**${formattedKey}**:\n${formatJsonObjectToClientText(value)}`);
    }
  }

  return lines.length > 0 ? lines.join('\n\n') : '';
}

/**
 * Helper to check if a URL or path is a valid image candidate
 */
function isImageCandidate(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (trimmed.includes('${') || trimmed.includes('}')) return false;
  if (/^data:image\//i.test(trimmed)) return true;
  if (/^\/api\/(browser\/preview|file\/raw)/i.test(trimmed)) return true;
  const clean = trimmed.split('?')[0].split('#')[0];
  return /\.(png|jpe?g|webp|gif|svg|bmp|ico)$/i.test(clean);
}

/**
 * Helper to check if a URL or path is a valid video candidate
 */
function isVideoCandidate(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (trimmed.includes('${') || trimmed.includes('}')) return false;
  if (/^data:video\//i.test(trimmed)) return true;
  if (/^\/api\/video\//i.test(trimmed)) return true;
  const clean = trimmed.split('?')[0].split('#')[0];
  return /\.(mp4|webm|mov|m4v|mkv|avi|ogv)$/i.test(clean);
}

function isMediaCandidate(url) {
  return isImageCandidate(url) || isVideoCandidate(url);
}

/**
 * Media and Asset URL Resolver
 * Resolves local workspace paths, file:// schemes, or external URLs
 * into valid endpoints (/api/file/raw?path=...)
 */
function resolveMediaUrl(rawUrl) {
  if (!rawUrl) return '';
  rawUrl = String(rawUrl).trim();
  if (!rawUrl || rawUrl.includes('${') || rawUrl.includes('}')) return '';

  // If already an absolute web URL, data URI, or blob URL
  if (
    rawUrl.startsWith('http://') ||
    rawUrl.startsWith('https://') ||
    rawUrl.startsWith('data:') ||
    rawUrl.startsWith('blob:')
  ) {
    return rawUrl;
  }

  // If already an API or static server route
  if (rawUrl.startsWith('/api/') || rawUrl.startsWith('/generated-images/') || rawUrl.startsWith('/.harness/')) {
    return rawUrl;
  }

  // Strip file:/// or file:// scheme
  let cleanPath = rawUrl.replace(/^file:\/\/\/?/i, '');
  // Fix leading slash before Windows drive letter (e.g. /D:/... -> D:/...)
  if (/^\/([a-zA-Z]:[\\\/])/.test(cleanPath)) {
    cleanPath = cleanPath.substring(1);
  }

  try {
    cleanPath = decodeURIComponent(cleanPath);
  } catch (_) {}

  // Normalize Windows backslashes
  cleanPath = cleanPath.replace(/\\/g, '/');

  if (!cleanPath || cleanPath === 'generated-images' || cleanPath === '.harness') {
    return '';
  }

  // Direct static routes when available
  if (cleanPath.includes('generated-images/')) {
    cleanPath = cleanPath.substring(cleanPath.indexOf('generated-images/'));
    return '/' + cleanPath;
  }
  if (cleanPath.startsWith('generated-images/')) {
    return '/' + cleanPath;
  }
  if (cleanPath.startsWith('.harness/screenshots/')) {
    return '/' + cleanPath;
  }

  return `/api/file/raw?path=${encodeURIComponent(cleanPath)}`;
}

function escapeJs(str) {
  if (!str) return '';
  return String(str).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '\\"');
}

/**
 * Built-in High-Resolution Responsive SVG Chart Generator
 * Supports: Vertical Bar, Horizontal Bar, Spline Line, Pie, Doughnut
 */
function generateSvgChart(type, data, title) {
  const width = 560;
  const height = 280;
  title = title || 'Chart';
  type = (type || 'bar').toLowerCase();

  const labels = data.labels || [];
  const values = data.values || [];
  const palette = ['#6366f1', '#38bdf8', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#06b6d4', '#f97316'];

  if (type === 'pie' || type === 'doughnut') {
    const isDoughnut = type === 'doughnut';
    const total = values.reduce((sum, v) => sum + (Number(v) || 0), 0) || 1;
    const cx = 160;
    const cy = 140;
    const radius = 95;
    const innerRadius = isDoughnut ? 52 : 0;

    let currentAngle = -Math.PI / 2;
    const slices = [];
    const legendItems = [];

    values.forEach((val, idx) => {
      const num = Number(val) || 0;
      const sliceAngle = (num / total) * (Math.PI * 2);
      const endAngle = currentAngle + sliceAngle;
      const color = palette[idx % palette.length];
      const pct = ((num / total) * 100).toFixed(1);
      const label = labels[idx] || `Item ${idx + 1}`;

      const x1 = cx + radius * Math.cos(currentAngle);
      const y1 = cy + radius * Math.sin(currentAngle);
      const x2 = cx + radius * Math.cos(endAngle);
      const y2 = cy + radius * Math.sin(endAngle);

      const largeArc = sliceAngle > Math.PI ? 1 : 0;

      let d = '';
      if (isDoughnut) {
        const ix1 = cx + innerRadius * Math.cos(endAngle);
        const iy1 = cy + innerRadius * Math.sin(endAngle);
        const ix2 = cx + innerRadius * Math.cos(currentAngle);
        const iy2 = cy + innerRadius * Math.sin(currentAngle);
        d = `M ${x1} ${y1} A ${radius} ${radius} 0 ${largeArc} 1 ${x2} ${y2} L ${ix1} ${iy1} A ${innerRadius} ${innerRadius} 0 ${largeArc} 0 ${ix2} ${iy2} Z`;
      } else {
        d = `M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 ${largeArc} 1 ${x2} ${y2} Z`;
      }

      slices.push(
        `<path class="chart-pie-slice" d="${d}" fill="${color}" stroke="#0f172a" stroke-width="2"><title>${escapeHtml(label)}: ${num} (${pct}%)</title></path>`,
      );

      legendItems.push(`
        <div style="display:flex;align-items:center;gap:8px;font-size:12px;margin-bottom:6px;">
          <span style="width:10px;height:10px;border-radius:2px;background:${color};display:inline-block;flex-shrink:0;"></span>
          <span style="color:#cbd5e1;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(label)}">${escapeHtml(label)}</span>
          <span style="color:#f1f5f9;font-weight:600;font-family:monospace;">${num}</span>
          <span style="color:#94a3b8;font-size:11px;">(${pct}%)</span>
        </div>
      `);

      currentAngle = endAngle;
    });

    return `
      <div style="display:flex;align-items:center;width:100%;max-width:560px;gap:20px;flex-wrap:wrap;justify-content:center;">
        <svg viewBox="0 0 320 280" width="280" height="230" style="overflow:visible;">
          ${slices.join('\n')}
          ${isDoughnut ? `<text x="${cx}" y="${cy - 5}" text-anchor="middle" fill="#94a3b8" font-size="11">TOTAL</text><text x="${cx}" y="${cy + 16}" text-anchor="middle" fill="#f1f5f9" font-size="16" font-weight="700" font-family="monospace">${total}</text>` : ''}
        </svg>
        <div style="flex:1;min-width:180px;max-height:220px;overflow-y:auto;padding-right:6px;">
          ${legendItems.join('')}
        </div>
      </div>
    `;
  }

  if (type === 'line') {
    const maxVal = Math.max(...values.map(v => Number(v) || 0), 1);
    const plotLeft = 55;
    const plotRight = 535;
    const plotTop = 30;
    const plotBottom = 230;
    const plotW = plotRight - plotLeft;
    const plotH = plotBottom - plotTop;

    const count = values.length || 1;
    const stepX = count > 1 ? plotW / (count - 1) : plotW;

    const points = values.map((val, idx) => {
      const num = Number(val) || 0;
      const x = plotLeft + idx * stepX;
      const y = plotBottom - (num / maxVal) * plotH;
      return { x, y, num, label: labels[idx] || `Point ${idx + 1}` };
    });

    const gridLines = [];
    for (let step = 0; step <= 4; step++) {
      const yVal = plotBottom - plotH * (step / 4);
      const labelVal = Math.round(maxVal * (step / 4));
      gridLines.push(`
        <line x1="${plotLeft}" y1="${yVal}" x2="${plotRight}" y2="${yVal}" stroke="rgba(255,255,255,0.06)" stroke-dasharray="3,3" />
        <text x="${plotLeft - 8}" y="${yVal + 4}" fill="#64748b" font-size="10" text-anchor="end" font-family="monospace">${labelVal}</text>
      `);
    }

    const pathData = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
    const areaData = `${pathData} L ${points[points.length - 1].x} ${plotBottom} L ${points[0].x} ${plotBottom} Z`;

    const dots = points
      .map(
        p => `
      <circle class="chart-line-point" cx="${p.x}" cy="${p.y}" r="5" fill="#38bdf8" stroke="#0f172a" stroke-width="2">
        <title>${escapeHtml(p.label)}: ${p.num}</title>
      </circle>
      <text x="${p.x}" y="${p.y - 8}" fill="#e2e8f0" font-size="11" font-weight="600" text-anchor="middle" font-family="monospace">${p.num}</text>
      <text x="${p.x}" y="${plotBottom + 18}" fill="#94a3b8" font-size="11" text-anchor="middle">${escapeHtml(p.label)}</text>
    `,
      )
      .join('');

    return `
      <svg viewBox="0 0 ${width} ${height}" width="100%" style="overflow:visible;">
        <defs>
          <linearGradient id="lineGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.35"/>
            <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.0"/>
          </linearGradient>
        </defs>
        ${gridLines.join('')}
        <path d="${areaData}" fill="url(#lineGrad)"/>
        <path d="${pathData}" fill="none" stroke="#38bdf8" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
        ${dots}
      </svg>
    `;
  }

  // Default: Bar Chart
  const maxVal = Math.max(...values.map(v => Number(v) || 0), 1);
  const plotLeft = 55;
  const plotRight = 535;
  const plotTop = 30;
  const plotBottom = 230;
  const plotW = plotRight - plotLeft;
  const plotH = plotBottom - plotTop;

  const barCount = values.length || 1;
  const slotW = plotW / barCount;
  const barW = Math.max(12, Math.min(48, slotW * 0.65));

  const bars = [];
  const xLabels = [];
  const gridLines = [];

  for (let step = 0; step <= 4; step++) {
    const yVal = plotBottom - plotH * (step / 4);
    const labelVal = Math.round(maxVal * (step / 4));
    gridLines.push(`
      <line x1="${plotLeft}" y1="${yVal}" x2="${plotRight}" y2="${yVal}" stroke="rgba(255,255,255,0.06)" stroke-dasharray="3,3" />
      <text x="${plotLeft - 8}" y="${yVal + 4}" fill="#64748b" font-size="10" text-anchor="end" font-family="monospace">${labelVal}</text>
    `);
  }

  values.forEach((val, idx) => {
    const num = Number(val) || 0;
    const h = Math.max(4, (num / maxVal) * plotH);
    const x = plotLeft + idx * slotW + (slotW - barW) / 2;
    const y = plotBottom - h;
    const color = palette[idx % palette.length];
    const label = labels[idx] || `Item ${idx + 1}`;

    bars.push(`
      <rect class="chart-bar-rect" x="${x}" y="${y}" width="${barW}" height="${h}" rx="4" ry="4" fill="${color}">
        <title>${escapeHtml(label)}: ${num}</title>
      </rect>
      <text x="${x + barW / 2}" y="${y - 6}" fill="#e2e8f0" font-size="11" font-weight="600" text-anchor="middle" font-family="monospace">${num}</text>
    `);

    xLabels.push(`
      <text x="${x + barW / 2}" y="${plotBottom + 18}" fill="#94a3b8" font-size="11" text-anchor="middle">${escapeHtml(label)}</text>
    `);
  });

  return `
    <svg viewBox="0 0 ${width} ${height}" width="100%" style="overflow:visible;">
      ${gridLines.join('')}
      ${bars.join('')}
      ${xLabels.join('')}
    </svg>
  `;
}

function renderChartBlock(langTag, rawCode) {
  let type = 'bar';
  if (langTag.includes(':')) {
    type = langTag.split(':')[1].trim();
  }

  let title = 'Chart';
  let labels = [];
  let values = [];

  try {
    const parsed = JSON.parse(rawCode);
    if (parsed && typeof parsed === 'object') {
      if (parsed.type) type = String(parsed.type).toLowerCase();
      if (parsed.title) title = String(parsed.title);
      if (Array.isArray(parsed.labels)) labels = parsed.labels;
      if (Array.isArray(parsed.values)) values = parsed.values;
      else if (Array.isArray(parsed.data)) values = parsed.data;
      else if (Array.isArray(parsed.datasets) && parsed.datasets[0] && Array.isArray(parsed.datasets[0].data)) {
        values = parsed.datasets[0].data;
        if (!parsed.title && parsed.datasets[0].label) title = parsed.datasets[0].label;
      }
    }
  } catch (e) {
    const lines = rawCode.split('\n');
    lines.forEach(l => {
      const matchType = l.match(/^(?:type|chart):\s*(.+)$/i);
      if (matchType) type = matchType[1].trim().toLowerCase();
      const matchTitle = l.match(/^title:\s*(.+)$/i);
      if (matchTitle) title = matchTitle[1].trim();
      const matchLabels = l.match(/^(?:labels|categories|x):\s*(.+)$/i);
      if (matchLabels) labels = matchLabels[1].split(',').map(s => s.trim());
      const matchValues = l.match(/^(?:values|data|series|y):\s*(.+)$/i);
      if (matchValues)
        values = matchValues[1]
          .split(',')
          .map(s => parseFloat(s.trim()))
          .filter(n => !isNaN(n));
    });
  }

  if (values.length === 0) {
    values = [15, 30, 45, 60];
    labels = ['Q1', 'Q2', 'Q3', 'Q4'];
  }
  if (labels.length < values.length) {
    for (let i = labels.length; i < values.length; i++) {
      labels.push(`Item ${i + 1}`);
    }
  }

  const svgContent = generateSvgChart(type, { labels, values }, title);
  const chartId = 'chart_' + Math.random().toString(36).substr(2, 9);

  return `
    <div class="chart-card" id="${chartId}" data-raw="${encodeURIComponent(rawCode)}">
      <div class="chart-card-header">
        <div class="chart-card-title-area">
          <span class="chart-icon">📊</span>
          <span class="chart-card-title">${escapeHtml(title)}</span>
          <span class="chart-type-badge">${escapeHtml(type.toUpperCase())}</span>
        </div>
        <div class="chart-card-actions">
          <button class="table-action-btn" data-action="export-chart-svg">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            <span>Export SVG</span>
          </button>
          <button class="table-action-btn" data-action="copy-chart-data">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
            <span>Copy Data</span>
          </button>
        </div>
      </div>
      <div class="chart-svg-container">
        ${svgContent}
      </div>
    </div>
  `;
}

function renderMermaidBlock(code) {
  setTimeout(initMermaidDiagrams, 50);
  return `
    <div class="mermaid-card">
      <div class="mermaid-card-header">
        <div class="chart-card-title-area">
          <span>🔀</span>
          <span class="chart-card-title">Mermaid Diagram</span>
        </div>
        <div class="mermaid-card-actions">
          <button class="table-action-btn" data-action="copy-code-snippet">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
            <span>Copy Source</span>
          </button>
        </div>
      </div>
      <div class="mermaid-diagram-body">
        <div class="mermaid">${escapeHtml(code.trim())}</div>
      </div>
    </div>
  `;
}

let _mermaidPromise = null;
function ensureMermaidLoaded() {
  if (!_mermaidPromise) {
    _mermaidPromise = new Promise(resolve => {
      const init = () => {
        try {
          mermaid.initialize({ startOnLoad: false, theme: 'dark', securityLevel: 'loose' });
        } catch (e) {}
        resolve(true);
      };
      if (window.mermaid) return init();
      const s = document.createElement('script');
      s.src = 'vendor/mermaid/mermaid.min.js';
      s.async = true;
      s.onload = init;
      s.onerror = () => resolve(false); // offline -> keep source visible
      document.head.appendChild(s);
    });
  }
  return _mermaidPromise;
}

async function initMermaidDiagrams() {
  const ok = await ensureMermaidLoaded();
  if (!ok) return;
  try {
    await mermaid.run({ querySelector: '.mermaid' });
  } catch (e) {}
}

function renderInlineMarkdown(text) {
  if (!text) return '';
  let str = escapeHtml(text);
  str = str.replace(/`([^`]+)`/g, '<code>$1</code>');
  str = str.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  str = str.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  str = str.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  str = str.replace(/(✅|✔|🟢)/g, '<span style="color:#10b981;">$1</span>');
  str = str.replace(/(❌|✖|🔴)/g, '<span style="color:#ef4444;">$1</span>');
  str = str.replace(/(⚠️|🟡)/g, '<span style="color:#f59e0b;">$1</span>');
  str = str.replace(/(⚡|🔵)/g, '<span style="color:#6366f1;">$1</span>');
  return str;
}

function parseMarkdownTable(tableBlock) {
  // Normalize if LLM outputted inline rows (| cell | | next_cell |)
  let normalized = tableBlock.replace(/\|\s*\|\s*(?=[^|\r\n]+)/g, '|\n| ');
  const lines = normalized
    .trim()
    .split('\n')
    .filter(l => l.trim().length > 0);
  if (lines.length < 2) return escapeHtml(tableBlock);

  const headerCells = lines[0]
    .split('|')
    .slice(1, -1)
    .map(c => c.trim());
  const alignSpecs = (lines[1] || '')
    .split('|')
    .slice(1, -1)
    .map(c => {
      const s = c.trim();
      if (s.startsWith(':') && s.endsWith(':')) return 'text-center';
      if (s.endsWith(':')) return 'text-right';
      return 'text-left';
    });

  const headerHtml = headerCells
    .map((h, i) => {
      const align = alignSpecs[i] || 'text-left';
      return `<th class="${align}">${renderInlineMarkdown(h)}</th>`;
    })
    .join('');

  const bodyRows = lines
    .slice(2)
    .map(rowLine => {
      const cells = rowLine.split('|').slice(1, -1);
      const cellsHtml = cells
        .map((cell, i) => {
          const align = alignSpecs[i] || 'text-left';
          return `<td class="${align}">${renderInlineMarkdown(cell.trim())}</td>`;
        })
        .join('');
      return `<tr>${cellsHtml}</tr>`;
    })
    .join('');

  const rowCount = lines.length - 2;
  const colCount = headerCells.length;

  return `
    <div class="table-card">
      <div class="table-card-header">
        <div class="table-card-title-area">
          <span>📊</span>
          <span class="table-card-title">Data Table</span>
          <span class="table-card-badge">${rowCount} rows × ${colCount} cols</span>
        </div>
        <div class="table-card-actions">
          <button class="table-action-btn" data-action="copy-table-markdown" title="Copy raw markdown table">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
            <span>Copy</span>
          </button>
          <button class="table-action-btn" data-action="export-table-csv" title="Export as CSV file">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            <span>CSV</span>
          </button>
        </div>
      </div>
      <div class="table-scroll">
        <table class="md-table" data-raw="${encodeURIComponent(tableBlock)}">
          <thead>
            <tr>${headerHtml}</tr>
          </thead>
          <tbody>
            ${bodyRows}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

// ── Universal Memory Manager & Memory Map (#141, #139) ───────────────────────
(function setupMemoryManagerModal() {
  let memoryMapVisible = false;

  async function refreshMemoryManager() {
    const folderFilter = document.getElementById('memoryFolderFilter');
    const listEl = document.getElementById('memoryListContainer');
    const mapEl = document.getElementById('memoryMapContainer');
    if (!listEl) return;

    const selectedFolder = folderFilter ? folderFilter.value : '';
    const q = selectedFolder ? `?folder=${encodeURIComponent(selectedFolder)}` : '';
    try {
      const res = await fetch(`/api/memory${q}`);
      const data = await res.json();
      const folders = Array.isArray(data.folders) ? data.folders : [];
      const items = Array.isArray(data.items) ? data.items : [];

      if (folderFilter) {
        folderFilter.innerHTML =
          '<option value="">All folders</option>' +
          folders
            .map(
              f =>
                `<option value="${escapeHtml(f.name)}"${
                  f.name === selectedFolder ? ' selected' : ''
                }>${escapeHtml(f.name)} (${f.count})</option>`,
            )
            .join('');
      }

      if (items.length === 0) {
        listEl.innerHTML = '<p style="color:var(--text-muted); font-size:13px;">No memories in this folder yet.</p>';
      } else {
        listEl.innerHTML = items
          .map(m => {
            const kwHtml = (m.keywords || []).map(k => `<span class="memory-trigger-pill">${escapeHtml(k)}</span>`).join('');
            const loreBadge = m.onlyWhenTriggered ? '<span class="mcp-type-badge">World-book</span>' : '';
            const pinBadge = m.pinned ? '<span class="mcp-type-badge">Pinned</span>' : '';
            return `
              <div class="memory-entry-row">
                <input type="checkbox" class="memory-select-cb" value="${m.id}" />
                <div style="flex:1; min-width:0;">
                  <div style="font-size:13px; margin-bottom:4px;">${escapeHtml(m.content)}</div>
                  <div style="font-size:11px; color:var(--text-muted);">
                    <span class="mcp-type-badge">${escapeHtml(m.folder || 'fact')}</span>
                    ${pinBadge} ${loreBadge} ${kwHtml}
                  </div>
                </div>
                <button type="button" class="btn-text-action danger memory-del-btn" data-mem-id="${m.id}">Delete</button>
              </div>
            `;
          })
          .join('');
      }

      if (memoryMapVisible && mapEl) {
        const gRes = await fetch('/api/memory/graph');
        const graph = await gRes.json();
        renderMemoryMapSvg(mapEl, graph);
      }
      updateMemoryBulkButtons();
    } catch (err) {
      listEl.innerHTML = `<p style="color:var(--danger);">Failed to load memories: ${escapeHtml(err.message)}</p>`;
    }
  }

  function renderMemoryMapSvg(container, graph) {
    const nodes = graph?.nodes || [];
    const hubs = graph?.hubs || [];
    const links = graph?.links || [];
    if (nodes.length === 0) {
      container.innerHTML = '<div style="font-size:12px; color:var(--text-muted);">Add memories to view the Memory Map graph.</div>';
      return;
    }
    const width = 620;
    const height = 240;
    const cx = width / 2;
    const cy = height / 2;
    const coords = nodes.map((n, i) => {
      const hubAngle = hubs.length ? (n.hubIndex / Math.max(1, hubs.length)) * Math.PI * 2 : 0;
      const nodeAngle = hubAngle + ((i % 7) - 3) * 0.28;
      const radius = 50 + (i % 4) * 24;
      return {
        x: Math.max(24, Math.min(width - 24, cx + Math.cos(nodeAngle) * radius * 1.4)),
        y: Math.max(24, Math.min(height - 24, cy + Math.sin(nodeAngle) * radius * 0.75)),
      };
    });
    const lines = links
      .map(l => {
        const p1 = coords[l.a];
        const p2 = coords[l.b];
        if (!p1 || !p2) return '';
        const stroke = l.why === 'keyword' ? 'var(--accent)' : 'var(--border-strong)';
        return `<line x1="${p1.x.toFixed(1)}" y1="${p1.y.toFixed(1)}" x2="${p2.x.toFixed(1)}" y2="${p2.y.toFixed(1)}" stroke="${stroke}" stroke-opacity="0.6" stroke-width="${l.why === 'keyword' ? 2 : 1}" />`;
      })
      .join('');
    const dots = nodes
      .map((n, i) => {
        const p = coords[i];
        return `<g><circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${n.pinned ? 7 : 5}" fill="var(--accent)"><title>${escapeHtml(
          `[${n.folder}] ${n.content}`,
        )}</title></circle><text x="${(p.x + 8).toFixed(1)}" y="${(p.y + 3).toFixed(1)}" font-size="10" fill="var(--text-muted)">${escapeHtml(
          String(n.content || '').slice(0, 18),
        )}</text></g>`;
      })
      .join('');
    container.innerHTML = `<svg viewBox="0 0 ${width} ${height}" style="width:100%; height:220px; display:block;">${lines}${dots}</svg>`;
  }

  function updateMemoryBulkButtons() {
    const selected = document.querySelectorAll('.memory-select-cb:checked').length;
    const moveBtn = document.getElementById('memoryBulkMoveBtn');
    const delBtn = document.getElementById('memoryBulkDeleteBtn');
    if (moveBtn) moveBtn.disabled = selected === 0;
    if (delBtn) delBtn.disabled = selected === 0;
  }

  document.getElementById('btnOpenMemoryManager')?.addEventListener('click', () => {
    document.getElementById('memoryManagerModal')?.classList.remove('hidden');
    refreshMemoryManager();
  });
  document.getElementById('memoryModalClose')?.addEventListener('click', () => {
    document.getElementById('memoryManagerModal')?.classList.add('hidden');
  });
  document.getElementById('memoryFolderFilter')?.addEventListener('change', refreshMemoryManager);
  document.getElementById('memoryCreateFolderBtn')?.addEventListener('click', async () => {
    const inp = document.getElementById('memoryNewFolderInput');
    const name = inp?.value.trim();
    if (!name) return;
    await fetch('/api/memory/folders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    inp.value = '';
    refreshMemoryManager();
  });
  document.getElementById('memoryAddEntryBtn')?.addEventListener('click', async () => {
    const contentEl = document.getElementById('memoryAddContentInput');
    const kwEl = document.getElementById('memoryAddKeywordsInput');
    const wbEl = document.getElementById('memoryAddWorldBookCheck');
    const folderEl = document.getElementById('memoryFolderFilter');
    const content = contentEl?.value.trim();
    if (!content) return;
    await fetch('/api/memory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content,
        folder: folderEl?.value || 'fact',
        keywords: kwEl?.value || '',
        onlyWhenTriggered: wbEl?.checked === true,
      }),
    });
    contentEl.value = '';
    if (kwEl) kwEl.value = '';
    if (wbEl) wbEl.checked = false;
    refreshMemoryManager();
  });
  document.getElementById('memoryToggleMapBtn')?.addEventListener('click', () => {
    memoryMapVisible = !memoryMapVisible;
    document.getElementById('memoryMapContainer')?.classList.toggle('hidden', !memoryMapVisible);
    if (memoryMapVisible) refreshMemoryManager();
  });
  document.getElementById('memoryListContainer')?.addEventListener('click', async e => {
    const delBtn = e.target.closest('.memory-del-btn');
    if (delBtn) {
      await fetch(`/api/memory/${encodeURIComponent(delBtn.dataset.memId)}`, { method: 'DELETE' });
      refreshMemoryManager();
      return;
    }
    if (e.target.classList.contains('memory-select-cb')) updateMemoryBulkButtons();
  });
  document.getElementById('memoryBulkMoveBtn')?.addEventListener('click', async () => {
    const ids = Array.from(document.querySelectorAll('.memory-select-cb:checked')).map(c => Number(c.value));
    const target = document.getElementById('memoryNewFolderInput')?.value.trim() || 'fact';
    if (!ids.length) return;
    await fetch('/api/memory/bulk-move', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids, folder: target }),
    });
    refreshMemoryManager();
  });
  document.getElementById('memoryBulkDeleteBtn')?.addEventListener('click', async () => {
    const ids = Array.from(document.querySelectorAll('.memory-select-cb:checked')).map(c => Number(c.value));
    if (!ids.length) return;
    await fetch('/api/memory/bulk-delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
    refreshMemoryManager();
  });
})();
