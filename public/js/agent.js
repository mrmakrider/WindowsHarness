// MESSAGE QUEUE SYSTEM
// ==========================================================================
let messageQueue = [];

function queueMessage(text) {
  if (!text || !text.trim()) return;
  const id = 'q_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
  messageQueue.push({ id, text: text.trim(), timestamp: Date.now() });
  renderMessageQueueTray();
  if (typeof audioEngine !== 'undefined' && audioEngine) audioEngine.playBlip();
  showToast('Message added to queue. Click "Send Now" to deliver to current run.', 'info');
}

function removeQueuedMessage(id) {
  messageQueue = messageQueue.filter(item => item.id !== id);
  renderMessageQueueTray();
}

function sendQueuedDirectly(id) {
  const idx = messageQueue.findIndex(item => item.id === id);
  if (idx === -1) return;
  const item = messageQueue[idx];
  messageQueue.splice(idx, 1);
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
  row.className = 'message-row message-user message-user-injected';
  row.innerHTML = `
    <div class="bubble-body">
      <div class="injected-tag-badge">⚡ Sent to active agent run</div>
      <div class="bubble-text">${escapeHtml(text)}</div>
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
  tray.innerHTML = messageQueue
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
        <button class="btn-queue-send-now" onclick="sendQueuedDirectly('${item.id}')" title="Send directly to running agent to consider now">
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2">
            <line x1="22" y1="2" x2="11" y2="13"/>
            <polygon points="22 2 15 22 11 13 2 9 22 2"/>
          </svg>
          <span>Send Now</span>
        </button>
        <button class="btn-queue-cancel" onclick="removeQueuedMessage('${item.id}')" title="Cancel queued message">✕</button>
      </div>
    </div>
  `,
    )
    .join('');
}

window.sendQueuedDirectly = sendQueuedDirectly;
window.removeQueuedMessage = removeQueuedMessage;

function handleSendPrompt() {
  const textarea = document.getElementById('composerInput');
  const text = textarea.value.trim();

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
  }

  // Append user bubble
  appendUserMessage(text);
  if (typeof audioEngine !== 'undefined' && audioEngine) audioEngine.playBlip();

  isAgentRunning = true;
  runningSessionIds.add(currentSessionId);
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

  // Send over WebSocket
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(
      JSON.stringify({
        type: 'start_run',
        payload: {
          sessionId: currentSessionId,
          prompt: text,
          history: chatHistory,
          permissionMode: currentSettings.permissionMode,
          agentMode: currentSettings.agentMode,
          activeModel: currentSettings.activeModel,
        },
      }),
    );
  }
}

function handleStopAgent(targetSessionId = null) {
  const sessId = targetSessionId || currentSessionId;
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'cancel_run', payload: { sessionId: sessId } }));
  }
  runningSessionIds.delete(sessId);
  if (sessId === currentSessionId) {
    messageQueue = [];
    renderMessageQueueTray();
    setAgentDone(sessId);
  }
}

function setAgentDone(targetSessionId = null) {
  const sessId = targetSessionId || currentSessionId;
  runningSessionIds.delete(sessId);

  if (sessId !== currentSessionId) {
    return;
  }

  isAgentRunning = false;
  const sendBtn = document.getElementById('sendBtn');
  if (sendBtn) {
    sendBtn.classList.remove('hidden');
    sendBtn.title = 'Send message (Enter)';
  }
  const stopBtn = document.getElementById('stopAgentBtn');
  if (stopBtn) stopBtn.classList.add('hidden');

  if (currentThinkingTimer) {
    clearInterval(currentThinkingTimer);
    currentThinkingTimer = null;
  }
  if (currentThinkingBox) {
    const elapsed = ((Date.now() - (currentThinkingStartTime || Date.now())) / 1000).toFixed(1);
    const timerEl = currentThinkingBox.querySelector('.thinking-timer');
    if (timerEl) {
      timerEl.textContent = `Thought for ${elapsed}s`;
      timerEl.classList.add('done');
    }
    if (!currentThinkingBox.classList.contains('collapsed')) {
      toggleThinkingBox(currentThinkingBox);
    }
  }

  // Remove empty bubble-text or empty rows if no text was streamed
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
  row.className = 'message-row message-user';
  row.innerHTML = `<div class="bubble-body">${escapeHtml(text)}</div>`;
  container.appendChild(row);
  attachBubbleCopyBtn(row);
  chatHistory.push({ role: 'user', content: text });
  container.scrollTop = container.scrollHeight;
}

function ensureAssistantBody() {
  if (!currentBubbleBody) {
    const container = document.getElementById('chatMessages');
    currentAssistantRow = document.createElement('div');
    currentAssistantRow.className = 'message-row message-assistant';
    currentBubbleBody = document.createElement('div');
    currentBubbleBody.className = 'bubble-body';
    currentAssistantRow.appendChild(currentBubbleBody);
    container.appendChild(currentAssistantRow);
    attachBubbleCopyBtn(currentAssistantRow);
    container.scrollTop = container.scrollHeight;
  }
  return currentBubbleBody;
}

function toggleThinkingBox(box) {
  box.classList.toggle('collapsed');
  const toggleText = box.querySelector('.toggle-text');
  if (toggleText) {
    toggleText.textContent = box.classList.contains('collapsed') ? 'Show' : 'Hide';
  }
}

function appendThinkingText(delta) {
  const parent = ensureAssistantBody();

  if (!currentThinkingBox) {
    currentThinkingStartTime = Date.now();
    currentThinkingBox = document.createElement('div');
    currentThinkingBox.className = 'thinking-box';
    currentThinkingBox.innerHTML = `
      <div class="thinking-header" title="Click to collapse / expand thought process">
        <div class="thinking-title">
          <span class="thinking-brain-icon">🧠</span>
          <span class="thinking-label">Thought Process</span>
          <span class="thinking-timer">0.1s</span>
        </div>
        <div class="thinking-toggle">
          <span class="toggle-text">Hide</span>
          <svg class="chevron-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="6 9 12 15 18 9"/>
          </svg>
        </div>
      </div>
      <div class="thinking-content"></div>
    `;
    parent.appendChild(currentThinkingBox);
    currentThinkingContent = currentThinkingBox.querySelector('.thinking-content');

    const header = currentThinkingBox.querySelector('.thinking-header');
    header.addEventListener('click', () => {
      toggleThinkingBox(currentThinkingBox);
    });

    if (currentThinkingTimer) clearInterval(currentThinkingTimer);
    currentThinkingTimer = setInterval(() => {
      if (currentThinkingBox && currentThinkingStartTime) {
        const sec = ((Date.now() - currentThinkingStartTime) / 1000).toFixed(1);
        const timerEl = currentThinkingBox.querySelector('.thinking-timer');
        if (timerEl && !timerEl.classList.contains('done')) {
          timerEl.textContent = `${sec}s`;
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
    const timerEl = currentThinkingBox.querySelector('.thinking-timer');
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
    currentAssistantBubble.className = 'bubble-text';
    parent.appendChild(currentAssistantBubble);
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

  // Detect image output from browser_screenshot or any tool returning an image file/path
  let imageCandPath = null;
  let imageCandTitle = null;

  if (name === 'browser_screenshot') {
    imageCandPath =
      (result && (result.relativePath || result.path || result.previewUrl)) ||
      (typeof result === 'string' ? result : '');
    imageCandTitle = 'Browser Screenshot';
  } else if (result && typeof result === 'object') {
    const candKeys = ['file', 'image', 'relativePath', 'path', 'screenshot', 'abs', 'url'];
    for (const k of candKeys) {
      const v = result[k];
      if (typeof v === 'string' && isImageCandidate(v)) {
        imageCandPath = v;
        imageCandTitle = result.name || result.title || result.prompt || '';
        break;
      }
    }
  } else if (typeof result === 'string' && isImageCandidate(result.trim())) {
    imageCandPath = result.trim();
  }

  if (imageCandPath) {
    const resolvedUrl = resolveMediaUrl(imageCandPath);
    let fileName = '';
    try {
      fileName = imageCandPath.split('?')[0].split(/[/\\]/).pop() || 'image.png';
    } catch (_) {
      fileName = 'image.png';
    }
    const displayTitle = imageCandTitle || fileName;
    return `
      <div class="chat-image-card">
        <div class="chat-image-header">
          <div class="chat-image-title">
            <span>📸</span>
            <span>${escapeHtml(displayTitle)}</span>
          </div>
          <div class="chat-image-actions">
            <button class="table-action-btn" onclick="openImageLightbox('${escapeJs(resolvedUrl)}', '${escapeJs(fileName)}')">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/></svg>
              <span>Zoom</span>
            </button>
            <a class="table-action-btn" href="${escapeHtml(resolvedUrl)}" download="${escapeHtml(fileName)}" target="_blank">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
              <span>Download</span>
            </a>
          </div>
        </div>
        <div class="chat-image-preview-wrapper">
          <img src="${escapeHtml(resolvedUrl)}" alt="${escapeHtml(displayTitle)}" data-original-src="${escapeHtml(imageCandPath)}" class="chat-image-element" onclick="openImageLightbox(this.src, '${escapeJs(fileName)}')" onerror="handleChatImageError(this, '${escapeJs(fileName)}')" />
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
  card.className = 'tool-card';
  card.id = `tool-${call.id}`;
  card.dataset.toolName = call.name || '';
  const paramDisplay = formatToolCallParams(call.name, call.arguments);
  card.innerHTML = `
    <div class="tool-header">
      <span><strong class="tool-name-badge">⚡ ${escapeHtml(call.name)}</strong></span>
      <span class="tool-status running">Running...</span>
    </div>
    <div class="tool-body">
      <div class="tool-action-pill">${paramDisplay}</div>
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
    const status = card.querySelector('.tool-status');
    const isErr = result && result.error;
    status.className = isErr ? 'tool-status error' : 'tool-status success';
    status.textContent = isErr ? 'Failed' : 'Completed';

    const toolName =
      card.dataset.toolName ||
      (card.querySelector('.tool-name-badge')
        ? card
            .querySelector('.tool-name-badge')
            .textContent.replace(/^⚡\s*/, '')
            .trim()
        : '');

    const body = card.querySelector('.tool-body');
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
    case 'agent_approval_needed':
      showApprovalBox(payload);
      break;
    case 'agent_question_needed':
      showQuestionBox(payload);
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

function showQuestionBox(req) {
  const box = document.getElementById('actionAlertBox');
  box.classList.remove('hidden');
  let optionsHtml = '';
  if (req.options && req.options.length > 0) {
    optionsHtml =
      `<div style="display:flex; gap:6px; flex-wrap:wrap; margin:6px 0;">` +
      req.options
        .map(opt => `<button class="chip-btn btn-opt" data-ans="${escapeHtml(opt)}">${escapeHtml(opt)}</button>`)
        .join('') +
      `</div>`;
  }

  box.innerHTML = `
    <div class="alert-title">❓ Agent Question</div>
    <div class="alert-content">${escapeHtml(req.question)}</div>
    ${optionsHtml}
    <div style="display:flex; gap:8px; margin-top:8px;">
      <input type="text" id="questionAnswerInput" placeholder="Type answer..." style="flex:1; background:var(--bg-input); border:1px solid var(--border-color); color:white; padding:6px 10px; border-radius:4px;">
      <button class="btn-primary-sm" id="btnSubmitAnswer">Send Answer</button>
    </div>
  `;

  box.querySelectorAll('.btn-opt').forEach(btn => {
    btn.onclick = () => {
      box.classList.add('hidden');
      if (ws) ws.send(JSON.stringify({ type: 'resolve_question', payload: { answer: btn.dataset.ans } }));
    };
  });

  document.getElementById('btnSubmitAnswer').onclick = () => {
    const val = document.getElementById('questionAnswerInput').value;
    box.classList.add('hidden');
    if (ws) ws.send(JSON.stringify({ type: 'resolve_question', payload: { answer: val } }));
  };
}

// Interactive Terminal
function setupTerminal() {
  const input = document.getElementById('terminalInput');
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      const val = input.value;
      input.value = '';
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'term_input', payload: { input: val + '\r\n' } }));
      }
    }
  });

  document.getElementById('clearTermBtn').onclick = () => {
    document.getElementById('terminalOutput').textContent = '';
  };
}

function appendTerminalOutput(text) {
  const out = document.getElementById('terminalOutput');
  out.textContent += text;
  out.scrollTop = out.scrollHeight;
}

// Files & Editor Tab
