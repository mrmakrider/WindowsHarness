// MESSAGE QUEUE SYSTEM
// ==========================================================================
let messageQueue = [];

function queueMessage(text) {
  if (!text || !text.trim()) return;
  const id = 'q_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
  messageQueue.push({ id, text: text.trim(), timestamp: Date.now() });
  persistQueue();
  renderMessageQueueTray();
  if (typeof audioEngine !== 'undefined' && audioEngine) audioEngine.playBlip();
  showToast('Message added to queue. Click "Send Now" to deliver to current run.', 'info');
}

const QUEUE_STORAGE_KEY = 'harness_message_queue';

function persistQueue() {
  try {
    sessionStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(messageQueue));
  } catch (e) {}
}

function restoreQueue() {
  try {
    const raw = sessionStorage.getItem(QUEUE_STORAGE_KEY);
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
  container.scrollTop = container.scrollHeight;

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
          <button class="btn-queue-mini" onclick="moveQueuedMessage('${item.id}', -1)" ${index === 0 ? 'disabled' : ''} title="Move up">↑</button>
          <button class="btn-queue-mini" onclick="moveQueuedMessage('${item.id}', 1)" ${index === messageQueue.length - 1 ? 'disabled' : ''} title="Move down">↓</button>
        </div>
        <button class="btn-queue-send-now" onclick="sendQueuedDirectly('${item.id}')" title="Send directly to running agent to consider now">
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2">
            <line x1="22" y1="2" x2="11" y2="13"/>
            <polygon points="22 2 15 22 11 13 2 9 22 2"/>
          </svg>
          <span>Send Now</span>
        </button>
        <button class="btn-queue-mini" onclick="startEditQueuedMessage('${item.id}')" title="Edit queued message">✎</button>
        <button class="btn-queue-cancel" onclick="removeQueuedMessage('${item.id}')" title="Cancel queued message">✕</button>
      </div>
      <textarea class="queued-edit-input hidden" data-queue-edit="${item.id}" rows="2"></textarea>
      <div class="queued-edit-actions hidden" data-queue-editbar="${item.id}">
        <button class="btn-queue-mini" onclick="saveEditQueuedMessage('${item.id}')">Save</button>
        <button class="btn-queue-mini" onclick="cancelEditQueuedMessage('${item.id}')">Cancel</button>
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

  // If the agent is currently running
  if (isAgentRunning) {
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
  }

  // Append user bubble
  appendUserMessage(text);
  if (window.convTabs && typeof window.convTabs.updateTabTitleFromPrompt === 'function') {
    window.convTabs.updateTabTitleFromPrompt(currentSessionId, text);
  }
  if (typeof audioEngine !== 'undefined' && audioEngine) audioEngine.playBlip();

  isAgentRunning = true;
  runningSessionIds.add(currentSessionId);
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

  // Determine active conversation type and media options
  const convType = window.ConvTypeManager ? window.ConvTypeManager.getCurrentConversationType() : 'auto';
  const mediaOptions = {
    imageGen: currentSettings.imageGen,
    videoGen: currentSettings.videoGen,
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
      <div class="chatgpt-tag-badge">💡 /btw · Quick side question</div>
      <div class="chatgpt-bubble-content">Thinking…</div>
    </div>
  `;
  container.appendChild(card);
  container.scrollTop = container.scrollHeight;

  if (!question) {
    card.querySelector('.chatgpt-bubble-content').innerHTML =
      `<p style="color: #94a3b8;">Usage: <code>/btw &lt;your quick question&gt;</code> — asks a side question without disturbing the current conversation.</p>`;
    return;
  }

  try {
    const res = await fetch('/api/chat/quick', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: question }),
    });
    const data = await res.json();
    const bodyEl = card.querySelector('.chatgpt-bubble-content');
    if (data.ok) {
      bodyEl.innerHTML = `
        <div style="margin-bottom: 6px; font-size: 11px; color: #94a3b8;">
          ⚡ answered via ${escapeHtml(data.provider || 'fallback')}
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
  container.scrollTop = container.scrollHeight;
}
window.runQuickSideQuestion = runQuickSideQuestion;

function handleStopAgent(targetSessionId = null) {
  const sessionId =
    typeof targetSessionId === 'string' && targetSessionId.trim()
      ? targetSessionId.trim()
      : currentSessionId;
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
    typeof targetSessionId === 'string' && targetSessionId.trim()
      ? targetSessionId.trim()
      : currentSessionId;
  runningSessionIds.delete(sessionId);
  if (window.convTabs && typeof window.convTabs.renderTabBar === 'function') {
    window.convTabs.renderTabBar();
  }

  if (sessionId !== currentSessionId) {
    return;
  }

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
      disclaimer.textContent = 'ChatGPT can make mistakes. Check important info.';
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

  currentAssistantRow = null;
  currentBubbleBody = null;
  currentAssistantBubble = null;
  currentThinkingBox = null;
  currentThinkingContent = null;
  currentToolCard = null;
  saveHistory();
  updateContextStats();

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
  row.innerHTML = `<div class="chatgpt-bubble"><button class="chatgpt-bubble-copy" onclick="copyBubbleText(this)" title="Copy message">Copy</button><div class="chatgpt-bubble-content">${escapeHtml(text)}</div><div class="chatgpt-bubble-meta">${ts}</div></div>`;
  container.appendChild(row);
  chatHistory.push({ role: 'user', content: text });
  container.scrollTop = container.scrollHeight;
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
    container.scrollTop = container.scrollHeight;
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
  const container = document.getElementById('chatMessages');
  container.scrollTop = container.scrollHeight;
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
  currentAssistantBubble.innerHTML = renderMarkdown(currentAssistantBubble.dataset.raw);
  const container = document.getElementById('chatMessages');
  container.scrollTop = container.scrollHeight;
}

function formatToolCallParams(name, args) {
  if (!args || typeof args !== 'object') {
    return `<span class="highlight-param">${escapeHtml(String(args || ''))}</span>`;
  }

  switch (name) {
    case 'browser_navigate':
      return `🌐 Navigate to <span class="highlight-param">${escapeHtml(args.url || '')}</span>`;
    case 'browser_click':
      return `🖱️ Click on element <em>[${escapeHtml(args.id !== undefined ? args.id : '')}]</em>${args.selector ? ` <em>(${escapeHtml(args.selector)})</em>` : ''}`;
    case 'browser_type':
      return `⌨️ Type "<span class="highlight-param">${escapeHtml(args.text || '')}</span>" into <em>[${escapeHtml(args.id !== undefined ? args.id : '')}]</em>${args.selector ? ` <em>(${escapeHtml(args.selector)})</em>` : ''}${args.press_enter ? ' (Enter)' : ''}`;
    case 'browser_get_text':
      return `📄 Extract text${args.selector ? ` from <em>${escapeHtml(args.selector)}</em>` : ' from page'}`;
    case 'browser_screenshot':
      return `📸 Capture browser screenshot`;
    case 'browser_scroll':
      return `📜 Scroll browser (${escapeHtml(args.direction || 'down')} ${escapeHtml(args.amount || 500)}px)`;
    case 'powershell_execute':
      return `⚡ Run PowerShell: <span class="highlight-param">${escapeHtml(args.command || '')}</span>`;
    case 'file_read':
      return `📖 Read file <span class="highlight-param">${escapeHtml(args.path || '')}</span>`;
    case 'file_write':
      return `📝 Write file <span class="highlight-param">${escapeHtml(args.path || '')}</span>`;
    case 'file_edit':
      return `✏️ Edit file <span class="highlight-param">${escapeHtml(args.path || '')}</span>`;
    case 'list_directory':
      return `📂 List directory <span class="highlight-param">${escapeHtml(args.path || '.')}</span>`;
    case 'grep_search':
      return `🔍 Search workspace for "<span class="highlight-param">${escapeHtml(args.query || '')}</span>"`;
    case 'find_files':
      return `🔎 Find files matching "<span class="highlight-param">${escapeHtml(args.pattern || '')}</span>"`;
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
      : `<img src="${escapeHtml(resolvedUrl)}" alt="${escapeHtml(displayTitle)}" data-original-src="${escapeHtml(mediaCandidatePath)}" class="chat-image-element" onclick="openImageLightbox(this.src, '${escapeJs(fileName)}')" onerror="handleChatImageError(this, '${escapeJs(fileName)}')" />`;
    const actionBtn = isVideoMedia
      ? ''
      : `<button class="table-action-btn" onclick="openImageLightbox('${escapeJs(resolvedUrl)}', '${escapeJs(fileName)}')">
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
  if (name === 'powershell_execute') {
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

  if (name === 'browser_click' || name === 'browser_type' || name === 'browser_scroll') {
    return `<div class="tool-output-text">✅ ${escapeHtml(result.message || 'Action executed successfully')}</div>`;
  }

  if (name === 'file_read') {
    const content = result.content || '';
    const preview = content.length > 800 ? content.substring(0, 800) + '...\n(truncated)' : content;
    return `<div class="tool-output-text" style="max-height: 250px; overflow-y: auto;">${escapeHtml(preview)}</div>`;
  }

  if (name === 'grep_search' || name === 'find_files' || name === 'list_directory') {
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
  const container = document.getElementById('chatMessages');
  container.scrollTop = container.scrollHeight;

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
      if (cached) {
        cached.messages = payload.messages || cached.messages;
        fetch('/api/sessions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(cached),
        }).catch(() => {});
      }
      if (window.convTabs) window.convTabs.setBackgroundMessages(eventSessionId, payload.messages);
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
  }
}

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
    if (ws) ws.send(JSON.stringify({ type: 'resolve_approval', payload: { approved: true } }));
  };
  document.getElementById('btnDenyAction').onclick = () => {
    box.classList.add('hidden');
    if (ws) ws.send(JSON.stringify({ type: 'resolve_approval', payload: { approved: false } }));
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
      if (ws) ws.send(JSON.stringify({ type: 'resolve_question', payload: { answer: btn.dataset.ans } }));
    };
  });

  document.getElementById('btnSubmitAnswer').onclick = () => {
    clearQuestionCountdown();
    const val = document.getElementById('questionAnswerInput').value;
    box.classList.add('hidden');
    if (ws) ws.send(JSON.stringify({ type: 'resolve_question', payload: { answer: val } }));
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

