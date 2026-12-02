// MESSAGE QUEUE SYSTEM
// ==========================================================================
let messageQueue = [];
let chatPinnedToBottom = true;

function setupChatAutoScroll() {
  const container = document.getElementById('chatMessages');
  if (!container || container._hasAutoScrollBound) return container;
  container._hasAutoScrollBound = true;
  container.addEventListener(
    'scroll',
    () => {
      const distanceFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
      chatPinnedToBottom = distanceFromBottom < 80;
    },
    { passive: true },
  );
  return container;
}

function scrollChatToBottom(force = false) {
  const container = setupChatAutoScroll();
  if (!container) return;
  const shouldScroll = force || chatPinnedToBottom;
  if (!shouldScroll) return;
  if (force) chatPinnedToBottom = true;
  // Bypass the CSS `scroll-behavior: smooth` animation so the jump to the
  // latest message is instant (streaming auto-scroll must track the newest
  // token; a smooth animation lags behind). Restore the original behavior.
  const prevBehavior = container.style.scrollBehavior;
  container.style.scrollBehavior = 'auto';
  container.scrollTop = container.scrollHeight;
  container.style.scrollBehavior = prevBehavior;
}
window.scrollChatToBottom = scrollChatToBottom;

function queueMessage(text) {
  if (!text || !text.trim()) return;
  const id = 'q_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
  messageQueue.push({ id, text: text.trim(), timestamp: Date.now() });
  persistQueue();
  renderMessageQueueTray();
  if (typeof audioEngine !== 'undefined' && audioEngine) audioEngine.playBlip();
  showToast('Message added to queue. Click "Send Now" to deliver to current run.', 'info');
}

function getQueueStorageKey() {
  return typeof hsScopeKey === 'function' ? hsScopeKey('message_queue') : 'harness_message_queue';
}

function persistQueue() {
  try {
    sessionStorage.setItem(getQueueStorageKey(), JSON.stringify(messageQueue));
  } catch (e) {}
}

function restoreQueue() {
  try {
    const raw = sessionStorage.getItem(getQueueStorageKey());
    if (raw) {
      const list = JSON.parse(raw);
      if (Array.isArray(list)) {
        messageQueue = list.filter(i => i && typeof i.text === 'string' && i.text.trim());
      }
    }
  } catch (e) {}
}

function removeQueuedMessage(id) {
  messageQueue = messageQueue.filter(item => item.id !== id);
  persistQueue();
  renderMessageQueueTray();
}

function editQueuedMessage(id, newText) {
  const item = messageQueue.find(i => i.id === id);
  if (!item || !newText) return;
  item.text = String(newText).trim();
  persistQueue();
  renderMessageQueueTray();
}

function moveQueuedMessage(id, dir) {
  const idx = messageQueue.findIndex(i => i.id === id);
  if (idx === -1) return;
  const target = idx + dir;
  if (target < 0 || target >= messageQueue.length) return;
  const [item] = messageQueue.splice(idx, 1);
  messageQueue.splice(target, 0, item);
  persistQueue();
  renderMessageQueueTray();
}

function sendQueuedDirectly(id) {
  const idx = messageQueue.findIndex(item => item.id === id);
  if (idx === -1) return;
  const item = messageQueue[idx];
  messageQueue.splice(idx, 1);
  persistQueue();
  renderMessageQueueTray();

  if (isAgentRunning && ws && ws.readyState === WebSocket.OPEN) {
    ws.send(
      JSON.stringify({
        type: 'inject_message',
        payload: {
          sessionId: currentSessionId,
          text: item.text,
        },
      }),
    );
    appendInjectedUserMessage(item.text);
    if (typeof audioEngine !== 'undefined' && audioEngine) audioEngine.playBlip();
    showToast('Sent directly to agent', 'success');
  } else {
    executeQueuedMessage(item.text);
  }
}

function appendInjectedUserMessage(text) {
  const container = document.getElementById('chatMessages');
  const row = document.createElement('div');
  row.className = 'chatgpt-message user';
  row.innerHTML = `
    <div class="chatgpt-bubble">
      <div class="chatgpt-tag-badge">⚡ Sent to active agent run</div>
      <div class="chatgpt-bubble-content">${escapeHtml(text)}</div>
      <div class="chatgpt-bubble-meta">${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
    </div>
  `;
  container.appendChild(row);
  chatHistory.push({ role: 'user', content: text });
  scrollChatToBottom(true);

  // Reset assistant streaming tracking pointers so subsequent response
  // forms a fresh bubble below this user message
  currentAssistantRow = null;
  currentBubbleBody = null;
  currentAssistantBubble = null;
  currentThinkingBox = null;
  currentThinkingContent = null;
}

function executeQueuedMessage(text) {
  const textarea = document.getElementById('composerInput');
  if (textarea) textarea.value = text;
  handleSendPrompt();
}

function renderMessageQueueTray() {
  const tray = document.getElementById('messageQueueTray');
  if (!tray) return;

  if (messageQueue.length === 0) {
    tray.innerHTML = '';
    tray.classList.add('hidden');
    return;
  }

  tray.classList.remove('hidden');
  tray.innerHTML = `
    <div class="queued-tray-header">
      <span class="queued-tray-title">📋 Queued Messages (${messageQueue.length})</span>
      <span class="queued-tray-hint">edit · reorder · send now</span>
    </div>
    ${messageQueue
      .map(
        (item, index) => `
    <div class="queued-message-card" data-queue-id="${item.id}">
      <div class="queued-card-left">
        <div class="queued-pill">
          <span class="queued-dot"></span>
          <span>QUEUED ${messageQueue.length > 1 ? `#${index + 1}` : ''}</span>
        </div>
        <span class="queued-content-text" title="${escapeHtml(item.text)}">${escapeHtml(item.text)}</span>
      </div>
      <div class="queued-card-actions">
        <div class="queued-reorder">
          <button class="btn-queue-mini" data-action="move-queued-message" data-id="${item.id}" data-delta="-1" ${index === 0 ? 'disabled' : ''} title="Move up">↑</button>
          <button class="btn-queue-mini" data-action="move-queued-message" data-id="${item.id}" data-delta="1" ${index === messageQueue.length - 1 ? 'disabled' : ''} title="Move down">↓</button>
        </div>
        <button class="btn-queue-send-now" data-action="send-queued-directly" data-id="${item.id}" title="Send directly to running agent to consider now">
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2">
            <line x1="22" y1="2" x2="11" y2="13"/>
            <polygon points="22 2 15 22 11 13 2 9 22 2"/>
          </svg>
          <span>Send Now</span>
        </button>
        <button class="btn-queue-mini" data-action="start-edit-queued-message" data-id="${item.id}" title="Edit queued message">✎</button>
        <button class="btn-queue-cancel" data-action="remove-queued-message" data-id="${item.id}" title="Cancel queued message">✕</button>
      </div>
      <textarea class="queued-edit-input hidden" data-queue-edit="${item.id}" rows="2"></textarea>
      <div class="queued-edit-actions hidden" data-queue-editbar="${item.id}">
        <button class="btn-queue-mini" data-action="save-edit-queued-message" data-id="${item.id}">Save</button>
        <button class="btn-queue-mini" data-action="cancel-edit-queued-message" data-id="${item.id}">Cancel</button>
      </div>
    </div>
  `,
      )
      .join('')}
  `;
}

function startEditQueuedMessage(id) {
  const card = document.querySelector(`.queued-message-card[data-queue-id="${id}"]`);
  if (!card) return;
  const item = messageQueue.find(i => i.id === id);
  const input = card.querySelector('.queued-edit-input');
  const bar = card.querySelector('.queued-edit-actions');
  const text = card.querySelector('.queued-content-text');
  if (input && bar && text) {
    input.value = item ? item.text : '';
    text.classList.add('hidden');
    input.classList.remove('hidden');
    bar.classList.remove('hidden');
    input.focus();
  }
}

function saveEditQueuedMessage(id) {
  const card = document.querySelector(`.queued-message-card[data-queue-id="${id}"]`);
  if (!card) return;
  const input = card.querySelector('.queued-edit-input');
  const bar = card.querySelector('.queued-edit-actions');
  const text = card.querySelector('.queued-content-text');
  const val = input && input.value ? input.value.trim() : '';
  if (val) editQueuedMessage(id, val);
  if (text && input && bar) {
    text.classList.remove('hidden');
    input.classList.add('hidden');
    bar.classList.add('hidden');
  }
}

function cancelEditQueuedMessage(id) {
  const card = document.querySelector(`.queued-message-card[data-queue-id="${id}"]`);
  if (!card) return;
  const input = card.querySelector('.queued-edit-input');
  const bar = card.querySelector('.queued-edit-actions');
  const text = card.querySelector('.queued-content-text');
  if (text && input && bar) {
    text.classList.remove('hidden');
    input.classList.add('hidden');
    bar.classList.add('hidden');
  }
}

window.sendQueuedDirectly = sendQueuedDirectly;
window.removeQueuedMessage = removeQueuedMessage;
window.editQueuedMessage = editQueuedMessage;
window.moveQueuedMessage = moveQueuedMessage;
window.startEditQueuedMessage = startEditQueuedMessage;
window.saveEditQueuedMessage = saveEditQueuedMessage;
window.cancelEditQueuedMessage = cancelEditQueuedMessage;
window.restoreQueue = restoreQueue;

function handleSendPrompt() {
  const textarea = document.getElementById('composerInput');
  const text = textarea.value.trim();

  // One-time restore of a persisted queue from a previous page load.
  if (!window.__queueRestored) {
    window.__queueRestored = true;
    restoreQueue();
    if (messageQueue.length) renderMessageQueueTray();
  }

  // If the agent is currently running *in this conversation/tab*. We check the
  // per-session running set rather than the global isAgentRunning flag so that a
  // prompt typed in a different (non-running) conversation is never hijacked
  // into another tab's running agent — it should start a fresh run instead.
  if (isAgentRunning && runningSessionIds.has(currentSessionId)) {
    if (text) {
      // First enter into the queue!
      queueMessage(text);
      textarea.value = '';
      textarea.style.height = 'auto';
      autocompleteState.visible = false;
      renderAutocompletePopover();
      return;
    }
    // If input is empty but there's a queued message, clicking send dispatches it directly to the active agent run!
    if (messageQueue.length > 0) {
      sendQueuedDirectly(messageQueue[0].id);
      return;
    }
    return;
  }

  if (!text) return;

  textarea.value = '';
  textarea.style.height = 'auto';
  autocompleteState.visible = false;
  renderAutocompletePopover();

  // Check for local slash commands before sending to LLM
  if (text.startsWith('/')) {
    const cmd = text.split(' ')[0].toLowerCase();
    if (cmd === '/init') {
      appendUserMessage('/init');
      runInitAgentsCommand();
      return;
    }
    if (cmd === '/compact' || cmd === '/tiered') {
      appendUserMessage(text);
      runCompactHistoryCommand();
      return;
    }
    if (cmd === '/autocompact' || cmd === '/auto-compact') {
      appendUserMessage(text);
      if (typeof runAutoCompactCommand === 'function') {
        runAutoCompactCommand(text);
      }
      return;
    }
    if (cmd === '/undo') {
      appendUserMessage('/undo');
      runUndoTurnCommand();
      return;
    }
    if (cmd === '/doctor') {
      appendUserMessage('/doctor');
      runDoctorCommand();
      return;
    }
    if (cmd === '/plan') {
      toggleAgentMode();
      appendAssistantNotification(`Switched mode to **${currentSettings.agentMode} MODE**`);
      return;
    }
    if (cmd === '/repomap') {
      appendUserMessage('/repomap');
      runRepoMapCommand();
      return;
    }
    if (cmd === '/cost' || cmd === '/stats') {
      appendUserMessage(text);
      runCostStatsCommand();
      return;
    }
    if (cmd === '/history' || cmd === '/sessions') {
      openSessionsModal();
      return;
    }
    if (cmd === '/clear') {
      clearChatHistory();
      return;
    }
    if (cmd === '/help') {
      appendUserMessage('/help');
      showHelpCommandCard();
      return;
    }
    if (cmd === '/btw') {
      const question = text.slice(5).trim();
      runQuickSideQuestion(question, true);
      return;
    }
    if (cmd === '/goal') {
      const goalArgs = text.slice(5).trim();
      if (!goalArgs) {
        openGoalModal();
        return;
      }
      // Fall through to start_run via WebSocket (server runs runGoal for /goal ...)
    }
    if (cmd === '/caveman') {
      const level = (text.slice(8).trim().toLowerCase() || 'full');
      const allowed = ['off', 'lite', 'full', 'ultra'];
      const chosen = allowed.includes(level) ? level : 'full';
      currentSettings.cavemanMode = chosen;
      fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cavemanMode: chosen }),
      }).catch(() => {});
      appendAssistantNotification(`🪨 Caveman reply mode set to **${chosen.toUpperCase()}**.`);
      return;
    }
  }

  // Append user bubble
  appendUserMessage(text);
  if (window.convTabs && typeof window.convTabs.updateTabTitleFromPrompt === 'function') {
    window.convTabs.updateTabTitleFromPrompt(currentSessionId, text);
  }
  if (typeof audioEngine !== 'undefined' && audioEngine) audioEngine.playBlip();

  isAgentRunning = true;
  runningSessionIds.add(currentSessionId);
  // Persist the user's prompt shortly after the run starts, even if the agent
  // has not produced any streamed text yet (e.g. a run that is mostly tool
  // activity). Without this, a refresh before the first token would otherwise
  // lose the conversation's opening message.
  scheduleAutosave();
  window.__harnessCockpit?.onLifecycle?.('starting', { sessionId: currentSessionId });
  window.__harnessCockpit?.onLifecycle?.('running', { sessionId: currentSessionId });
  if (window.convTabs && typeof window.convTabs.renderTabBar === 'function') {
    window.convTabs.renderTabBar();
  }
  const stopBtn = document.getElementById('stopAgentBtn');
  if (stopBtn) stopBtn.classList.remove('hidden');
  const sendBtn = document.getElementById('sendBtn');
  if (sendBtn) {
    sendBtn.classList.remove('hidden');
    sendBtn.title = 'Queue message / Send to active run (Enter)';
  }

  // Reset assistant active run UI tracking
  currentAssistantRow = null;
  currentBubbleBody = null;
  currentAssistantBubble = null;
  currentThinkingBox = null;
  currentThinkingContent = null;
  currentThinkingStartTime = null;
  if (currentThinkingTimer) clearInterval(currentThinkingTimer);
  currentThinkingTimer = null;
  currentToolCard = null;

  // Determine active conversation type and media options (merging any per-chat image picker override)
  const convType = window.ConvTypeManager ? window.ConvTypeManager.getCurrentConversationType() : 'auto';
  const imgOverride = typeof window.getChatImageOverride === 'function' ? window.getChatImageOverride() : null;
  const effectiveImageGen =
    imgOverride && !imgOverride.video
      ? { ...(currentSettings.imageGen || {}), ...imgOverride }
      : currentSettings.imageGen;
  const effectiveVideoGen =
    imgOverride && imgOverride.video
      ? { ...(currentSettings.videoGen || {}), ...imgOverride }
      : currentSettings.videoGen;
  const mediaOptions = {
    imageGen: effectiveImageGen,
    videoGen: effectiveVideoGen,
    audioGen: currentSettings.audioGen,
    adaptiveMediaRouting: currentSettings.adaptiveMediaRouting,
  };

  // Send over WebSocket
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(
      JSON.stringify({
        type: 'start_run',
        payload: {
          sessionId: currentSessionId,
          prompt: text,
          conversationType: convType,
          mediaOptions,
          history: chatHistory,
          permissionMode: currentSettings.permissionMode,
          agentMode: currentSettings.agentMode,
          activeModel: currentSettings.activeModel,
          activeProvider: currentSettings.activeProvider,
          workspaceRoot: currentSettings.currentWorkspace,
        },
      }),
    );
  }
}

/**
 * /btw — quick side question.
 * Fires a one-shot LLM call via POST /api/chat/quick (isolated from the active
 * conversation and any running agent) and renders the answer inline as a
 * standalone assistant card. The exchange is *not* appended to the tab's
 * chatHistory, so it never pollutes the main conversation.
 */
const btwSideThreads = new Map(); // sessionId -> [{ role, content }]

async function runQuickSideQuestion(question, renderQuestion = false) {
  const container = document.getElementById('chatMessages');
  if (!container) return;

  if (renderQuestion) {
    const qrow = document.createElement('div');
    qrow.className = 'chatgpt-message user';
    const now = new Date();
    const qts = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    qrow.innerHTML = `
      <div class="chatgpt-bubble">
        <div class="chatgpt-bubble-content">${escapeHtml(question || '/btw')}</div>
        <div class="chatgpt-bubble-meta">${qts}</div>
      </div>
    `;
    container.appendChild(qrow);
  }

  const card = document.createElement('div');
  card.className = 'chatgpt-message assistant';
  card.innerHTML = `
    <div class="chatgpt-bubble">
      <div class="chatgpt-tag-badge" style="display:flex; justify-content:space-between; align-items:center;">
        <span>💡 /btw · Quick side thread</span>
        <button type="button" class="btn-text-micro" data-action="clear-btw-thread">Clear side thread</button>
      </div>
      <div class="chatgpt-bubble-content">Thinking…</div>
    </div>
  `;
  container.appendChild(card);
  const clearBtn = card.querySelector('[data-action="clear-btw-thread"]');
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      btwSideThreads.delete(currentSessionId);
      showToast('Side thread cleared', 'info');
    });
  }
  scrollChatToBottom(true);

  if (!question) {
    card.querySelector('.chatgpt-bubble-content').innerHTML =
      `<p style="color: #94a3b8;">Usage: <code>/btw &lt;your quick question&gt;</code> — keeps a side thread with live task context without disturbing the main conversation.</p>`;
    return;
  }

  const sideHistory = btwSideThreads.get(currentSessionId) || [];
  const contextSummary = (Array.isArray(chatHistory) ? chatHistory.slice(-4) : [])
    .map(m => `${m.role}: ${String(m.content || '').slice(0, 220)}`)
    .join('\n');

  try {
    const res = await fetch('/api/chat/quick', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: question, sideHistory, contextSummary }),
    });
    const data = await res.json();
    const bodyEl = card.querySelector('.chatgpt-bubble-content');
    if (data.ok) {
      sideHistory.push({ role: 'user', content: question }, { role: 'assistant', content: data.text || '' });
      btwSideThreads.set(currentSessionId, sideHistory.slice(-12));
      bodyEl.innerHTML = `
        <div style="margin-bottom: 6px; font-size: 11px; color: #94a3b8;">
          ⚡ answered via ${escapeHtml(data.provider || 'fallback')} · turn ${Math.ceil(sideHistory.length / 2)}
        </div>
        ${renderMarkdown(data.text || '')}
      `;
    } else {
      bodyEl.innerHTML = `<p style="color: #ef4444;">Quick question failed: ${escapeHtml(data.error || 'unknown error')}</p>`;
    }
  } catch (err) {
    card.querySelector('.chatgpt-bubble-content').innerHTML =
      `<p style="color: #ef4444;">Error: ${escapeHtml(err.message)}</p>`;
  }
  scrollChatToBottom(false);
}
window.runQuickSideQuestion = runQuickSideQuestion;

function handleStopAgent(targetSessionId = null) {
  const sessionId =
    typeof targetSessionId === 'string' && targetSessionId.trim() ? targetSessionId.trim() : currentSessionId;
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'cancel_run', payload: { sessionId } }));
  }
  runningSessionIds.delete(sessionId);
  if (sessionId === currentSessionId) {
    messageQueue = [];
    persistQueue();
    renderMessageQueueTray();
    setAgentDone(sessionId);
  }
}
window.handleStopAgent = handleStopAgent;

function setAgentDone(targetSessionId = null) {
  const sessionId =
    typeof targetSessionId === 'string' && targetSessionId.trim() ? targetSessionId.trim() : currentSessionId;
  runningSessionIds.delete(sessionId);
  if (window.convTabs && typeof window.convTabs.renderTabBar === 'function') {
    window.convTabs.renderTabBar();
  }

  if (sessionId !== currentSessionId) {
    return;
  }

  flushAssistantStreamRender();

  isAgentRunning = false;
  const sendBtn = document.getElementById('sendBtn');
  if (sendBtn) {
    sendBtn.classList.remove('hidden');
    const convType = window.ConvTypeManager ? window.ConvTypeManager.getCurrentConversationType() : 'auto';
    const cfg = window.ConvTypeManager?.CONV_TYPES?.[convType];
    sendBtn.title = cfg ? cfg.btnText : 'Send message (Enter)';
  }
  const stopBtn = document.getElementById('stopAgentBtn');
  if (stopBtn) stopBtn.classList.add('hidden');

  // Mark any active/running tool action cards in the UI as Stopped
  document.querySelectorAll('.chatgpt-tool-status.running').forEach(statusEl => {
    statusEl.className = 'chatgpt-tool-status stopped';
    statusEl.textContent = 'Stopped';
    const card = statusEl.closest('.chatgpt-tool-card');
    if (card) {
      const body = card.querySelector('.chatgpt-tool-body');
      if (body && !body.querySelector('.chatgpt-tool-stopped-notice')) {
        const notice = document.createElement('div');
        notice.className = 'chatgpt-tool-stopped-notice';
        notice.style.marginTop = '6px';
        notice.style.borderTop = '1px dashed var(--border-color)';
        notice.style.paddingTop = '6px';
        notice.style.color = 'var(--text-muted)';
        notice.style.fontStyle = 'italic';
        notice.textContent = 'Action stopped by user.';
        body.appendChild(notice);
      }
    }
  });

  // Hide any pending approval/question alerts
  const alertBox = document.getElementById('actionAlertBox');
  if (alertBox) alertBox.classList.add('hidden');
  if (typeof clearQuestionCountdown === 'function') clearQuestionCountdown();

  if (currentThinkingTimer) {
    clearInterval(currentThinkingTimer);
    currentThinkingTimer = null;
  }
  if (currentThinkingBox) {
    const elapsed = ((Date.now() - (currentThinkingStartTime || Date.now())) / 1000).toFixed(1);
    const timerEl = currentThinkingBox.querySelector('.chatgpt-thinking-timer');
    if (timerEl) {
      timerEl.textContent = `Thought for ${elapsed}s`;
      timerEl.classList.add('done');
    }
    if (!currentThinkingBox.classList.contains('collapsed')) {
      toggleThinkingBox(currentThinkingBox);
    }
  }

  // Add latest-response badge & disclaimer to current assistant message (only for active session)
  if (sessionId === currentSessionId && currentAssistantRow) {
    // Remove previous latest markers
    document.querySelectorAll('.chatgpt-latest-badge').forEach(el => el.remove());
    document.querySelectorAll('.chatgpt-disclaimer').forEach(el => el.remove());

    if (currentAssistantBubble && currentAssistantBubble.parentElement) {
      const metaTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const badge = document.createElement('div');
      badge.className = 'chatgpt-latest-badge';
      badge.textContent = 'Latest response';
      currentAssistantBubble.parentElement.insertBefore(badge, currentAssistantBubble);

      const disclaimer = document.createElement('div');
      disclaimer.className = 'chatgpt-disclaimer';
      disclaimer.textContent = 'Windows Harness can make mistakes. Verify important code and commands.';
      currentAssistantBubble.parentElement.insertBefore(disclaimer, currentAssistantBubble.nextSibling);

      // Add timestamp meta to bubble
      const meta = document.createElement('div');
      meta.className = 'chatgpt-bubble-meta';
      meta.textContent = metaTime;
      currentAssistantBubble.parentElement.appendChild(meta);
    }
  }
  if (currentAssistantBubble && (!currentAssistantBubble.dataset.raw || !currentAssistantBubble.dataset.raw.trim())) {
    currentAssistantBubble.remove();
  }
  if (currentBubbleBody && currentBubbleBody.children.length === 0 && currentAssistantRow) {
    currentAssistantRow.remove();
  }

  // Persist any in-flight streamed assistant text into chatHistory BEFORE saving.
  // During streaming the assistant text only lives in the DOM bubble; it is
  // otherwise only committed via a `run_finished` payload. On stop/cancel the
  // server sends no messages, so without this the final turn would be lost
  // after a refresh.
  cancelAutosave();
  commitStreamedAssistantText();

  currentAssistantRow = null;
  currentBubbleBody = null;
  currentAssistantBubble = null;
  currentThinkingBox = null;
  currentThinkingContent = null;
  currentToolCard = null;
  saveHistory();
  updateContextStats();
  if (typeof window.refreshGalleryBadge === 'function') {
    Promise.resolve(window.refreshGalleryBadge()).catch(() => {});
  }
  window.__harnessCockpit?.onLifecycle?.('done', { sessionId });
  window.__harnessCockpit?.refresh?.();

  // If there are queued messages waiting, automatically trigger the next run!
  if (messageQueue.length > 0) {
    const nextMsg = messageQueue.shift();
    renderMessageQueueTray();
    setTimeout(() => {
      executeQueuedMessage(nextMsg.text);
    }, 120);
  }
}

// Chat UI Rendering & Helpers
function appendUserMessage(text) {
  const container = document.getElementById('chatMessages');
  const row = document.createElement('div');
  row.className = 'chatgpt-message user';
  const now = new Date();
  const ts = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  row.innerHTML = `<div class="chatgpt-bubble"><button class="chatgpt-bubble-copy" data-action="copy-bubble-text" title="Copy message">Copy</button><div class="chatgpt-bubble-content">${escapeHtml(text)}</div><div class="chatgpt-bubble-meta">${ts}</div></div>`;
  container.appendChild(row);
  chatHistory.push({ role: 'user', content: text });
  scrollChatToBottom(true);
}

function ensureAssistantBody() {
  if (!currentBubbleBody) {
    const container = document.getElementById('chatMessages');
    currentAssistantRow = document.createElement('div');
    currentAssistantRow.className = 'chatgpt-message assistant';
    currentBubbleBody = document.createElement('div');
    currentBubbleBody.className = 'chatgpt-bubble';
    currentAssistantRow.appendChild(currentBubbleBody);
    container.appendChild(currentAssistantRow);
    scrollChatToBottom(false);
  }
  return currentBubbleBody;
}

function toggleThinkingBox(box) {
  if (!box || !(box instanceof Element)) return;
  box.classList.toggle('collapsed');
  const isCollapsed = box.classList.contains('collapsed');
  const toggleText = box.querySelector('.toggle-text');
  if (toggleText) {
    toggleText.textContent = isCollapsed ? 'Show' : 'Hide';
  }
  const header = box.querySelector('.chatgpt-thinking-header');
  if (header) {
    header.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
  }
}

// Delegated click and keyboard handlers for all thinking boxes (streaming, history, markdown)
document.addEventListener('click', e => {
  const header = e.target.closest && e.target.closest('.chatgpt-thinking-header');
  if (!header) return;
  const box = header.closest('.chatgpt-thinking');
  if (box) {
    toggleThinkingBox(box);
  }
});

document.addEventListener('keydown', e => {
  if (e.key === 'Enter' || e.key === ' ') {
    const header = e.target.closest && e.target.closest('.chatgpt-thinking-header');
    if (header && (document.activeElement === header || header.contains(document.activeElement))) {
      e.preventDefault();
      const box = header.closest('.chatgpt-thinking');
      if (box) {
        toggleThinkingBox(box);
      }
    }
  }
});

function appendThinkingText(delta) {
  const parent = ensureAssistantBody();

  if (!currentThinkingBox) {
    currentThinkingStartTime = Date.now();
    currentThinkingBox = document.createElement('div');
    currentThinkingBox.className = 'chatgpt-thinking';
    currentThinkingBox.innerHTML = `
      <div class="chatgpt-thinking-header" role="button" tabindex="0" aria-expanded="true" title="Click to collapse / expand thought process">
        <div class="chatgpt-thinking-title">
          <span class="chatgpt-thinking-brain">⟡</span>
          <span class="chatgpt-thinking-label">Thinking</span>
          <span class="chatgpt-thinking-timer">~0.1s</span>
        </div>
        <div class="chatgpt-thinking-toggle">
          <span class="toggle-text">Hide</span>
          <svg class="chevron-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="6 9 12 15 18 9"/>
          </svg>
        </div>
      </div>
      <div class="chatgpt-thinking-content"></div>
    `;
    parent.appendChild(currentThinkingBox);
    currentThinkingContent = currentThinkingBox.querySelector('.chatgpt-thinking-content');

    if (currentThinkingTimer) clearInterval(currentThinkingTimer);
    currentThinkingTimer = setInterval(() => {
      if (currentThinkingBox && currentThinkingStartTime) {
        const sec = ((Date.now() - currentThinkingStartTime) / 1000).toFixed(1);
        const timerEl = currentThinkingBox.querySelector('.chatgpt-thinking-timer');
        if (timerEl && !timerEl.classList.contains('done')) {
          timerEl.textContent = `~${sec}s`;
        }
      }
    }, 200);
  }

  currentThinkingContent.textContent += delta;
  scrollChatToBottom(false);
}

let _streamRenderRafId = null;

// Commit any streamed-but-not-yet-persisted assistant text into chatHistory.
// Called right before a run is finalized (stop/cancel/error) so the final turn
// is not lost from history — the server only sends the authoritative messages
// array on clean `run_finished`; cancellations carry no messages.
function commitStreamedAssistantText() {
  if (!currentAssistantBubble) return;
  const raw = currentAssistantBubble.dataset.raw;
  if (typeof raw !== 'string' || !raw.trim()) return;
  const list = Array.isArray(chatHistory) ? chatHistory : [];
  const last = list[list.length - 1];
  // Avoid duplicating a turn the server already committed via run_finished.
  if (last && last.role === 'assistant' && last.content === raw) return;
  list.push({ role: 'assistant', content: raw });
  chatHistory = list;
}

// ── In-flight autosave ────────────────────────────────────────────────
// While an agent turn is streaming, the partial assistant text lives only in
// the DOM bubble. If the page is refreshed or the run is interrupted, that tail
// would be lost because nothing commits it to history or persists it. We keep a
// debounced autosave that (1) mirrors the live stream into chatHistory and (2)
// persists it to both the session archive and chat-history.json, so a refresh
// mid-run preserves everything up to the last tick.
let _autosaveTimer = null;
let _autosaveDirty = false;

function syncLiveAssistantToHistory() {
  if (!currentAssistantBubble) return;
  const raw = currentAssistantBubble.dataset.raw;
  if (typeof raw !== 'string' || !raw.trim()) return;
  const list = Array.isArray(chatHistory) ? chatHistory : [];
  const last = list[list.length - 1];
  if (last && last.role === 'assistant') {
    // Update in place so we never accumulate duplicate turns while streaming.
    last.content = raw;
  } else {
    list.push({ role: 'assistant', content: raw });
  }
  chatHistory = list;
}

function scheduleAutosave() {
  _autosaveDirty = true;
  if (_autosaveTimer) return;
  _autosaveTimer = setTimeout(() => {
    _autosaveTimer = null;
    if (!_autosaveDirty) return;
    _autosaveDirty = false;
    // Only autosave while the run is actually in flight.
    if (!runningSessionIds.has(currentSessionId)) return;
    syncLiveAssistantToHistory();
    saveHistory().catch(() => {});
  }, 1200);
}

function cancelAutosave() {
  if (_autosaveTimer) {
    clearTimeout(_autosaveTimer);
    _autosaveTimer = null;
  }
  _autosaveDirty = false;
}

// Flush the in-flight conversation when the page is being hidden/refreshed so
// the latest partial text survives even on a hard reload. sendBeacon is used
// because it is not cancelled by navigation.
function flushSessionOnLeave() {
  try {
    syncLiveAssistantToHistory();
    if (!currentSessionId || !chatHistory || !chatHistory.length) return;
    const firstUserMsg = chatHistory.find(m => m.role === 'user');
    let title = firstUserMsg ? firstUserMsg.content.slice(0, 48) : 'Conversation';
    if (firstUserMsg && firstUserMsg.content.length > 48) title += '...';
    const body = JSON.stringify({
      id: currentSessionId,
      title,
      workspace: currentSettings?.currentWorkspace,
      messages: chatHistory,
    });
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      navigator.sendBeacon('/api/sessions', new Blob([body], { type: 'application/json' }));
    } else {
      fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      }).catch(() => {});
    }
  } catch (e) {}
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushSessionOnLeave);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushSessionOnLeave();
  });
}

function flushAssistantStreamRender() {
  if (_streamRenderRafId !== null) {
    cancelAnimationFrame(_streamRenderRafId);
    _streamRenderRafId = null;
  }
  if (currentAssistantBubble && currentAssistantBubble.dataset.raw !== undefined) {
    currentAssistantBubble.innerHTML = renderMarkdown(currentAssistantBubble.dataset.raw);
    scrollChatToBottom(false);
  }
}

function scheduleAssistantStreamRender() {
  if (_streamRenderRafId !== null) return;
  _streamRenderRafId = requestAnimationFrame(() => {
    _streamRenderRafId = null;
    if (currentAssistantBubble && currentAssistantBubble.dataset.raw !== undefined) {
      currentAssistantBubble.innerHTML = renderMarkdown(currentAssistantBubble.dataset.raw);
      scrollChatToBottom(false);
    }
  });
}

function appendAssistantText(delta) {
  // If thinking was active and not yet finalized, mark it done and auto-collapse so normal text is prominent
  if (currentThinkingBox && currentThinkingTimer) {
    clearInterval(currentThinkingTimer);
    currentThinkingTimer = null;
    const elapsed = ((Date.now() - (currentThinkingStartTime || Date.now())) / 1000).toFixed(1);
    const timerEl = currentThinkingBox.querySelector('.chatgpt-thinking-timer');
    if (timerEl) {
      timerEl.textContent = `Thought for ${elapsed}s`;
      timerEl.classList.add('done');
    }
    // Auto-collapse thinking box smoothly
    if (!currentThinkingBox.classList.contains('collapsed')) {
      toggleThinkingBox(currentThinkingBox);
    }
    currentThinkingBox = null;
    currentThinkingContent = null;
  }

  const parent = ensureAssistantBody();
  if (!currentAssistantBubble) {
    currentAssistantBubble = document.createElement('div');
    currentAssistantBubble.className = 'chatgpt-bubble-content';
    parent.appendChild(currentAssistantBubble);
    // Add copy button to assistant bubble
    const copyBtn = document.createElement('button');
    copyBtn.className = 'chatgpt-bubble-copy';
    copyBtn.onclick = () => copyBubbleText(copyBtn);
    copyBtn.title = 'Copy message';
    copyBtn.textContent = 'Copy';
    parent.insertBefore(copyBtn, currentAssistantBubble);
  }

  currentAssistantBubble.dataset.raw = (currentAssistantBubble.dataset.raw || '') + delta;
  scheduleAutosave();
  scheduleAssistantStreamRender();
}

function formatToolCallParams(name, args) {
  if (!args || typeof args !== 'object') {
    return `<span class="highlight-param">${escapeHtml(String(args || ''))}</span>`;
  }

  switch (name) {
    case 'browser_navigate':
      return `🌐 Navigate to <span class="highlight-param">${escapeHtml(args.url || '')}</span>`;
    case 'browser_click': {
      const btnTag = args.button && args.button !== 'left' ? `${args.button}-click` : args.click_count === 2 ? 'Double-click' : 'Click';
      return `🖱️ ${btnTag} on element <em>[${escapeHtml(args.id !== undefined ? args.id : '')}]</em>${args.selector ? ` <em>(${escapeHtml(args.selector)})</em>` : ''}`;
    }
    case 'browser_click_coords': {
      const btnTag = args.button && args.button !== 'left' ? `${args.button}-click` : args.click_count === 2 ? 'Double-click' : 'Click';
      return `🖱️ ${btnTag} at (<em>${escapeHtml(args.x)}, ${escapeHtml(args.y)}</em>)`;
    }
    case 'browser_hover':
      return `🖱️ Hover over ${args.id !== undefined ? `<em>[${escapeHtml(args.id)}]</em>` : args.selector ? `<em>${escapeHtml(args.selector)}</em>` : `(<em>${escapeHtml(args.x)}, ${escapeHtml(args.y)}</em>)`}`;
    case 'browser_mouse_move':
      return `🖱️ Move cursor to ${args.id !== undefined ? `<em>[${escapeHtml(args.id)}]</em>` : args.selector ? `<em>${escapeHtml(args.selector)}</em>` : `(<em>${escapeHtml(args.x)}, ${escapeHtml(args.y)}</em>)`}`;
    case 'browser_mouse_drag':
      return `🖱️ Drag from ${args.from_id !== undefined ? `[${escapeHtml(args.from_id)}]` : `(${escapeHtml(args.from_x)}, ${escapeHtml(args.from_y)})`} to ${args.to_id !== undefined ? `[${escapeHtml(args.to_id)}]` : `(${escapeHtml(args.to_x)}, ${escapeHtml(args.to_y)})`}`;
    case 'browser_mouse_wheel':
      return `🖱️ Mouse wheel (dx: ${escapeHtml(args.delta_x ?? 0)}, dy: ${escapeHtml(args.delta_y ?? 300)})`;
    case 'browser_mouse_button':
      return `🖱️ Mouse ${escapeHtml(args.action || 'down')} (${escapeHtml(args.button || 'left')})`;
    case 'browser_type':
      return `⌨️ Type "<span class="highlight-param">${escapeHtml(args.text || '')}</span>" into <em>[${escapeHtml(args.id !== undefined ? args.id : '')}]</em>${args.selector ? ` <em>(${escapeHtml(args.selector)})</em>` : ''}${args.press_enter ? ' (Enter)' : ''}`;
    case 'browser_get_text':
      return `📄 Extract text${args.selector ? ` from <em>${escapeHtml(args.selector)}</em>` : ' from page'}`;
    case 'browser_screenshot':
      return `📸 Capture browser screenshot`;
    case 'browser_scroll':
      return `📜 Scroll browser (${escapeHtml(args.direction || 'down')} ${escapeHtml(args.amount || 500)}px)`;
    case 'powershell_execute':
    case 'shell':
      return `⚡ Run PowerShell: <span class="highlight-param">${escapeHtml(args.command || '')}</span>`;
    case 'file_read':
    case 'read_file':
      return `📖 Read file <span class="highlight-param">${escapeHtml(args.path || '')}</span>`;
    case 'file_write':
    case 'write_file':
      return `📝 Write file <span class="highlight-param">${escapeHtml(args.path || '')}</span>`;
    case 'file_edit':
    case 'edit_file':
      return `✏️ Edit file <span class="highlight-param">${escapeHtml(args.path || '')}</span>`;
    case 'list_directory':
    case 'list_dir':
      return `📂 List directory <span class="highlight-param">${escapeHtml(args.path || '.')}</span>`;
    case 'grep_search':
    case 'grep':
      return `🔍 Search workspace for "<span class="highlight-param">${escapeHtml(args.query || args.pattern || '')}</span>"`;
    case 'find_files':
    case 'search_files':
      return `🔎 Find files matching "<span class="highlight-param">${escapeHtml(args.pattern || args.query || '')}</span>"`;
    case 'web_search':
      return `🌐 Search web for "<span class="highlight-param">${escapeHtml(args.query || '')}</span>"`;
    case 'fetch_web_page':
      return `🌐 Fetch URL <span class="highlight-param">${escapeHtml(args.url || '')}</span>`;
    default: {
      const keys = Object.keys(args);
      if (keys.length === 0) return `<em>(no arguments)</em>`;
      return keys
        .map(k => {
          const val = typeof args[k] === 'object' ? JSON.stringify(args[k]) : String(args[k]);
          return `<span class="tool-param-pill"><strong>${escapeHtml(k)}:</strong> <span class="highlight-param">${escapeHtml(val)}</span></span>`;
        })
        .join(' ');
    }
  }
}

function formatToolOutputContent(name, result) {
  if (result === undefined || result === null) {
    return `<div class="tool-output-text"><em>(No output returned)</em></div>`;
  }

  // If result is a JSON string, parse it so structured tools (like browser_screenshot) can be rendered properly
  if (typeof result === 'string') {
    const trimmed = result.trim();
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        result = JSON.parse(trimmed);
      } catch (_) {}
    }
  }

  // Handle explicit errors
  if (result && result.error) {
    return `<div class="tool-output-error">❌ ${escapeHtml(result.error)}</div>`;
  }

  // Detect media output (images or videos) from tools
  let mediaCandidatePath = null;
  let mediaCandidateTitle = null;
  let isVideoMedia = false;

  if (name === 'browser_screenshot') {
    mediaCandidatePath =
      (result && (result.relativePath || result.path || result.previewUrl)) ||
      (typeof result === 'string' ? result : '');
    mediaCandidateTitle = 'Browser Screenshot';
  } else if (name === 'generate_video') {
    isVideoMedia = true;
    if (result && typeof result === 'object') {
      mediaCandidatePath = result.file || result.path || result.url || result.relativePath;
      mediaCandidateTitle = result.prompt || result.name || result.title || 'Generated Video';
    } else if (typeof result === 'string') {
      mediaCandidatePath = result.trim();
    }
  } else if (result && typeof result === 'object') {
    const candidateKeys = ['file', 'image', 'video', 'relativePath', 'path', 'screenshot', 'abs', 'url'];
    for (const k of candidateKeys) {
      const v = result[k];
      if (typeof v === 'string') {
        if (typeof isVideoCandidate === 'function' && isVideoCandidate(v)) {
          mediaCandidatePath = v;
          isVideoMedia = true;
          mediaCandidateTitle = result.name || result.title || result.prompt || '';
          break;
        } else if (typeof isImageCandidate === 'function' && isImageCandidate(v)) {
          mediaCandidatePath = v;
          isVideoMedia = false;
          mediaCandidateTitle = result.name || result.title || result.prompt || '';
          break;
        }
      }
    }
  } else if (typeof result === 'string') {
    const trimmed = result.trim();
    if (typeof isVideoCandidate === 'function' && isVideoCandidate(trimmed)) {
      mediaCandidatePath = trimmed;
      isVideoMedia = true;
    } else if (typeof isImageCandidate === 'function' && isImageCandidate(trimmed)) {
      mediaCandidatePath = trimmed;
      isVideoMedia = false;
    }
  }

  if (mediaCandidatePath) {
    const resolvedUrl = resolveMediaUrl(mediaCandidatePath);
    let fileName = '';
    try {
      fileName = mediaCandidatePath.split('?')[0].split(/[/\\]/).pop() || (isVideoMedia ? 'video.mp4' : 'image.png');
    } catch (_) {
      fileName = isVideoMedia ? 'video.mp4' : 'image.png';
    }
    const displayTitle = mediaCandidateTitle || fileName;
    const mediaIcon = isVideoMedia ? '🎬' : '📸';
    const previewElement = isVideoMedia
      ? `<video src="${escapeHtml(resolvedUrl)}" controls class="chat-image-element" style="max-width:100%;border-radius:10px;background:#000;display:block;margin:0 auto;"></video>`
      : `<img src="${escapeHtml(resolvedUrl)}" alt="${escapeHtml(displayTitle)}" data-original-src="${escapeHtml(mediaCandidatePath)}" class="chat-image-element" data-action="open-image-lightbox" data-alt="${escapeHtml(fileName)}" />`;
    const actionBtn = isVideoMedia
      ? ''
      : `<button class="table-action-btn" data-action="open-image-lightbox" data-src="${escapeHtml(resolvedUrl)}" data-alt="${escapeHtml(fileName)}">
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/></svg>
          <span>Zoom</span>
        </button>`;

    return `
      <div class="chat-image-card">
        <div class="chat-image-header">
          <div class="chat-image-title">
            <span>${mediaIcon}</span>
            <span>${escapeHtml(displayTitle)}</span>
          </div>
          <div class="chat-image-actions">
            ${actionBtn}
            <a class="table-action-btn" href="${escapeHtml(resolvedUrl)}" download="${escapeHtml(fileName)}" target="_blank">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
              <span>Download</span>
            </a>
          </div>
        </div>
        <div class="chat-image-preview-wrapper">
          ${previewElement}
        </div>
      </div>
    `;
  }

  // Plain string output (when not an image)
  if (typeof result === 'string') {
    return `<div class="tool-output-text">${escapeHtml(result)}</div>`;
  }

  // Specific tool output formatting
  if (name === 'powershell_execute' || name === 'shell') {
    const text =
      result.stdout || result.output || result.stderr || (result.exitCode === 0 ? 'Success (Exit Code 0)' : '');
    return `<div class="tool-output-text">${escapeHtml(text || 'Command executed')}</div>`;
  }

  if (name === 'browser_get_text') {
    const text = result.markdown || result.text || result.content || '';
    return `<div class="tool-output-text" style="max-height: 280px; overflow-y: auto;">${escapeHtml(text)}</div>`;
  }

  if (name === 'browser_navigate') {
    return `
      <div class="tool-result-box">
        <div class="tool-result-row"><span class="result-key">Page:</span><span class="result-val">${escapeHtml(result.title || '')}</span></div>
        <div class="tool-result-row"><span class="result-key">URL:</span><span class="result-val">${escapeHtml(result.url || '')}</span></div>
      </div>
    `;
  }

  if (
    name === 'browser_click' ||
    name === 'browser_click_coords' ||
    name === 'browser_hover' ||
    name === 'browser_mouse_move' ||
    name === 'browser_mouse_drag' ||
    name === 'browser_mouse_wheel' ||
    name === 'browser_mouse_button' ||
    name === 'browser_type' ||
    name === 'browser_scroll'
  ) {
    return `<div class="tool-output-text">✅ ${escapeHtml(result.message || 'Action executed successfully')}</div>`;
  }

  if (name === 'file_read' || name === 'read_file') {
    const content = result.content || '';
    const preview = content.length > 800 ? content.substring(0, 800) + '...\n(truncated)' : content;
    return `<div class="tool-output-text" style="max-height: 250px; overflow-y: auto;">${escapeHtml(preview)}</div>`;
  }

  if (
    name === 'grep_search' ||
    name === 'grep' ||
    name === 'find_files' ||
    name === 'search_files' ||
    name === 'list_directory' ||
    name === 'list_dir'
  ) {
    if (result.matches && Array.isArray(result.matches)) {
      const summary =
        `Found ${result.matches.length} matches:\n` +
        result.matches
          .slice(0, 15)
          .map(m => (typeof m === 'string' ? m : m.file || m.path || JSON.stringify(m)))
          .join('\n') +
        (result.matches.length > 15 ? `\n...and ${result.matches.length - 15} more` : '');
      return `<div class="tool-output-text">${escapeHtml(summary)}</div>`;
    }
  }

  // If object has simple message or success
  if (result.message && typeof result.message === 'string') {
    return `<div class="tool-output-text">${escapeHtml(result.message)}</div>`;
  }

  // Otherwise, present readable rows or details with NO raw braces on top level
  let rowsHtml = '';
  const keys = Object.keys(result);
  if (keys.length <= 5 && keys.every(k => typeof result[k] !== 'object')) {
    rowsHtml =
      `<div class="tool-result-box">` +
      keys
        .map(
          k =>
            `<div class="tool-result-row"><span class="result-key">${escapeHtml(k)}:</span><span class="result-val">${escapeHtml(String(result[k]))}</span></div>`,
        )
        .join('') +
      `</div>`;
  } else {
    rowsHtml = `<div class="tool-output-text">Execution completed successfully.</div>`;
  }

  const rawJson = escapeHtml(JSON.stringify(result, null, 2));
  return `${rowsHtml}<details class="tool-raw-details"><summary>View details</summary><pre><code>${rawJson}</code></pre></details>`;
}

function handleToolStart(call) {
  if (typeof audioEngine !== 'undefined' && audioEngine) audioEngine.playTool();
  flushAssistantStreamRender();
  window.__harnessCockpit?.onLifecycle?.('running', { sessionId: currentSessionId });
  window.__harnessCockpit?.refresh?.();
  const parent = ensureAssistantBody();
  // Any text generated after this tool execution will be placed below it
  currentAssistantBubble = null;

  const card = document.createElement('div');
  card.className = 'chatgpt-tool-card';
  card.id = `tool-${call.id}`;
  card.dataset.toolName = call.name || '';
  const paramDisplay = formatToolCallParams(call.name, call.arguments);
  card.innerHTML = `
    <div class="chatgpt-tool-header">
      <span><strong class="chatgpt-tool-name">⚡ ${escapeHtml(call.name)}</strong></span>
      <span class="chatgpt-tool-status running">Running...</span>
    </div>
    <div class="chatgpt-tool-body">
      <div class="chatgpt-tool-action-pill">${paramDisplay}</div>
    </div>
  `;
  parent.appendChild(card);
  scrollChatToBottom(false);

  // Auto-activate side-by-side split screen when browser actions run so user watches in real-time
  if (call.name && call.name.startsWith('browser_')) {
    toggleSplitMode(true);
  }
}

function handleToolFinish(callId, result) {
  const card = document.getElementById(`tool-${callId}`);
  if (card) {
    const status = card.querySelector('.chatgpt-tool-status');
    const isErr = result && result.error;
    status.className = isErr ? 'chatgpt-tool-status error' : 'chatgpt-tool-status success';
    status.textContent = isErr ? 'Failed' : 'Completed';

    const toolName =
      card.dataset.toolName ||
      (card.querySelector('.chatgpt-tool-name')
        ? card
            .querySelector('.chatgpt-tool-name')
            .textContent.replace(/^⚡\s*/, '')
            .trim()
        : '');

    const body = card.querySelector('.chatgpt-tool-body');
    const formattedOutput = formatToolOutputContent(toolName, result);
    body.innerHTML += `<div style="margin-top:6px; border-top: 1px dashed var(--border-color); padding-top:6px;">${formattedOutput}</div>`;

    // If a browser action was executed, refresh the Dedicated Browser preview tab
    if (toolName.startsWith('browser_')) {
      refreshBrowserState();
    }
  }
}

// Server Event Router
function handleServerEvent(type, payload) {
  const eventSessionId = payload?.sessionId;

  const agentEventTypes = new Set([
    'agent_text',
    'agent_thinking',
    'agent_tool_start',
    'agent_tool_finish',
    'agent_approval_needed',
    'agent_question_needed',
    'agent_question_auto_continued',
    'agent_run_finished',
    'agent_error',
    'cancelled',
  ]);

  if (agentEventTypes.has(type) && !eventSessionId) {
    console.warn('[agent] Dropped unscoped agent event without sessionId:', type);
    return;
  }

  // Background session handling (different chat running in parallel)
  if (eventSessionId && eventSessionId !== currentSessionId) {
    if (type === 'agent_text') {
      const cached = allCachedSessions.find(s => s.id === eventSessionId);
      if (cached) {
        cached.messages = cached.messages || [];
        const lastMsg = cached.messages[cached.messages.length - 1];
        if (lastMsg && lastMsg.role === 'assistant') {
          lastMsg.content = (lastMsg.content || '') + (payload.delta || '');
        } else {
          cached.messages.push({ role: 'assistant', content: payload.delta || '' });
        }
      }
      if (window.convTabs) window.convTabs.updateBackgroundText(eventSessionId, payload.delta);
    } else if (type === 'agent_run_finished') {
      runningSessionIds.delete(eventSessionId);
      const cached = allCachedSessions.find(s => s.id === eventSessionId);
      const tabInfo = window.convTabs?.openTabs?.get?.(eventSessionId);
      const messages = Array.isArray(payload.messages) && payload.messages.length
        ? payload.messages
        : (tabInfo?.messages || cached?.messages || []);
      // Build the session object regardless of whether it already exists in the
      // (possibly stale) client cache. A freshly-minted conversation that was
      // never archived before would otherwise be dropped from history entirely.
      const cachedTitle = (cached && cached.title) || tabInfo?.title || '';
      const firstUser = messages.find(m => m && m.role === 'user');
      const title =
        cachedTitle && cachedTitle !== 'New Conversation' && cachedTitle !== 'Conversation'
          ? cachedTitle
          : (firstUser && firstUser.content ? (firstUser.content).slice(0, 48) : 'Conversation');
      fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: eventSessionId,
          title,
          workspace: cached?.workspace || currentSettings.currentWorkspace,
          messages,
        }),
      }).catch(() => {});
      // Keep the local cache in sync so the session appears in the history list
      // even before the next full refetch.
      const idx = allCachedSessions.findIndex(s => s.id === eventSessionId);
      const fresh = { id: eventSessionId, title, workspace: cached?.workspace || currentSettings.currentWorkspace, messages, updatedAt: new Date().toISOString() };
      if (idx >= 0) allCachedSessions[idx] = fresh;
      else allCachedSessions.unshift(fresh);
      if (window.convTabs) window.convTabs.setBackgroundMessages(eventSessionId, messages);
      showToast(`Background chat finished`, 'info');
      updateHistoryCountBadge();
    } else if (type === 'agent_error') {
      runningSessionIds.delete(eventSessionId);
      if (window.convTabs) window.convTabs.markBackgroundDone();
      showToast(`Background chat error: ${payload.message}`, 'error');
    } else if (type === 'cancelled') {
      runningSessionIds.delete(eventSessionId);
      if (window.convTabs) window.convTabs.markBackgroundDone();
    }
    return;
  }

  // Active session event handling
  switch (type) {
    case 'agent_text':
      appendAssistantText(payload.delta);
      break;
    case 'agent_thinking':
      appendThinkingText(payload.delta);
      break;
    case 'agent_tool_start':
      handleToolStart(payload.call);
      break;
    case 'agent_tool_finish':
      handleToolFinish(payload.callId, payload.result);
      break;
    case 'browser_frame':
      handleBrowserFrame(payload);
      break;
    case 'browser_state_changed':
      updateBrowserUI(payload);
      break;
    case 'browser_console_log':
      appendBrowserConsoleLog(payload);
      break;
    case 'browser_viewport_ack':
      if (payload && payload.width && payload.height) {
        currentViewportWidth = payload.width;
        currentViewportHeight = payload.height;
        const statusEl = document.getElementById('browserLiveStatus');
        if (statusEl) statusEl.textContent = `Interactive • ${payload.width}×${payload.height}`;
        const resSelect = document.getElementById('browserResSelect');
        if (resSelect) resSelect.value = `${payload.width}x${payload.height}`;
      }
      break;
    // Tab lifecycle events: keep the tab strip and live view in sync when the
    // active tab changes (whether via the UI or the agent).
    case 'browser_tab_switched':
    case 'browser_tab_opened':
    case 'browser_tab_closed':
      refreshTabs();
      refreshBrowserState();
      break;
    case 'agent_approval_needed':
      showApprovalBox(payload);
      break;
    case 'agent_question_needed':
      showQuestionBox(payload);
      break;
    case 'agent_question_auto_continued':
      handleQuestionAutoContinued(payload);
      break;
    case 'agent_run_finished':
      runningSessionIds.delete(currentSessionId);
      chatHistory = payload.messages || chatHistory;
      if (typeof audioEngine !== 'undefined' && audioEngine) audioEngine.playSuccess();
      setAgentDone(currentSessionId);
      break;
    case 'cancelled':
      runningSessionIds.delete(currentSessionId);
      setAgentDone(currentSessionId);
      break;
    case 'run_not_active':
      if (isAgentRunning) {
        runningSessionIds.delete(currentSessionId);
        setAgentDone(currentSessionId);
      }
      break;
    case 'agent_error':
      runningSessionIds.delete(currentSessionId);
      if (typeof audioEngine !== 'undefined' && audioEngine) audioEngine.playError();
      appendAssistantText(`\n\n**Error:** ${payload.message}`);
      setAgentDone(currentSessionId);
      break;
    case 'term_output':
      appendTerminalOutput(payload.data);
      break;
    case 'upstream_update_available':
      handleUpstreamAlert(payload);
      break;
    case 'message_injected':
    case 'message_injected_ack':
      if (payload && payload.success !== false) {
        showToast('Agent received additional instruction', 'info');
      }
      break;
    case 'context_compacted':
      handleContextCompacted(payload);
      break;
    case 'context_usage':
      if (typeof applyContextUsageUpdate === 'function') {
        applyContextUsageUpdate(payload);
      }
      break;
    case 'context_notice':
      if (payload?.message) showToast(payload.message, 'info', 7000);
      break;
    case 'goal_progress':
      if (payload?.goal) updateGoalProgressUI(payload.goal);
      break;
    case 'turn_stats':
      if (payload && currentAssistantBubble) {
        const prevMeta = currentAssistantBubble.querySelector('.turn-stats-chip');
        if (prevMeta) prevMeta.remove();
        const chip = document.createElement('div');
        chip.className = 'turn-stats-chip';
        chip.style.cssText = 'font-size:11px; color:var(--text-muted); margin-top:6px;';
        const sec = ((Number(payload.latencyMs) || 0) / 1000).toFixed(1);
        chip.textContent = `⏱ ${sec}s · ↑${payload.inputTokens || 0} ↓${payload.outputTokens || 0} tok`;
        currentAssistantBubble.appendChild(chip);
      }
      break;
  }
}

// ── Goal Mode UI (/goal) ───────────────────────────────────────────────────
let activeGoalState = null;

function updateGoalProgressUI(goal) {
  activeGoalState = goal;
  const bar = document.getElementById('goalProgressBar');
  const badge = document.getElementById('goalStatusBadge');
  const titleEl = document.getElementById('goalTitleText');
  const metaEl = document.getElementById('goalMetaText');
  const resumeBtn = document.getElementById('goalResumeBtn');
  if (!bar) return;

  bar.classList.remove('hidden');
  if (badge) badge.textContent = String(goal.status || 'active').toUpperCase();
  if (titleEl) titleEl.textContent = goal.text || '';
  const parts = Array.isArray(goal.parts) ? goal.parts : [];
  const doneParts = parts.filter(p => p.done).length;
  const partsLabel = parts.length ? ` · ${doneParts}/${parts.length} parts` : '';
  if (metaEl) metaEl.textContent = `Turn ${Math.min((goal.turns || 0) + 1, goal.turnLimit || 20)}/${goal.turnLimit || 20}${partsLabel}`;
  if (resumeBtn) {
    const canResume = goal.status === 'stopped' || goal.status === 'paused' || goal.status === 'limit';
    resumeBtn.classList.toggle('hidden', !canResume);
  }
}

function openGoalModal(inspectExisting = false) {
  const modal = document.getElementById('goalModal');
  if (!modal) return;
  const promptIn = document.getElementById('goalPromptInput');
  const limitIn = document.getElementById('goalTurnLimitInput');
  const checkIn = document.getElementById('goalCheckCmdInput');
  const improveCheck = document.getElementById('goalKeepImprovingCheck');
  const focusIn = document.getElementById('goalImproveFocusInput');
  const histView = document.getElementById('goalHistoryView');
  const partsEl = document.getElementById('goalPartsContainer');
  const checksEl = document.getElementById('goalChecksContainer');

  if (inspectExisting && activeGoalState) {
    if (promptIn) promptIn.value = activeGoalState.text || '';
    if (limitIn) limitIn.value = String(activeGoalState.turnLimit || 20);
    if (checkIn) checkIn.value = activeGoalState.checkCommand || '';
    if (improveCheck) improveCheck.checked = Boolean(activeGoalState.keepImproving);
    if (focusIn) focusIn.value = (activeGoalState.improveFocus || []).join(', ');
    if (histView) histView.classList.remove('hidden');
    if (partsEl) {
      partsEl.innerHTML = (activeGoalState.parts || [])
        .map(p => `<span class="memory-trigger-pill">${p.done ? '✓' : '○'} ${escapeHtml(p.name)}</span>`)
        .join('') || '<span style="color:var(--text-muted); font-size:12px;">No parts recorded yet.</span>';
    }
    if (checksEl) {
      checksEl.innerHTML = [...(activeGoalState.history || [])]
        .reverse()
        .map(
          h => `<div style="border-bottom:1px solid var(--border-color); padding:4px 0; font-size:12px;">
            <strong>Turn ${h.turn} [${escapeHtml(h.outcome)}]</strong>: ${escapeHtml(h.changed || h.reason || '')}
          </div>`,
        )
        .join('');
    }
  } else {
    if (histView) histView.classList.add('hidden');
  }

  modal.classList.remove('hidden');
  promptIn?.focus();
}

(function bindGoalModalEvents() {
  const close = () => document.getElementById('goalModal')?.classList.add('hidden');
  document.getElementById('goalModalClose')?.addEventListener('click', close);
  document.getElementById('goalCancelBtn')?.addEventListener('click', close);
  document.getElementById('goalInspectBtn')?.addEventListener('click', () => openGoalModal(true));
  document.getElementById('goalResumeBtn')?.addEventListener('click', () => {
    if (!activeGoalState || !ws || ws.readyState !== WebSocket.OPEN) return;
    appendUserMessage(`Resuming goal: ${activeGoalState.text}`);
    isAgentRunning = true;
    runningSessionIds.add(currentSessionId);
    scheduleAutosave();
    ws.send(
      JSON.stringify({
        type: 'start_run',
        payload: {
          sessionId: currentSessionId,
          prompt: `/goal ${activeGoalState.text}`,
          existingGoalState: { ...activeGoalState, status: 'active' },
          history: chatHistory,
          permissionMode: currentSettings.permissionMode,
          agentMode: currentSettings.agentMode,
          activeModel: currentSettings.activeModel,
          activeProvider: currentSettings.activeProvider,
          workspaceRoot: currentSettings.currentWorkspace,
        },
      }),
    );
  });
  document.getElementById('goalStartBtn')?.addEventListener('click', () => {
    const goalText = document.getElementById('goalPromptInput')?.value.trim();
    if (!goalText) {
      showToast('Enter a goal description first', 'warning');
      return;
    }
    const turnLimit = parseInt(document.getElementById('goalTurnLimitInput')?.value || '20', 10) || 20;
    const checkCommand = document.getElementById('goalCheckCmdInput')?.value.trim() || null;
    const keepImproving = document.getElementById('goalKeepImprovingCheck')?.checked === true;
    const improveFocus = (document.getElementById('goalImproveFocusInput')?.value || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    close();
    appendUserMessage(`/goal ${goalText}`);
    if (ws && ws.readyState === WebSocket.OPEN) {
      isAgentRunning = true;
      runningSessionIds.add(currentSessionId);
      scheduleAutosave();
      document.getElementById('stopAgentBtn')?.classList.remove('hidden');
      ws.send(
        JSON.stringify({
          type: 'start_run',
          payload: {
            sessionId: currentSessionId,
            prompt: `/goal ${goalText}`,
            goalConfig: { text: goalText, turnLimit, checkCommand, keepImproving, improveFocus },
            history: chatHistory,
            permissionMode: currentSettings.permissionMode,
            agentMode: currentSettings.agentMode,
            activeModel: currentSettings.activeModel,
            activeProvider: currentSettings.activeProvider,
            workspaceRoot: currentSettings.currentWorkspace,
          },
        }),
      );
    }
  });
})();

// Live auto-compaction feedback from the Tiered Sieve Memory engine.
function handleContextCompacted(payload) {
  const epochs = payload?.epochCount ?? 0;
  const facts = payload?.newFacts ?? 0;
  const util = payload?.utilization;
  const pct = util?.utilizationPct != null ? Math.round(util.utilizationPct) : null;

  let msg = `🧠 Tiered memory auto-compacted older context (${epochs} epoch${epochs === 1 ? '' : 's'}`;
  if (facts > 0) msg += `, ${facts} new fact${facts === 1 ? '' : 's'}`;
  msg += ` archived silently)`;
  if (pct !== null) msg += ` · Resident now ~${pct}% of hard limit`;
  showToast(msg, 'info', 6000);

  // Flash the badge and refresh stats.
  const badge = document.getElementById('tieredMemoryBadge');
  if (badge) {
    badge.classList.add('compacted');
    setTimeout(() => badge.classList.remove('compacted'), 1800);
  }
  if (typeof updateContextStats === 'function') updateContextStats();
}

// Approvals & Questions Alert Box
function showApprovalBox(req) {
  const box = document.getElementById('actionAlertBox');
  box.classList.remove('hidden');
  box.innerHTML = `
    <div class="alert-title">⚠️ Approval Requested for Tool: ${req.toolName}</div>
    <div class="alert-content">Arguments: ${escapeHtml(JSON.stringify(req.arguments))}</div>
    <div class="alert-actions">
      <button class="btn-primary-sm" id="btnApproveAction">Approve & Execute</button>
      <button class="btn-secondary-sm" id="btnDenyAction">Deny</button>
    </div>
  `;

  document.getElementById('btnApproveAction').onclick = () => {
    box.classList.add('hidden');
    if (ws)
      ws.send(
        JSON.stringify({
          type: 'resolve_approval',
          payload: { approved: true, sessionId: req.sessionId || currentSessionId },
        }),
      );
  };
  document.getElementById('btnDenyAction').onclick = () => {
    box.classList.add('hidden');
    if (ws)
      ws.send(
        JSON.stringify({
          type: 'resolve_approval',
          payload: { approved: false, sessionId: req.sessionId || currentSessionId },
        }),
      );
  };
}

let questionCountdownInterval = null;

function clearQuestionCountdown() {
  if (questionCountdownInterval) {
    clearInterval(questionCountdownInterval);
    questionCountdownInterval = null;
  }
}

function showQuestionBox(req) {
  clearQuestionCountdown();
  const box = document.getElementById('actionAlertBox');
  box.classList.remove('hidden');

  let optionsHtml = '';
  const recommendedSet = new Set(Array.isArray(req.recommended) ? req.recommended : []);

  if (req.options && req.options.length > 0) {
    optionsHtml =
      `<div style="display:flex; gap:6px; flex-wrap:wrap; margin:8px 0;">` +
      req.options
        .map((opt, idx) => {
          const isRec = recommendedSet.has(idx);
          const badge = isRec
            ? ' <span style="font-size:10px; background:rgba(34,197,94,0.25); color:#4ade80; border:1px solid rgba(34,197,94,0.4); padding:1px 5px; border-radius:3px; margin-left:4px; font-weight:600;">⭐ Recommended</span>'
            : '';
          const recStyle = isRec ? 'border-color:rgba(34,197,94,0.5); font-weight:500;' : '';
          return `<button class="chip-btn btn-opt" style="${recStyle}" data-ans="${escapeHtml(opt)}">${escapeHtml(opt)}${badge}</button>`;
        })
        .join('') +
      `</div>`;
  }

  let countdownHtml = '';
  if (req.deadline && req.autoContinue) {
    countdownHtml = `
      <div id="questionCountdownBar" style="font-size:11px; color:var(--text-muted); display:flex; align-items:center; gap:6px; margin:6px 0 8px 0; background:rgba(255,255,255,0.03); padding:4px 8px; border-radius:4px;">
        <span>⏳ Auto-continuing with recommended choice in:</span>
        <strong id="questionTimerText" style="color:#fbbf24; font-family:monospace;">--:--</strong>
      </div>
    `;
  }

  box.innerHTML = `
    <div class="alert-title">❓ Agent Question</div>
    <div class="alert-content">${escapeHtml(req.question)}</div>
    ${optionsHtml}
    ${countdownHtml}
    <div style="display:flex; gap:8px; margin-top:8px;">
      <input type="text" id="questionAnswerInput" placeholder="Type answer..." style="flex:1; background:var(--bg-input); border:1px solid var(--border-color); color:white; padding:6px 10px; border-radius:4px;">
      <button class="btn-primary-sm" id="btnSubmitAnswer">Send Answer</button>
    </div>
  `;

  if (req.deadline && req.autoContinue) {
    const updateTimer = () => {
      const now = Date.now();
      const diff = Math.max(0, req.deadline - now);
      const totalSec = Math.ceil(diff / 1000);
      const mins = Math.floor(totalSec / 60);
      const secs = totalSec % 60;
      const timerEl = document.getElementById('questionTimerText');
      if (timerEl) {
        timerEl.textContent = `${mins}:${secs < 10 ? '0' : ''}${secs}`;
      }
      if (diff <= 0) {
        clearQuestionCountdown();
      }
    };
    updateTimer();
    questionCountdownInterval = setInterval(updateTimer, 1000);
  }

  box.querySelectorAll('.btn-opt').forEach(btn => {
    btn.onclick = () => {
      clearQuestionCountdown();
      box.classList.add('hidden');
      if (ws)
        ws.send(
          JSON.stringify({
            type: 'resolve_question',
            payload: { answer: btn.dataset.ans, sessionId: req.sessionId || currentSessionId },
          }),
        );
    };
  });

  document.getElementById('btnSubmitAnswer').onclick = () => {
    clearQuestionCountdown();
    const val = document.getElementById('questionAnswerInput').value;
    box.classList.add('hidden');
    if (ws)
      ws.send(
        JSON.stringify({
          type: 'resolve_question',
          payload: { answer: val, sessionId: req.sessionId || currentSessionId },
        }),
      );
  };
}

function handleQuestionAutoContinued(payload) {
  clearQuestionCountdown();
  const box = document.getElementById('actionAlertBox');
  if (box) box.classList.add('hidden');
  if (typeof showToast === 'function') {
    showToast(`Question auto-continued: ${payload.chosen || 'Recommended'}`);
  }
}

// Interactive ConPTY Terminal
let xtermInstance = null;
let xtermFitAddon = null;

function sendTermResize() {
  if (!xtermInstance || !ws || ws.readyState !== WebSocket.OPEN) return;
  ws.send(
    JSON.stringify({
      type: 'term_resize',
      payload: { cols: xtermInstance.cols, rows: xtermInstance.rows },
    }),
  );
}

function setupExtraKeys() {
  const keyMap = {
    Escape: '\x1b',
    Tab: '\t',
    CtrlC: '\x03',
    ArrowUp: '\x1b[A',
    ArrowDown: '\x1b[B',
    ArrowRight: '\x1b[C',
    ArrowLeft: '\x1b[D',
    Home: '\x1b[H',
    End: '\x1b[F',
    PageUp: '\x1b[5~',
    PageDown: '\x1b[6~',
  };

  document.querySelectorAll('.term-key-btn').forEach(btn => {
    btn.addEventListener('click', e => {
      e.preventDefault();
      const key = btn.dataset.key;
      const seq = keyMap[key];
      if (seq && ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'term_input', payload: { input: seq } }));
        if (xtermInstance) xtermInstance.focus();
      }
    });
  });
}

function setupTerminal() {
  const container = document.getElementById('terminalOutput');
  if (!container) return;

  if (typeof window.Terminal === 'function') {
    xtermInstance = new window.Terminal({
      cursorBlink: true,
      cursorStyle: 'bar',
      fontSize: 13,
      fontFamily: 'JetBrains Mono, Consolas, "Courier New", monospace',
      lineHeight: 1.25,
      theme: {
        background: '#06080e',
        foreground: '#f1f5f9',
        cursor: '#38bdf8',
        cursorAccent: '#06080e',
        selectionBackground: 'rgba(56, 189, 248, 0.3)',
        black: '#0f172a',
        red: '#f87171',
        green: '#4ade80',
        yellow: '#facc15',
        blue: '#60a5fa',
        magenta: '#c084fc',
        cyan: '#38bdf8',
        white: '#f8fafc',
        brightBlack: '#334155',
        brightRed: '#ef4444',
        brightGreen: '#22c55e',
        brightYellow: '#eab308',
        brightBlue: '#3b82f6',
        brightMagenta: '#a855f7',
        brightCyan: '#06b6d4',
        brightWhite: '#ffffff',
      },
      allowProposedApi: true,
    });

    if (window.FitAddon && typeof window.FitAddon.FitAddon === 'function') {
      xtermFitAddon = new window.FitAddon.FitAddon();
      xtermInstance.loadAddon(xtermFitAddon);
    }

    xtermInstance.open(container);

    if (xtermFitAddon) {
      setTimeout(() => {
        try {
          xtermFitAddon.fit();
          sendTermResize();
        } catch (e) {}
      }, 50);
    }

    xtermInstance.onData(data => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'term_input', payload: { input: data } }));
      }
    });

    window.addEventListener('resize', () => {
      if (xtermFitAddon && container.offsetParent !== null) {
        try {
          xtermFitAddon.fit();
          sendTermResize();
        } catch (e) {}
      }
    });

    const termTab = document.getElementById('tab-terminal');
    if (termTab) {
      termTab.addEventListener('click', () => {
        setTimeout(() => {
          if (xtermFitAddon) {
            try {
              xtermFitAddon.fit();
              sendTermResize();
            } catch (e) {}
          }
          xtermInstance.focus();
        }, 100);
      });
    }

    const fallbackBar = document.getElementById('terminalInputBar');
    if (fallbackBar) fallbackBar.style.display = 'none';
  } else {
    // Fallback mode if xterm failed to load
    const fallbackBar = document.getElementById('terminalInputBar');
    if (fallbackBar) fallbackBar.style.display = 'flex';
    const input = document.getElementById('terminalInput');
    if (input) {
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          const val = input.value;
          input.value = '';
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'term_input', payload: { input: val + '\r\n' } }));
          }
        }
      });
    }
  }

  const clearBtn = document.getElementById('clearTermBtn');
  if (clearBtn) {
    clearBtn.onclick = () => {
      if (xtermInstance) {
        xtermInstance.clear();
      } else {
        container.textContent = '';
      }
    };
  }

  const restartBtn = document.getElementById('restartTermBtn');
  if (restartBtn) {
    restartBtn.onclick = () => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        const cols = xtermInstance ? xtermInstance.cols : 80;
        const rows = xtermInstance ? xtermInstance.rows : 24;
        ws.send(JSON.stringify({ type: 'term_restart', payload: { cols, rows } }));
        if (xtermInstance) {
          xtermInstance.reset();
          xtermInstance.write('\r\n\x1b[33m[Restarting PowerShell session...]\x1b[0m\r\n\r\n');
        }
      }
    };
  }

  setupExtraKeys();
}

function appendTerminalOutput(text) {
  if (xtermInstance) {
    xtermInstance.write(text);
  } else {
    const out = document.getElementById('terminalOutput');
    if (out) {
      out.textContent += text;
      out.scrollTop = out.scrollHeight;
    }
  }
}

// Files & Editor Tab
window.handleStopAgent = handleStopAgent;
window.setAgentDone = setAgentDone;
