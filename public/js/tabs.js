// Multi-conversation tabs — run several conversations in parallel and switch
// between them. The engine already supports concurrent runs keyed by sessionId;
// this adds the tab UI + per-tab buffering on top.
(function () {
  const openTabs = new Map(); // sessionId -> { title, messages: Array|null }
  let tabBar = null;

  function renderTabBar() {
    if (!tabBar) return;
    tabBar.innerHTML = '';
    for (const [sid, t] of openTabs.entries()) {
      const running = runningSessionIds.has(sid);
      const active = sid === currentSessionId;
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'conv-tab' + (active ? ' active' : '');
      el.title = running ? 'Running in background…' : 'Conversation';
      const dot = running ? '<span class="conv-tab-dot"></span>' : '';
      el.innerHTML =
        dot +
        `<span class="conv-tab-label">${escapeHtml(t.title || 'Conversation')}</span>` +
        `<span class="conv-tab-close" data-close="${escapeHtml(sid)}" title="Close tab">&times;</span>`;
      el.addEventListener('click', e => {
        const close = e.target.closest('.conv-tab-close');
        if (close) {
          e.stopPropagation();
          removeTab(sid);
          return;
        }
        activateTab(sid);
      });
      tabBar.appendChild(el);
    }

    const plus = document.createElement('button');
    plus.type = 'button';
    plus.className = 'conv-tab conv-tab-add';
    plus.textContent = '+';
    plus.title = 'New conversation (Ctrl+N)';
    plus.addEventListener('click', () => createNewChatTab());
    tabBar.appendChild(plus);
  }

  function ensureTab(sessionId, title) {
    if (!sessionId) return;
    if (!openTabs.has(sessionId)) {
      openTabs.set(sessionId, { title: title || 'New Conversation', messages: null });
    } else if (title && (openTabs.get(sessionId).title === 'New Conversation' || openTabs.get(sessionId).title === 'Conversation')) {
      openTabs.get(sessionId).title = title;
    }
    renderTabBar();
  }

  function setTabMessages(sessionId, messages) {
    const t = openTabs.get(sessionId);
    if (t) t.messages = Array.isArray(messages) ? messages.slice() : messages;
  }
  function getTabMessages(sessionId) {
    const t = openTabs.get(sessionId);
    return t ? t.messages : null;
  }

  async function activateTab(sessionId) {
    if (!openTabs.has(sessionId)) ensureTab(sessionId);

    // Persist current active tab into its own cache + the server archive.
    if (currentSessionId && currentSessionId !== sessionId && chatHistory && chatHistory.length) {
      setTabMessages(currentSessionId, chatHistory);
      try {
        await saveCurrentSessionToArchive();
      } catch (e) {}
    }

    currentSessionId = sessionId;
    sessionStorage.setItem('harness_tab_session_id', sessionId);
    localStorage.setItem(hsScopeKey('active_session_id'), sessionId);

    let messages = getTabMessages(sessionId);
    if (!Array.isArray(messages)) {
      try {
        const r = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`);
        if (r.ok) {
          const s = await r.json();
          messages = (s && s.messages) || [];
        }
      } catch (e) {}
    }
    if (!Array.isArray(messages)) messages = [];

    chatHistory = messages;

    const container = document.getElementById('chatMessages');
    if (container) {
      container.innerHTML = '';
      messages.forEach(m => renderMessageItem(m, container));
      container.scrollTop = container.scrollHeight;
    }

    // Refresh run-state UI for this session.
    isAgentRunning = runningSessionIds.has(sessionId);
    const sendBtn = document.getElementById('sendBtn');
    const stopBtn = document.getElementById('stopAgentBtn');
    if (isAgentRunning) {
      if (stopBtn) stopBtn.classList.remove('hidden');
      if (sendBtn) {
        sendBtn.classList.remove('hidden');
        sendBtn.title = 'Queue message / Send to active run (Enter)';
      }
    } else {
      if (stopBtn) stopBtn.classList.add('hidden');
      if (sendBtn) {
        sendBtn.classList.remove('hidden');
        sendBtn.title = 'Send message (Enter)';
      }
    }

    renderTabBar();
  }

  function createNewChatTab() {
    // createNewChat() archives the current tab, mints a fresh session id, and
    // clears the UI. We then register that new session as a tab.
    createNewChat();
    ensureTab(currentSessionId);
  }

  function removeTab(sessionId) {
    openTabs.delete(sessionId);
    if (currentSessionId === sessionId) {
      const next = [...openTabs.keys()][0];
      if (next) {
        activateTab(next);
      } else {
        createNewChatTab();
      }
    } else {
      renderTabBar();
    }
  }

  // Background streaming buffers (called from agent.js's event router).
  function updateBackgroundText(sessionId, delta) {
    const t = openTabs.get(sessionId);
    if (!t) return;
    if (!Array.isArray(t.messages)) t.messages = [];
    const last = t.messages[t.messages.length - 1];
    if (last && last.role === 'assistant') last.content = (last.content || '') + (delta || '');
    else t.messages.push({ role: 'assistant', content: delta || '' });
  }
  function setBackgroundMessages(sessionId, messages) {
    setTabMessages(sessionId, messages);
    renderTabBar();
  }
  function markBackgroundDone() {
    renderTabBar();
  }

  function setupConversationTabs() {
    tabBar = document.getElementById('conversationTabs');
    if (!tabBar) return;
    ensureTab(currentSessionId || mintSessionId());
    renderTabBar();
  }

  window.convTabs = {
    openTabs,
    ensureTab,
    setTabMessages,
    getTabMessages,
    activateTab,
    removeTab,
    createNewChatTab,
    updateBackgroundText,
    setBackgroundMessages,
    markBackgroundDone,
    renderTabBar,
  };
  window.ensureTab = ensureTab;
  window.setupConversationTabs = setupConversationTabs;
})();
