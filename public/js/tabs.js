// Multi-conversation tabs — run several conversations in parallel and switch
// between them. The engine already supports concurrent runs keyed by sessionId;
// this module provides the tab bar UI, per-tab message caching, accessible
// keyboard navigation, session persistence, and smart lifecycle management.
(function () {
  const openTabs = new Map(); // sessionId -> { title: string, messages: Array|null, createdAt: number }
  let tabBar = null;
  function getStorageKey() {
    return typeof hsScopeKey === 'function' ? hsScopeKey('open_tabs') : 'harness_open_tabs';
  }
  function getTabSessionKey() {
    return typeof hsScopeKey === 'function' ? hsScopeKey('tab_session_id') : 'harness_tab_session_id';
  }

  // Cap persisted per-tab messages so we never blow the sessionStorage quota.
  // We keep the tail (most recent) messages; it is enough to restore a tab's
  // visible conversation after a reload. Full lossless history stays in the
  // server archive (sessions.json).
  const MAX_PERSISTED_MSGS = 120;

  function persistTabs() {
    try {
      const list = [];
      for (const [id, t] of openTabs.entries()) {
        const entry = { id, title: t.title || 'Conversation' };
        if (Array.isArray(t.messages)) {
          const slim = t.messages.slice(-MAX_PERSISTED_MSGS);
          entry.messages = slim;
        }
        list.push(entry);
      }
      sessionStorage.setItem(getStorageKey(), JSON.stringify(list));
      if (currentSessionId) {
        sessionStorage.setItem(getTabSessionKey(), currentSessionId);
      }
    } catch (e) {}
  }

  function getCleanTitle(raw) {
    if (!raw) return 'Conversation';
    let clean = String(raw)
      .replace(/^[/#@\s]+/, '')
      .trim();
    clean = clean.split('\n')[0].trim();
    if (!clean) return 'Conversation';
    return clean.length > 26 ? clean.slice(0, 24) + '…' : clean;
  }

  function renderTabBar() {
    if (!tabBar) return;
    tabBar.innerHTML = '';

    const tabEntries = Array.from(openTabs.entries());
    if (tabEntries.length > 0) {
      tabBar.setAttribute('role', 'toolbar');
      tabBar.setAttribute('aria-label', 'Open conversations');
    } else {
      tabBar.removeAttribute('role');
      tabBar.removeAttribute('aria-label');
    }

    tabEntries.forEach(([sid, t], index) => {
      const running = runningSessionIds.has(sid);
      const active = sid === currentSessionId;
      const tabEl = document.createElement('div');
      tabEl.className = 'conv-tab' + (active ? ' active' : '') + (running ? ' is-running' : '');
      tabEl.setAttribute('role', 'button');
      tabEl.setAttribute('aria-pressed', active ? 'true' : 'false');
      tabEl.setAttribute('tabindex', active ? '0' : '-1');
      tabEl.setAttribute('data-session-id', sid);
      tabEl.title = `${t.title || 'Conversation'} (${sid.slice(0, 8)})\n• Click to switch\n• Double-click to rename\n• Middle-click or × to close`;

      const dot = running ? '<span class="conv-tab-dot" title="Agent executing in background…"></span>' : '';

      tabEl.innerHTML =
        dot +
        `<span class="conv-tab-label" title="${escapeHtml(t.title || 'Conversation')}">${escapeHtml(t.title || 'Conversation')}</span>` +
        `<span class="conv-tab-close" data-close="${escapeHtml(sid)}" aria-hidden="true" title="Close tab (Middle-click)">&times;</span>`;

      // Tab selection click
      tabEl.addEventListener('click', e => {
        if (e.target.closest('.conv-tab-close')) {
          e.stopPropagation();
          removeTab(sid);
          return;
        }
        if (!active) {
          activateTab(sid);
        }
      });

      // Keyboard close support (WCAG 2.1)
      tabEl.addEventListener('keydown', e => {
        if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          removeTab(sid);
        }
      });

      // Middle-click to close
      tabEl.addEventListener('auxclick', e => {
        if (e.button === 1) {
          e.preventDefault();
          e.stopPropagation();
          removeTab(sid);
        }
      });

      // Double-click inline rename
      const labelEl = tabEl.querySelector('.conv-tab-label');
      if (labelEl) {
        labelEl.addEventListener('dblclick', e => {
          e.stopPropagation();
          startInlineRename(sid, labelEl);
        });
      }

      // Keyboard navigation on tabs
      tabEl.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          activateTab(sid);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          const next = tabEntries[(index + 1) % tabEntries.length];
          if (next) activateTab(next[0]);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          const prev = tabEntries[(index - 1 + tabEntries.length) % tabEntries.length];
          if (prev) activateTab(prev[0]);
        } else if (e.key === 'Delete') {
          e.preventDefault();
          removeTab(sid);
        }
      });

      tabBar.appendChild(tabEl);

      if (active) {
        requestAnimationFrame(() => {
          tabEl.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
        });
      }
    });

    // Add Tab Button
    const plus = document.createElement('button');
    plus.type = 'button';
    plus.className = 'conv-tab conv-tab-add';
    plus.id = 'newConversationTabBtn';
    plus.textContent = '+';
    plus.setAttribute('aria-label', 'New conversation tab');
    plus.title = 'New conversation tab (Ctrl+N)';
    plus.addEventListener('click', () => createNewChatTab());
    tabBar.appendChild(plus);
  }

  function startInlineRename(sessionId, labelElement) {
    const currentTitle = openTabs.get(sessionId)?.title || 'Conversation';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'conv-tab-rename-input';
    input.value = currentTitle;
    input.maxLength = 36;

    let finished = false;
    const finish = save => {
      if (finished) return;
      finished = true;
      if (save) {
        const val = input.value.trim();
        updateTabTitle(sessionId, val || currentTitle);
      } else {
        renderTabBar();
      }
    };

    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
      }
    });
    input.addEventListener('blur', () => finish(true));

    labelElement.replaceWith(input);
    input.focus();
    input.select();
  }

  function updateTabTitle(sessionId, newTitle) {
    if (!sessionId || !newTitle) return;
    const tab = openTabs.get(sessionId);
    if (!tab) return;
    tab.title = newTitle;
    persistTabs();

    // Update label in DOM without full redraw if possible
    const tabEl = tabBar ? tabBar.querySelector(`[data-session-id="${sessionId}"]`) : null;
    if (tabEl) {
      const label = tabEl.querySelector('.conv-tab-label');
      if (label) {
        label.textContent = newTitle;
        label.title = newTitle;
      }
      tabEl.title = `${newTitle} (${sessionId.slice(0, 8)})\n• Click to switch\n• Double-click to rename\n• Middle-click or × to close`;
    } else {
      renderTabBar();
    }
  }

  function updateTabTitleFromPrompt(sessionId, prompt) {
    if (!sessionId || !prompt) return;
    const tab = openTabs.get(sessionId);
    if (!tab) return;
    const isGeneric =
      !tab.title || tab.title === 'New Conversation' || tab.title === 'Conversation' || /^Chat \d+$/i.test(tab.title);
    if (!isGeneric) return;
    const clean = getCleanTitle(prompt);
    updateTabTitle(sessionId, clean);
  }

  function ensureTab(sessionId, title) {
    if (!sessionId) return;
    if (!openTabs.has(sessionId)) {
      openTabs.set(sessionId, {
        title: title || 'New Conversation',
        messages: null,
        createdAt: Date.now(),
      });
    } else if (
      title &&
      (openTabs.get(sessionId).title === 'New Conversation' || openTabs.get(sessionId).title === 'Conversation')
    ) {
      openTabs.get(sessionId).title = title;
    }
    persistTabs();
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

  async function activateTab(sessionId, switchNav = true) {
    if (!openTabs.has(sessionId)) ensureTab(sessionId);

    // Save outgoing tab's messages into memory cache and archive (asynchronously so UI does not block)
    if (currentSessionId && currentSessionId !== sessionId && chatHistory && chatHistory.length) {
      setTabMessages(currentSessionId, chatHistory);
      saveCurrentSessionToArchive().catch(() => {});
    }

    currentSessionId = sessionId;
    sessionStorage.setItem(getTabSessionKey(), sessionId);
    localStorage.setItem(hsScopeKey('active_session_id'), sessionId);

    // Immediately render tab bar to show active highlight with 0ms latency
    renderTabBar();

    let messages = getTabMessages(sessionId);
    if (!Array.isArray(messages)) {
      const isFresh = typeof freshlyMintedSessionIds !== 'undefined' && freshlyMintedSessionIds.has(sessionId);
      if (!isFresh) {
        try {
          const cached =
            typeof allCachedSessions !== 'undefined' && Array.isArray(allCachedSessions)
              ? allCachedSessions.find(s => s && s.id === sessionId)
              : null;
          if (cached) {
            messages = cached.messages || [];
          } else {
            const r = await fetch('/api/sessions');
            if (r.ok) {
              const list = await r.json();
              if (Array.isArray(list)) {
                if (typeof allCachedSessions !== 'undefined') allCachedSessions = list;
                const found = list.find(s => s && s.id === sessionId);
                messages = (found && found.messages) || [];
              }
            }
          }
        } catch (e) {}
      }
    }
    if (!Array.isArray(messages)) messages = [];

    chatHistory = messages;
    setTabMessages(sessionId, messages);

    // If incoming tab has a generic title but has messages, derive title from first user prompt
    const currentTab = openTabs.get(sessionId);
    if (
      currentTab &&
      (!currentTab.title || currentTab.title === 'New Conversation' || currentTab.title === 'Conversation')
    ) {
      const firstUserMsg = messages.find(m => m.role === 'user');
      if (firstUserMsg) {
        currentTab.title = getCleanTitle(firstUserMsg.content);
        persistTabs();
      }
    }

    const container = document.getElementById('chatMessages');
    if (container) {
      if (messages.length === 0) {
        if (typeof renderWelcomeCard === 'function') {
          renderWelcomeCard(container);
        } else {
          container.innerHTML = '';
        }
      } else {
        container.innerHTML = '<div class="chat-virtual-content" id="virtualContent"></div>';
        const vc = document.getElementById('virtualContent') || container;
        messages.forEach(m => renderMessageItem(m, vc));
      }
      container.scrollTop = container.scrollHeight;
    }

    // Clear active streaming bubble references so they don't linger across tab switches
    currentAssistantRow = null;
    currentBubbleBody = null;
    currentAssistantBubble = null;
    currentThinkingBox = null;
    currentThinkingContent = null;
    currentThinkingStartTime = null;
    if (currentThinkingTimer) {
      clearInterval(currentThinkingTimer);
      currentThinkingTimer = null;
    }
    currentToolCard = null;

    // Refresh run-state UI for this session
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

    // Ensure Chat tab is active in the nav header only when switchNav requested
    if (switchNav) {
      const chatTab = document.querySelector('.nav-tab[data-tab="chat"]');
      if (chatTab && !chatTab.classList.contains('active')) chatTab.click();

      // Focus composer input
      const textarea = document.getElementById('composerInput');
      if (textarea) textarea.focus();
    }

    persistTabs();
    renderTabBar();
  }

  async function createNewChatTab(customTitle = null) {
    // Persist outgoing session asynchronously without blocking UI
    if (currentSessionId && chatHistory && chatHistory.length > 0) {
      setTabMessages(currentSessionId, chatHistory);
      saveCurrentSessionToArchive().catch(() => {});
    }

    // Mint a new session
    const newSid = mintSessionId();

    // Choose default title
    let title = customTitle;
    if (!title) {
      const existingNewCount = Array.from(openTabs.values()).filter(
        t => t.title === 'New Conversation' || /^Chat \d+$/i.test(t.title),
      ).length;
      title = existingNewCount === 0 ? 'New Conversation' : `Chat ${openTabs.size + 1}`;
    }

    openTabs.set(newSid, {
      title,
      messages: [],
      createdAt: Date.now(),
    });

    currentSessionId = newSid;
    sessionStorage.setItem(getTabSessionKey(), currentSessionId);
    localStorage.setItem(hsScopeKey('active_session_id'), currentSessionId);

    // Reset composer & execution states for the fresh chat
    isAgentRunning = false;
    messageQueue = [];
    if (typeof renderMessageQueueTray === 'function') renderMessageQueueTray();

    chatHistory = [];
    chatImageOverride = null;

    currentAssistantRow = null;
    currentBubbleBody = null;
    currentAssistantBubble = null;
    currentThinkingBox = null;
    currentThinkingContent = null;
    currentThinkingStartTime = null;
    if (currentThinkingTimer) {
      clearInterval(currentThinkingTimer);
      currentThinkingTimer = null;
    }
    currentToolCard = null;

    const gaugeFill = document.getElementById('gaugeBarFill');
    const gaugeText = document.getElementById('gaugeText');
    if (gaugeFill) gaugeFill.style.width = '0%';
    if (gaugeText) gaugeText.textContent = '~0k / 128k (0%)';

    const sendBtn = document.getElementById('sendBtn');
    if (sendBtn) {
      sendBtn.classList.remove('hidden');
      sendBtn.title = 'Send message (Enter)';
    }
    const stopBtn = document.getElementById('stopAgentBtn');
    if (stopBtn) stopBtn.classList.add('hidden');

    const container = document.getElementById('chatMessages');
    if (container && typeof renderWelcomeCard === 'function') {
      renderWelcomeCard(container);
    }

    // Switch to Chat tab
    const navChatTab = document.querySelector('.nav-tab[data-tab="chat"]');
    if (navChatTab && !navChatTab.classList.contains('active')) navChatTab.click();

    // Focus composer
    const textarea = document.getElementById('composerInput');
    if (textarea) {
      textarea.value = '';
      textarea.focus();
    }

    persistTabs();
    renderTabBar();
    return newSid;
  }

  async function removeTab(sessionId, force = false) {
    if (!openTabs.has(sessionId)) return;

    // Protection: If an agent is actively running in this tab, prompt user
    if (runningSessionIds.has(sessionId) && !force) {
      const tabTitle = openTabs.get(sessionId)?.title || 'this conversation';
      const confirmed = await showConfirm(
        `An agent is actively running in "${tabTitle}". Stop execution and close this tab?`,
        { title: 'Close Running Tab', okText: 'Stop & Close', danger: true },
      );
      if (!confirmed) return;

      // User confirmed: Stop the running agent
      if (typeof handleStopAgent === 'function') {
        handleStopAgent(sessionId);
      }
    }

    // Archive messages if closing active session with messages
    if (sessionId === currentSessionId && chatHistory && chatHistory.length > 0) {
      try {
        await saveCurrentSessionToArchive();
      } catch (e) {}
    }

    const tabKeys = Array.from(openTabs.keys());
    const closingIdx = tabKeys.indexOf(sessionId);

    openTabs.delete(sessionId);
    persistTabs();

    if (currentSessionId === sessionId) {
      const remainingKeys = Array.from(openTabs.keys());
      if (remainingKeys.length > 0) {
        // Smart adjacent selection: prefer tab to the right, or tab to the left
        const nextIdx = Math.min(closingIdx, remainingKeys.length - 1);
        const nextId = remainingKeys[nextIdx];
        activateTab(nextId);
      } else {
        // If all tabs were closed, spawn a clean fresh tab
        createNewChatTab();
      }
    } else {
      renderTabBar();
    }
  }

  function cycleTab(direction = 1) {
    const keys = Array.from(openTabs.keys());
    if (keys.length <= 1) return;
    const currentIdx = keys.indexOf(currentSessionId);
    const nextIdx = (currentIdx + direction + keys.length) % keys.length;
    activateTab(keys[nextIdx]);
  }

  // Window keyboard shortcuts for tab management
  window.addEventListener('keydown', e => {
    // Ctrl+W: Close active tab (when on chat view and not inside an input that needs it)
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'w') {
      const chatPanel = document.getElementById('panel-chat');
      if (chatPanel && chatPanel.classList.contains('active')) {
        e.preventDefault();
        removeTab(currentSessionId);
      }
    }
    // Ctrl+PageDown / Ctrl+PageUp: Cycle tabs
    else if ((e.ctrlKey || e.metaKey) && (e.key === 'PageDown' || (e.key === 'Tab' && !e.shiftKey && e.altKey))) {
      e.preventDefault();
      cycleTab(1);
    } else if ((e.ctrlKey || e.metaKey) && (e.key === 'PageUp' || (e.key === 'Tab' && e.shiftKey && e.altKey))) {
      e.preventDefault();
      cycleTab(-1);
    }
  });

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
    persistTabs();
    renderTabBar();
  }

  function markBackgroundDone() {
    renderTabBar();
  }

  function setupConversationTabs() {
    tabBar = document.getElementById('conversationTabs');
    if (!tabBar) return;

    // Restore saved tabs from sessionStorage (including per-tab messages so a
    // reload does not collapse distinct conversations into one).
    try {
      const raw = sessionStorage.getItem(getStorageKey());
      if (raw) {
        const list = JSON.parse(raw);
        if (Array.isArray(list) && list.length > 0) {
          for (const item of list) {
            if (item && item.id) {
              openTabs.set(item.id, {
                title: item.title || 'Conversation',
                messages: Array.isArray(item.messages) ? item.messages : null,
                createdAt: Date.now(),
              });
            }
          }
        }
      }
    } catch (e) {}

    const savedActiveId = sessionStorage.getItem(getTabSessionKey()) || currentSessionId;
    const activeToSet =
      savedActiveId && openTabs.has(savedActiveId)
        ? savedActiveId
        : openTabs.keys().next().value || currentSessionId || mintSessionId();

    ensureTab(activeToSet);
    const hash = window.location.hash;
    const isOtherTabDeepLink = hash && !hash.startsWith('#/chat') && hash !== '#/' && hash !== '#';
    activateTab(activeToSet, !isOtherTabDeepLink);
  }

  window.convTabs = {
    openTabs,
    ensureTab,
    setTabMessages,
    getTabMessages,
    activateTab,
    removeTab,
    createNewChatTab,
    updateTabTitle,
    updateTabTitleFromPrompt,
    updateBackgroundText,
    setBackgroundMessages,
    markBackgroundDone,
    renderTabBar,
    cycleTab,
  };
  window.ensureTab = ensureTab;
  window.setupConversationTabs = setupConversationTabs;
})();
