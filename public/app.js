// Windows Harness Frontend Application Logic

let ws = null;
let currentSettings = {};
let chatHistory = [];
let isAgentRunning = false;
let currentSessionId = localStorage.getItem('harness_active_session_id') || null;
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

// Initialize
document.addEventListener('DOMContentLoaded', async () => {
  setupNavigation();
  setupComposer();
  setupSettingsModal();
  setupWorkspaceModal();
  setupChatSessions();
  setupTerminal();
  setupFilesTab();
  setupUpstreamSync();
  setupDoctor();
  setupDiffTab();
  setupGitHeaderIntegration();
  setupDedicatedBrowser();
  setupSplitMode();
  setupSkillsTab();
  setupImportSkillModal();
  setupCommandPalette();
  setupAudioEngine();
  setupHistoryTab();
  setupImageGallery();

  await loadSettings();
  await loadHistory();
  await updateHistoryCountBadge();
  await checkUpstreamStatus();
  await checkGitRepoInfo();
  await refreshWorkspaceFilesList();
  await updateContextStats();
  await loadSkillsHub();
  connectWebSocket();
});


// WebSocket Connection
function connectWebSocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}`;
  ws = new WebSocket(wsUrl);

  ws.onopen = () => {
    console.log('Connected to Windows Harness Engine');
    updateConnectionStatus(true);
  };

  ws.onclose = () => {
    console.log('Disconnected from Windows Harness Engine. Reconnecting...');
    updateConnectionStatus(false);
    setTimeout(connectWebSocket, 2000);
  };

  ws.onerror = (err) => {
    console.error('WebSocket Error:', err);
  };

  ws.onmessage = (event) => {
    try {
      const { type, payload } = JSON.parse(event.data);
      handleServerEvent(type, payload);
    } catch (e) {
      console.error('Failed to parse WebSocket message:', e);
    }
  };
}

function updateConnectionStatus(online) {
  const dot = document.querySelector('.status-indicator');
  const text = document.querySelector('.status-text');
  if (online) {
    dot.className = 'status-indicator online';
    text.textContent = 'Engine Online';
  } else {
    dot.className = 'status-indicator';
    dot.style.backgroundColor = '#ef4444';
    text.textContent = 'Reconnecting...';
  }
}

// Navigation Tabs
function setupNavigation() {
  const tabs = document.querySelectorAll('.nav-tab');
  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      tabs.forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));

      tab.classList.add('active');
      const targetPanel = document.getElementById(`panel-${tab.dataset.tab}`);
      if (targetPanel) targetPanel.classList.add('active');

      if (tab.dataset.tab === 'files') loadFilesTree();
      if (tab.dataset.tab === 'diffs') loadWorkspaceDiff();
      if (tab.dataset.tab === 'upstream') checkUpstreamStatus();
      if (tab.dataset.tab === 'preview') {
        refreshBrowserState();
        startBrowserScreencast();
      } else if (!isSplitModeActive) {
        stopBrowserScreencast();
      }
      if (tab.dataset.tab === 'skills') loadSkillsHub();
      if (tab.dataset.tab === 'history') loadHistoryTab();
    });
  });

  // Top header quick clicks
  document.getElementById('agentModeBtn').addEventListener('click', toggleAgentMode);
  document.getElementById('permissionModeBtn').addEventListener('click', cyclePermissionMode);
  document.getElementById('modelPickerBtn').addEventListener('click', () => openSettingsModal());
  document.getElementById('upstreamBtn').addEventListener('click', () => {
    document.querySelector('.nav-tab[data-tab="upstream"]').click();
  });
  document.getElementById('quickSyncBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    syncUpstreamNow();
  });
  document.getElementById('workspaceBtn').addEventListener('click', () => openProjectModal());
  const welcomeSwitchBtn = document.getElementById('welcomeSwitchBtn');
  if (welcomeSwitchBtn) welcomeSwitchBtn.addEventListener('click', () => openProjectModal());
  const composerSwitchBtn = document.getElementById('composerSwitchBtn');
  if (composerSwitchBtn) composerSwitchBtn.addEventListener('click', () => openProjectModal());
  document.getElementById('clearChatBtn').addEventListener('click', clearChatHistory);

  const cmdPaletteBtn = document.getElementById('openCmdPaletteBtn');
  if (cmdPaletteBtn) cmdPaletteBtn.addEventListener('click', openCommandPalette);
  const soundBtn = document.getElementById('toggleSoundBtn');
  if (soundBtn) soundBtn.addEventListener('click', toggleSoundFX);
}

// Slash Commands and Autocomplete State
const SLASH_COMMANDS = [
  { cmd: '/test', title: 'Run Workspace Tests', desc: 'Auto-detect and execute unit/integration test suites' },
  { cmd: '/review', title: 'Code Review Persona', desc: 'Perform deep architectural & security code review' },
  { cmd: '/skill', title: 'Execute Skill', desc: 'Load specialized methodology from the Skills Library' },
  { cmd: '/research', title: 'Web Research', desc: 'Execute live research across documentation and web' },
  { cmd: '/init', title: 'Initialize AGENTS.md', desc: 'Scan workspace & generate tailored rules' },
  { cmd: '/compact', title: 'Compact Context', desc: 'Micro-compact older tool outputs to save context tokens' },
  { cmd: '/undo', title: 'Undo Agent Turn', desc: 'Rollback files modified during last agent turn' },
  { cmd: '/doctor', title: 'Run Diagnostics', desc: 'Verify Windows PowerShell, Git, Node & Python' },
  { cmd: '/plan', title: 'Toggle Plan Mode', desc: 'Switch between Act mode and Plan mode' },
  { cmd: '/repomap', title: 'Workspace Repo Map', desc: 'Display workspace file & folder structure' },
  { cmd: '/cost', title: 'Token & Cost Stats', desc: 'Inspect context usage and estimates' },
  { cmd: '/clear', title: 'Clear History', desc: 'Clear conversation chat history' },
  { cmd: '/help', title: 'Help & Shortcuts', desc: 'List all commands and developer tips' }
];

let cachedWorkspaceFiles = [];
let autocompleteState = {
  visible: false,
  mode: null, // 'slash' | 'file'
  query: '',
  selectedIndex: 0,
  items: []
};

async function refreshWorkspaceFilesList() {
  try {
    const res = await fetch('/api/files?recursive=true');
    const data = await res.json();
    const list = data.entries || data.matches || (Array.isArray(data) ? data : []);
    cachedWorkspaceFiles = list
      .map(m => (typeof m === 'string' ? m : (m.path || m.name || m.file || '')))
      .map(p => p.replace(/\\/g, '/'))
      .filter(Boolean);
  } catch (e) {}
}

async function updateContextStats() {
  try {
    const res = await fetch('/api/history/stats');
    const data = await res.json();
    const fill = document.getElementById('gaugeBarFill');
    const text = document.getElementById('gaugeText');
    const undoBtn = document.getElementById('undoLastTurnBtn');

    if (fill && text) {
      const pct = Math.max(2, Math.min(100, data.percentUsed || 0));
      fill.style.width = `${pct}%`;
      if (pct >= 80) fill.style.background = '#ef4444';
      else if (pct >= 50) fill.style.background = '#f59e0b';
      else fill.style.background = '#10b981';

      const tokenK = (data.estimatedTokens / 1000).toFixed(1);
      text.textContent = `~${tokenK}k / 128k (${data.percentUsed}%)`;
    }

    if (undoBtn) {
      if (data.canUndo) {
        undoBtn.classList.remove('disabled');
        undoBtn.style.opacity = '1';
        undoBtn.title = `Undo last turn (${(data.lastModifiedFiles || []).length} file changes recorded)`;
      } else {
        undoBtn.classList.add('disabled');
        undoBtn.style.opacity = '0.6';
        undoBtn.title = 'No file changes recorded to undo';
      }
    }
  } catch (e) {}
}

function renderAutocompletePopover() {
  const popover = document.getElementById('autocompletePopover');
  const list = document.getElementById('autocompleteList');
  const title = document.getElementById('autocompleteTitle');

  if (!autocompleteState.visible || autocompleteState.items.length === 0) {
    popover.classList.add('hidden');
    return;
  }

  title.textContent = autocompleteState.mode === 'slash' ? 'Slash Commands' : 'Workspace Files (@)';
  list.innerHTML = '';

  autocompleteState.items.forEach((item, index) => {
    const el = document.createElement('div');
    el.className = `autocomplete-item ${index === autocompleteState.selectedIndex ? 'active' : ''}`;

    if (autocompleteState.mode === 'slash') {
      el.innerHTML = `
        <div class="autocomplete-item-left">
          <span class="autocomplete-item-icon">⚡</span>
          <span style="font-weight: 600;">${escapeHtml(item.cmd)}</span>
          <span class="autocomplete-item-desc">${escapeHtml(item.desc)}</span>
        </div>
      `;
    } else {
      el.innerHTML = `
        <div class="autocomplete-item-left">
          <span class="autocomplete-item-icon">📄</span>
          <span>${escapeHtml(item)}</span>
        </div>
      `;
    }

    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      applyAutocompleteItem(index);
    });

    list.appendChild(el);
  });

  popover.classList.remove('hidden');

  const activeEl = list.children[autocompleteState.selectedIndex];
  if (activeEl) {
    activeEl.scrollIntoView({ block: 'nearest' });
  }
}

function applyAutocompleteItem(index) {
  const textarea = document.getElementById('composerInput');
  const val = textarea.value;
  const item = autocompleteState.items[index];
  if (!item) return;

  if (autocompleteState.mode === 'slash') {
    textarea.value = item.cmd + ' ';
    textarea.focus();
  } else if (autocompleteState.mode === 'file') {
    const cursorPos = textarea.selectionStart;
    const textBefore = val.slice(0, cursorPos);
    const textAfter = val.slice(cursorPos);
    const atIdx = textBefore.lastIndexOf('@');
    if (atIdx !== -1) {
      textarea.value = textBefore.slice(0, atIdx) + `@${item} ` + textAfter;
      textarea.selectionStart = textarea.selectionEnd = atIdx + item.length + 2;
      textarea.focus();
    }
  }

  autocompleteState.visible = false;
  renderAutocompletePopover();
}

// Composer & Chat
function setupComposer() {
  const textarea = document.getElementById('composerInput');
  const sendBtn = document.getElementById('sendBtn');
  const stopBtn = document.getElementById('stopAgentBtn');
  const undoBtn = document.getElementById('undoLastTurnBtn');
  const compactBtn = document.getElementById('compactHistoryBtn');
  const initAgentsBtn = document.getElementById('initAgentsBtn');
  const modeToggleBtn = document.getElementById('composerModeToggleBtn');

  // Input listener for Autocomplete triggers (/ and @)
  textarea.addEventListener('input', () => {
    const val = textarea.value;
    const cursorPos = textarea.selectionStart;
    const textBefore = val.slice(0, cursorPos);

    if (val.startsWith('/')) {
      const query = val.slice(1).trim().toLowerCase();
      const filtered = SLASH_COMMANDS.filter(c => c.cmd.toLowerCase().includes('/' + query) || c.desc.toLowerCase().includes(query));
      if (filtered.length > 0) {
        autocompleteState.visible = true;
        autocompleteState.mode = 'slash';
        autocompleteState.items = filtered;
        autocompleteState.selectedIndex = 0;
        renderAutocompletePopover();
        return;
      }
    }

    const atIdx = textBefore.lastIndexOf('@');
    if (atIdx !== -1) {
      const query = textBefore.slice(atIdx + 1).toLowerCase();
      if (!query.includes(' ') && !query.includes('\n')) {
        const filtered = cachedWorkspaceFiles
          .filter(f => f.toLowerCase().includes(query))
          .slice(0, 15);
        if (filtered.length > 0) {
          autocompleteState.visible = true;
          autocompleteState.mode = 'file';
          autocompleteState.items = filtered;
          autocompleteState.selectedIndex = 0;
          renderAutocompletePopover();
          return;
        }
      }
    }

    autocompleteState.visible = false;
    renderAutocompletePopover();
  });

  textarea.addEventListener('keydown', (e) => {
    // Intercept keyboard navigation when popover is open
    if (autocompleteState.visible && autocompleteState.items.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        autocompleteState.selectedIndex = (autocompleteState.selectedIndex + 1) % autocompleteState.items.length;
        renderAutocompletePopover();
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        autocompleteState.selectedIndex = (autocompleteState.selectedIndex - 1 + autocompleteState.items.length) % autocompleteState.items.length;
        renderAutocompletePopover();
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.ctrlKey && !e.metaKey)) {
        e.preventDefault();
        applyAutocompleteItem(autocompleteState.selectedIndex);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        autocompleteState.visible = false;
        renderAutocompletePopover();
        return;
      }
    }

    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      handleSendPrompt();
    }
  });

  sendBtn.addEventListener('click', handleSendPrompt);
  stopBtn.addEventListener('click', handleStopAgent);

  // Quick Action Buttons
  if (undoBtn) undoBtn.addEventListener('click', runUndoTurnCommand);
  if (compactBtn) compactBtn.addEventListener('click', runCompactHistoryCommand);
  if (initAgentsBtn) initAgentsBtn.addEventListener('click', runInitAgentsCommand);
  if (modeToggleBtn) modeToggleBtn.addEventListener('click', toggleAgentMode);

  // Quick Chips
  document.querySelectorAll('.chip-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      textarea.value = btn.dataset.prompt;
      handleSendPrompt();
    });
  });
}

// Slash Command Actions
async function runInitAgentsCommand() {
  const container = document.getElementById('chatMessages');
  const tempRow = document.createElement('div');
  tempRow.className = 'message-row message-assistant';
  tempRow.innerHTML = `<div class="bubble-body"><div class="bubble-text">⚙️ Scanning workspace and generating <code>AGENTS.md</code>...</div></div>`;
  container.appendChild(tempRow);
  container.scrollTop = container.scrollHeight;

  try {
    const res = await fetch('/api/agents/init', { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      tempRow.querySelector('.bubble-text').innerHTML = `
        <div style="border-left: 3px solid #10b981; padding-left: 10px;">
          <h3 style="color: #10b981; margin: 0 0 6px 0;">✅ AGENTS.md Generated Successfully</h3>
          <p>Created <code>AGENTS.md</code> in workspace root with detected tech stack rules.</p>
          <pre><code class="language-markdown">${escapeHtml(data.content)}</code></pre>
          <p style="margin-top: 8px; font-size: 12px; color: #94a3b8;">Windows Harness will automatically include these rules in all future agent prompts.</p>
        </div>
      `;
      loadFilesTree();
      refreshWorkspaceFilesList();
    } else {
      tempRow.querySelector('.bubble-text').innerHTML = `<p style="color: #ef4444;">Failed to generate AGENTS.md: ${escapeHtml(data.error)}</p>`;
    }
  } catch (err) {
    tempRow.querySelector('.bubble-text').innerHTML = `<p style="color: #ef4444;">Error: ${escapeHtml(err.message)}</p>`;
  }
  updateContextStats();
}

async function runCompactHistoryCommand() {
  const container = document.getElementById('chatMessages');
  const tempRow = document.createElement('div');
  tempRow.className = 'message-row message-assistant';
  tempRow.innerHTML = `<div class="bubble-body"><div class="bubble-text">⚡ Compacting conversation context...</div></div>`;
  container.appendChild(tempRow);
  container.scrollTop = container.scrollHeight;

  try {
    const res = await fetch('/api/history/compact', { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      if (data.compactedCount > 0) {
        tempRow.querySelector('.bubble-text').innerHTML = `
          <div style="border-left: 3px solid #6366f1; padding-left: 10px;">
            <h4 style="color: #a5b4fc; margin: 0 0 4px 0;">⚡ History Context Compacted</h4>
            <p>Compacted <strong>${data.compactedCount}</strong> older tool responses. Saved an estimated <strong>~${data.tokensSavedEst} tokens</strong>!</p>
          </div>
        `;
      } else {
        tempRow.querySelector('.bubble-text').innerHTML = `<p>History is already compact. No older tool outputs needed trimming.</p>`;
      }
    } else {
      tempRow.querySelector('.bubble-text').innerHTML = `<p style="color: #ef4444;">Compact error: ${escapeHtml(data.error)}</p>`;
    }
  } catch (err) {
    tempRow.querySelector('.bubble-text').innerHTML = `<p style="color: #ef4444;">Error: ${escapeHtml(err.message)}</p>`;
  }
  updateContextStats();
}

async function runUndoTurnCommand() {
  if (!confirm('Rollback all file changes made in the last agent turn?')) return;

  const container = document.getElementById('chatMessages');
  const tempRow = document.createElement('div');
  tempRow.className = 'message-row message-assistant';
  tempRow.innerHTML = `<div class="bubble-body"><div class="bubble-text">⏪ Rolling back checkpoint...</div></div>`;
  container.appendChild(tempRow);
  container.scrollTop = container.scrollHeight;

  try {
    const res = await fetch('/api/history/undo', { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      const filesList = (data.reverted || []).map(r => `<li><code>${escapeHtml(r.file)}</code> — <em>${r.action}</em></li>`).join('');
      tempRow.querySelector('.bubble-text').innerHTML = `
        <div style="border-left: 3px solid #f59e0b; padding-left: 10px;">
          <h4 style="color: #fbbf24; margin: 0 0 4px 0;">⏪ Last Turn Undone (Rollback Complete)</h4>
          <p>Reverted modifications for <strong>${(data.reverted || []).length}</strong> file(s):</p>
          <ul style="padding-left: 20px; font-size: 12px; margin: 6px 0;">${filesList}</ul>
          <p style="font-size: 11px; color: #94a3b8;">Chat history popped back to before the turn.</p>
        </div>
      `;
      loadFilesTree();
      loadWorkspaceDiff();
    } else {
      tempRow.querySelector('.bubble-text').innerHTML = `<p style="color: #f59e0b;">${escapeHtml(data.message || 'No changes to undo')}</p>`;
    }
  } catch (err) {
    tempRow.querySelector('.bubble-text').innerHTML = `<p style="color: #ef4444;">Error: ${escapeHtml(err.message)}</p>`;
  }
  updateContextStats();
}

async function runDoctorCommand() {
  const container = document.getElementById('chatMessages');
  const tempRow = document.createElement('div');
  tempRow.className = 'message-row message-assistant';
  tempRow.innerHTML = `<div class="bubble-body"><div class="bubble-text">🔍 Running Windows environment diagnostics...</div></div>`;
  container.appendChild(tempRow);
  container.scrollTop = container.scrollHeight;

  try {
    const res = await fetch('/api/doctor');
    const data = await res.json();
    const checks = (data.checks || []).map(c => {
      const icon = c.status === 'ok' ? '✅' : '❌';
      return `<div>${icon} <strong>${escapeHtml(c.name)}</strong>: <span style="font-family: monospace; font-size: 11px;">${escapeHtml(c.detail || c.error || '')}</span></div>`;
    }).join('');

    tempRow.querySelector('.bubble-text').innerHTML = `
      <div style="border-left: 3px solid #6366f1; padding-left: 10px;">
        <h4 style="color: #a5b4fc; margin: 0 0 6px 0;">🔍 Diagnostics Results</h4>
        <div style="display: flex; flex-direction: column; gap: 4px;">${checks}</div>
      </div>
    `;
  } catch (err) {
    tempRow.querySelector('.bubble-text').innerHTML = `<p style="color: #ef4444;">Doctor error: ${escapeHtml(err.message)}</p>`;
  }
}

async function runRepoMapCommand() {
  const container = document.getElementById('chatMessages');
  const tempRow = document.createElement('div');
  tempRow.className = 'message-row message-assistant';
  tempRow.innerHTML = `<div class="bubble-body"><div class="bubble-text">📂 Generating workspace repo map...</div></div>`;
  container.appendChild(tempRow);
  container.scrollTop = container.scrollHeight;

  try {
    const res = await fetch('/api/agents/repomap');
    const data = await res.json();
    tempRow.querySelector('.bubble-text').innerHTML = `
      <div style="border-left: 3px solid #6366f1; padding-left: 10px;">
        <h4 style="color: #a5b4fc; margin: 0 0 4px 0;">📂 Workspace Repo Map</h4>
        <p style="font-size: 11px; color: #94a3b8;">${escapeHtml(data.workspace)}</p>
        <pre style="max-height: 300px; overflow-y: auto;"><code>${escapeHtml(data.repomap)}</code></pre>
      </div>
    `;
  } catch (err) {
    tempRow.querySelector('.bubble-text').innerHTML = `<p style="color: #ef4444;">Repo Map error: ${escapeHtml(err.message)}</p>`;
  }
}

async function runCostStatsCommand() {
  try {
    const res = await fetch('/api/history/stats');
    const data = await res.json();
    appendAssistantNotification(`
📊 **Context Window & Cost Telemetry**

- **Estimated Tokens in History:** \`~${data.estimatedTokens.toLocaleString()}\`
- **Context Capacity:** \`${data.maxTokens.toLocaleString()}\` tokens
- **Context Window Used:** \`${data.percentUsed}%\`
- **Messages in Conversation:** \`${data.messageCount}\`
- **Can Undo Last Turn:** \`${data.canUndo ? 'Yes' : 'No'}\`
- **Last Modified Files:** ${data.lastModifiedFiles && data.lastModifiedFiles.length > 0 ? data.lastModifiedFiles.map(f => '`' + f + '`').join(', ') : '_None_'}
    `);
  } catch (err) {
    appendAssistantNotification(`Failed to fetch stats: ${err.message}`);
  }
}

function showHelpCommandCard() {
  appendAssistantNotification(`
💡 **Windows Harness Developer Commands & Best Practices**

| Command | Action |
|---|---|
| \`/init\` | Scan workspace tech stack & generate \`AGENTS.md\` project rulebook |
| \`/compact\` | Micro-compact older tool outputs to conserve context tokens |
| \`/undo\` | Roll back all file changes made in the last agent turn |
| \`/doctor\` | Run environment self-test (PowerShell, Node, Git, Python) |
| \`/plan\` | Toggle between **ACT MODE** and **PLAN MODE** (read-only plan) |
| \`/repomap\` | View interactive directory & file hierarchy tree |
| \`/cost\` | Show current conversation token usage and context percentage |
| \`/history\` | View & search saved chat sessions & historical conversations |
| \`/clear\` | Clear chat conversation history |
| \`/help\` | Display this help card |

**Keyboard Shortcuts & Features:**
- **\`@filename\`**: Type \`@\` in composer to autocomplete workspace files and reference them directly.
- **\`/\`**: Type \`/\` in composer to trigger the interactive slash commands popover.
- **\`Ctrl + Enter\`**: Send prompt immediately.
- **\`Ctrl + H\`**: View saved chat history & sessions list.
- **\`Ctrl + N\`**: Start a new chat session.
- **\`Ctrl + B\`**: Toggle Side-by-Side Agent & Browser split screen.
  `);
}

function handleSendPrompt() {
  const textarea = document.getElementById('composerInput');
  const text = textarea.value.trim();
  if (!text || isAgentRunning) return;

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
    if (cmd === '/compact') {
      appendUserMessage('/compact');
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
  document.getElementById('sendBtn').classList.add('hidden');
  document.getElementById('stopAgentBtn').classList.remove('hidden');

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
    ws.send(JSON.stringify({
      type: 'start_run',
      payload: {
        sessionId: currentSessionId,
        prompt: text,
        history: chatHistory,
        permissionMode: currentSettings.permissionMode,
        agentMode: currentSettings.agentMode,
        activeModel: currentSettings.activeModel
      }
    }));
  }
}

function handleStopAgent() {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'cancel_run' }));
  }
  setAgentDone();
}

function setAgentDone() {
  isAgentRunning = false;
  document.getElementById('sendBtn').classList.remove('hidden');
  document.getElementById('stopAgentBtn').classList.add('hidden');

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
}

// Chat UI Rendering & Helpers
function appendUserMessage(text) {
  const container = document.getElementById('chatMessages');
  const row = document.createElement('div');
  row.className = 'message-row message-user';
  row.innerHTML = `<div class="bubble-body">${escapeHtml(text)}</div>`;
  container.appendChild(row);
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
      return keys.map(k => {
        const val = typeof args[k] === 'object' ? JSON.stringify(args[k]) : String(args[k]);
        return `<span class="tool-param-pill"><strong>${escapeHtml(k)}:</strong> <span class="highlight-param">${escapeHtml(val)}</span></span>`;
      }).join(' ');
    }
  }
}

function formatToolOutputContent(name, result) {
  if (result === undefined || result === null) {
    return `<div class="tool-output-text"><em>(No output returned)</em></div>`;
  }

  // Handle explicit errors
  if (result && result.error) {
    return `<div class="tool-output-error">❌ ${escapeHtml(result.error)}</div>`;
  }

  // Plain string output
  if (typeof result === 'string') {
    return `<div class="tool-output-text">${escapeHtml(result)}</div>`;
  }

  // Specific tool output formatting
  if (name === 'powershell_execute') {
    const text = result.stdout || result.output || result.stderr || (result.exitCode === 0 ? 'Success (Exit Code 0)' : '');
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
      const summary = `Found ${result.matches.length} matches:\n` + result.matches.slice(0, 15).map(m => typeof m === 'string' ? m : (m.file || m.path || JSON.stringify(m))).join('\n') + (result.matches.length > 15 ? `\n...and ${result.matches.length - 15} more` : '');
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
    rowsHtml = `<div class="tool-result-box">` + keys.map(k => `<div class="tool-result-row"><span class="result-key">${escapeHtml(k)}:</span><span class="result-val">${escapeHtml(String(result[k]))}</span></div>`).join('') + `</div>`;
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

    const toolName = card.dataset.toolName || (card.querySelector('.tool-name-badge') ? card.querySelector('.tool-name-badge').textContent.replace(/^⚡\s*/, '').trim() : '');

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
    case 'agent_approval_needed':
      showApprovalBox(payload);
      break;
    case 'agent_question_needed':
      showQuestionBox(payload);
      break;
    case 'agent_run_finished':
      if (payload.sessionId && payload.sessionId !== currentSessionId) {
        console.warn('Discarding agent_run_finished for obsolete session:', payload.sessionId);
        break;
      }
      chatHistory = payload.messages || chatHistory;
      if (typeof audioEngine !== 'undefined' && audioEngine) audioEngine.playSuccess();
      setAgentDone();
      break;
    case 'cancelled':
      setAgentDone();
      break;
    case 'agent_error':
      if (typeof audioEngine !== 'undefined' && audioEngine) audioEngine.playError();
      appendAssistantText(`\n\n**Error:** ${payload.message}`);
      setAgentDone();
      break;
    case 'term_output':
      appendTerminalOutput(payload.data);
      break;
    case 'upstream_update_available':
      handleUpstreamAlert(payload);
      break;
  }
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
    optionsHtml = `<div style="display:flex; gap:6px; flex-wrap:wrap; margin:6px 0;">` +
      req.options.map(opt => `<button class="chip-btn btn-opt" data-ans="${escapeHtml(opt)}">${escapeHtml(opt)}</button>`).join('') +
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
  input.addEventListener('keydown', (e) => {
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
function setupFilesTab() {
  document.getElementById('refreshFilesBtn').onclick = loadFilesTree;
  document.getElementById('saveFileBtn').onclick = saveActiveFile;
}

let activeOpenFilePath = null;

async function loadFilesTree() {
  const list = document.getElementById('fileTreeList');
  list.innerHTML = '<div class="loading-spinner">Scanning directory...</div>';
  try {
    const res = await fetch('/api/files');
    const data = await res.json();
    if (!data.entries) {
      list.innerHTML = '<div style="padding:10px; color:var(--text-dim)">No files found</div>';
      return;
    }
    list.innerHTML = '';
    data.entries.forEach(item => {
      const el = document.createElement('div');
      el.className = 'file-item';
      const icon = item.type === 'directory' ? '📁' : '📄';
      el.innerHTML = `<span>${icon}</span> <span>${item.path}</span>`;
      if (item.type === 'file') {
        el.onclick = () => openFileInEditor(item.path);
      }
      list.appendChild(el);
    });
  } catch (err) {
    list.innerHTML = `<div style="color:var(--danger); padding:10px;">Error: ${err.message}</div>`;
  }
}

async function openFileInEditor(relPath) {
  activeOpenFilePath = relPath;
  document.getElementById('activeFilePath').textContent = relPath;
  const editor = document.getElementById('fileEditorContent');
  editor.value = 'Loading...';
  try {
    const res = await fetch(`/api/file?path=${encodeURIComponent(relPath)}`);
    const data = await res.json();
    editor.value = data.content || '';
    document.getElementById('saveFileBtn').disabled = false;
  } catch (err) {
    editor.value = `Failed to load file: ${err.message}`;
  }
}

async function saveActiveFile() {
  if (!activeOpenFilePath) return;
  const content = document.getElementById('fileEditorContent').value;
  try {
    const res = await fetch('/api/file', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: activeOpenFilePath, content })
    });
    const result = await res.json();
    if (result.success) {
      alert(`File saved successfully: ${activeOpenFilePath}`);
    } else {
      alert(`Save failed: ${result.error}`);
    }
  } catch (err) {
    alert(`Save error: ${err.message}`);
  }
}

// Workspace Diff Tab
function setupDiffTab() {
  document.getElementById('refreshDiffBtn').onclick = loadWorkspaceDiff;
}

async function loadWorkspaceDiff() {
  const viewer = document.getElementById('diffViewer');
  viewer.textContent = 'Loading diffs...';
  try {
    const res = await fetch('/api/diff');
    const data = await res.json();
    viewer.textContent = data.diff || 'Working tree clean. No changes detected.';
  } catch (err) {
    viewer.textContent = `Error loading diff: ${err.message}`;
  }
}

// Upstream Repo Synchronization Tab
function setupUpstreamSync() {
  document.getElementById('checkUpdatesBtn').onclick = checkUpstreamStatus;
  document.getElementById('syncNowBtn').onclick = syncUpstreamNow;
}

async function checkUpstreamStatus() {
  const statusEl = document.getElementById('upstreamStatusText');
  const dot = document.querySelector('.sync-dot');
  const localShaEl = document.getElementById('localShaText');
  const remoteShaEl = document.getElementById('remoteShaText');
  const badgeEl = document.getElementById('syncStatusBadge');
  const commitsList = document.getElementById('upstreamCommitsList');

  try {
    const res = await fetch('/api/upstream/status');
    const data = await res.json();

    localShaEl.textContent = data.localShortSha || 'Unknown';
    remoteShaEl.textContent = data.latestRemoteShortSha || 'Unknown';

    if (data.hasUpdate) {
      dot.className = 'sync-dot update-available';
      statusEl.textContent = `Update available (${data.commitsBehind} behind)`;
      badgeEl.innerHTML = `<span style="color:var(--warning)">⚠️ Update Available</span>`;
      document.getElementById('updateBadge').classList.remove('hidden');
    } else {
      dot.className = 'sync-dot';
      statusEl.textContent = 'Repo: Up to date';
      badgeEl.innerHTML = `<span style="color:var(--success)">✓ Up to Date</span>`;
      document.getElementById('updateBadge').classList.add('hidden');
    }

    if (data.recentCommits && commitsList) {
      commitsList.innerHTML = '';
      data.recentCommits.forEach(c => {
        const row = document.createElement('div');
        row.className = 'commit-row';
        row.innerHTML = `
          <div class="commit-left">
            <span class="commit-sha">${c.shortSha}</span>
            <span style="font-weight:500;">${escapeHtml(c.title)}</span>
          </div>
          <span style="color:var(--text-dim); font-size:11px;">${new Date(c.date).toLocaleDateString()} by ${escapeHtml(c.author)}</span>
        `;
        commitsList.appendChild(row);
      });
    }
  } catch (err) {
    console.error('Failed to check upstream:', err);
  }
}

async function syncUpstreamNow() {
  const btn = document.getElementById('syncNowBtn');
  btn.textContent = 'Syncing...';
  btn.disabled = true;
  try {
    const res = await fetch('/api/upstream/sync', { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      alert(`Upstream synchronized successfully!\nUpdated to commit ${data.updatedSha?.substring(0, 7)}`);
      await checkUpstreamStatus();
    } else {
      alert(`Sync failed: ${data.error}`);
    }
  } catch (err) {
    alert(`Sync error: ${err.message}`);
  } finally {
    btn.textContent = 'Sync Upstream Now';
    btn.disabled = false;
  }
}

function handleUpstreamAlert(status) {
  checkUpstreamStatus();
}

// Doctor Self-Diagnostics Tab
function setupDoctor() {
  document.getElementById('runDoctorBtn').onclick = runDoctorDiagnostics;
}

async function runDoctorDiagnostics() {
  const out = document.getElementById('doctorResults');
  out.innerHTML = '<div class="loading-spinner">Running diagnostic checks...</div>';
  try {
    const res = await fetch('/api/doctor');
    const data = await res.json();
    const checks = data.checks || {};
    let html = `<table style="width:100%; border-collapse:collapse; margin-top:12px;">
      <tr style="border-bottom:1px solid var(--border-color); text-align:left; color:var(--text-muted); font-size:12px;">
        <th style="padding:8px;">Component</th>
        <th style="padding:8px;">Status</th>
        <th style="padding:8px;">Details</th>
      </tr>`;

    for (const key of Object.keys(checks)) {
      const c = checks[key];
      const isOk = c.status === 'OK' || c.exists;
      html += `
        <tr style="border-bottom:1px solid var(--border-color); font-size:13px;">
          <td style="padding:8px; font-weight:600; text-transform:capitalize;">${key}</td>
          <td style="padding:8px; color:${isOk ? 'var(--success)' : 'var(--danger)'};">${isOk ? '✓ PASS' : '✗ ' + (c.status || 'FAIL')}</td>
          <td style="padding:8px; font-family:var(--font-mono); font-size:12px; color:var(--text-muted);">${c.version || c.path || c.error || ''}</td>
        </tr>
      `;
    }
    html += `</table>`;
    out.innerHTML = html;
  } catch (err) {
    out.innerHTML = `<div style="color:var(--danger)">Doctor execution failed: ${err.message}</div>`;
  }
}

// Settings Modal & Persistence
let modalDraftSettings = null;
let currentModalProviderId = null;

function isCustomProvider(provId) {
  if (!provId) return false;
  if (provId === 'custom' || provId.startsWith('custom_') || provId.startsWith('custom-')) return true;
  const prov = (modalDraftSettings?.providers || currentSettings.providers)?.[provId];
  if (prov) {
    if (prov.isCustom) return true;
    const builtinIds = ['harness', 'kilo', 'openrouter', 'pollinations', 'ollama', 'lmstudio', 'groq', 'deepseek', 'openai', 'anthropic', 'gemini'];
    if (prov.type === 'OPENAI_COMPAT' && !builtinIds.includes(provId)) return true;
  }
  return false;
}

function renderProviderSelectOptions(selectedProvId) {
  const optgroup = document.getElementById('settingCustomOptgroup');
  if (!optgroup) return;
  const providers = modalDraftSettings?.providers || currentSettings.providers || {};
  const customEntries = Object.entries(providers).filter(([id, p]) => isCustomProvider(id) || id === 'custom');

  if (customEntries.length === 0) {
    customEntries.push(['custom', { name: 'Custom OpenAI-Compatible Provider', isCustom: true }]);
  }

  optgroup.innerHTML = '';
  customEntries.forEach(([id, p]) => {
    const opt = document.createElement('option');
    opt.value = id;
    const displayName = p.name ? `⚙️ ${p.name}` : `⚙️ Custom Provider (${id})`;
    opt.textContent = displayName;
    if (id === selectedProvId) opt.selected = true;
    optgroup.appendChild(opt);
  });

  const select = document.getElementById('settingProviderSelect');
  if (select && selectedProvId) {
    select.value = selectedProvId;
  }
}

function flushModalFormToCurrentProvider(provId) {
  if (!provId || !modalDraftSettings || !modalDraftSettings.providers) return;
  if (!modalDraftSettings.providers[provId]) {
    modalDraftSettings.providers[provId] = {};
  }
  const prov = modalDraftSettings.providers[provId];

  const model = document.getElementById('settingModelInput')?.value.trim() || '';
  const apiKey = document.getElementById('settingApiKeyInput')?.value.trim() || '';
  const baseUrl = document.getElementById('settingBaseUrlInput')?.value.trim() || '';
  const headersRaw = document.getElementById('settingCustomHeadersInput')?.value.trim() || '';
  let customHeaders = headersRaw;
  if (headersRaw) {
    try {
      customHeaders = JSON.parse(headersRaw);
    } catch (e) {
      customHeaders = headersRaw;
    }
  }

  prov.apiKey = apiKey;
  prov.baseUrl = baseUrl;
  prov.defaultModel = model;
  prov.customHeaders = customHeaders;

  if (isCustomProvider(provId)) {
    const nameInput = document.getElementById('settingProviderNameInput');
    if (nameInput && nameInput.value.trim()) {
      prov.name = nameInput.value.trim();
    }
    prov.isCustom = true;
    prov.type = 'OPENAI_COMPAT';

    // Preserve discovered models from preset select
    const presetSelect = document.getElementById('settingModelPresetSelect');
    if (presetSelect && presetSelect.options.length > 0) {
      const liveDiscovered = Array.from(presetSelect.options)
        .filter(o => o.value && !o.value.startsWith('--') && !o.value.startsWith('⚠️'))
        .map(o => ({ id: o.value, name: o.textContent.split(' · ')[0] || o.value, note: 'Custom' }));
      if (liveDiscovered.length > 0) {
        prov.models = liveDiscovered;
      }
    }
  }
}

function setupSettingsModal() {
  document.getElementById('openSettingsBtn').onclick = openSettingsModal;
  document.getElementById('closeSettingsBtn').onclick = closeSettingsModal;
  document.getElementById('cancelSettingsBtn').onclick = closeSettingsModal;
  document.getElementById('saveSettingsBtn').onclick = saveSettings;

  // Add Custom Provider Button
  const addBtn = document.getElementById('btnAddCustomProvider');
  if (addBtn) {
    addBtn.onclick = () => {
      // 1. Flush active provider form values so nothing is lost!
      flushModalFormToCurrentProvider(currentModalProviderId);

      // 2. Determine default name
      const customCount = Object.keys(modalDraftSettings?.providers || {}).filter(k => isCustomProvider(k)).length;
      const defaultName = `Custom Provider ${customCount + 1}`;
      const name = prompt('Enter a display name for the new custom provider:', defaultName);
      if (name === null) return; // User cancelled
      const finalName = name.trim() || defaultName;

      // 3. Generate unique provider id
      const newId = 'custom_' + Date.now();

      // 4. Register new provider
      modalDraftSettings.providers[newId] = {
        id: newId,
        name: finalName,
        type: 'OPENAI_COMPAT',
        baseUrl: '',
        apiKey: '',
        defaultModel: '',
        customHeaders: '',
        models: [],
        isCustom: true
      };

      // 5. Update UI
      currentModalProviderId = newId;
      renderProviderSelectOptions(newId);
      updateProviderFormFields(newId);

      const fetchBtn = document.getElementById('btnFetchFreeCatalog');
      if (fetchBtn) fetchBtn.textContent = '⚡ Refresh Models';

      // 6. Focus base URL input
      const baseUrlInput = document.getElementById('settingBaseUrlInput');
      if (baseUrlInput) baseUrlInput.focus();
    };
  }

  // Delete Custom Provider Button
  const deleteBtn = document.getElementById('btnDeleteCustomProvider');
  if (deleteBtn) {
    deleteBtn.onclick = () => {
      const provId = currentModalProviderId || document.getElementById('settingProviderSelect')?.value;
      if (!isCustomProvider(provId)) return;
      const prov = modalDraftSettings?.providers?.[provId];
      const provName = prov?.name || provId;

      const customKeys = Object.keys(modalDraftSettings?.providers || {}).filter(k => isCustomProvider(k));
      if (customKeys.length <= 1) {
        if (!confirm(`Reset custom provider "${provName}"?`)) return;
        prov.baseUrl = '';
        prov.apiKey = '';
        prov.defaultModel = '';
        prov.customHeaders = '';
        prov.models = [];
        updateProviderFormFields(provId);
        return;
      }

      if (!confirm(`Are you sure you want to delete custom provider "${provName}"?`)) {
        return;
      }

      if (!modalDraftSettings.deletedProviders) modalDraftSettings.deletedProviders = [];
      modalDraftSettings.deletedProviders.push(provId);
      delete modalDraftSettings.providers[provId];

      const remainingCustom = Object.keys(modalDraftSettings.providers).filter(k => isCustomProvider(k));
      const nextProvId = remainingCustom.length > 0 ? remainingCustom[0] : 'harness';

      currentModalProviderId = nextProvId;
      renderProviderSelectOptions(nextProvId);
      document.getElementById('settingProviderSelect').value = nextProvId;
      updateProviderFormFields(nextProvId);

      const fetchBtn = document.getElementById('btnFetchFreeCatalog');
      if (fetchBtn) {
        fetchBtn.textContent = isCustomProvider(nextProvId) ? '⚡ Refresh Models' : '⚡ Fetch Live Free Catalog';
      }
    };
  }

  // Provider display name input live sync
  const nameInput = document.getElementById('settingProviderNameInput');
  if (nameInput) {
    nameInput.addEventListener('input', (e) => {
      const provId = currentModalProviderId || document.getElementById('settingProviderSelect')?.value;
      if (isCustomProvider(provId)) {
        const val = e.target.value.trim() || 'Custom Provider';
        if (modalDraftSettings?.providers?.[provId]) {
          modalDraftSettings.providers[provId].name = e.target.value;
        }
        const opt = document.querySelector(`#settingCustomOptgroup option[value="${provId}"]`);
        if (opt) {
          opt.textContent = `⚙️ ${val}`;
        }
      }
    });
  }

  document.getElementById('settingProviderSelect').onchange = (e) => {
    const newProvId = e.target.value;
    // Flush current provider form inputs so nothing is lost!
    flushModalFormToCurrentProvider(currentModalProviderId);

    currentModalProviderId = newProvId;
    updateProviderFormFields(newProvId);
    const fetchBtn = document.getElementById('btnFetchFreeCatalog');
    if (fetchBtn) {
      fetchBtn.textContent = isCustomProvider(newProvId) ? '⚡ Refresh Models' : '⚡ Fetch Live Free Catalog';
    }
  };

  const apiKeyInput = document.getElementById('settingApiKeyInput');
  if (apiKeyInput) {
    let debounceTimer = null;
    const onKeyUpdated = () => {
      const provId = document.getElementById('settingProviderSelect')?.value;
      if (isCustomProvider(provId)) {
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          refreshCustomModels(provId);
        }, 500);
      }
    };
    apiKeyInput.addEventListener('input', onKeyUpdated);
    apiKeyInput.addEventListener('change', onKeyUpdated);
    apiKeyInput.addEventListener('paste', () => setTimeout(onKeyUpdated, 50));
  }

  const baseUrlInput = document.getElementById('settingBaseUrlInput');
  if (baseUrlInput) {
    baseUrlInput.addEventListener('change', () => {
      const provId = document.getElementById('settingProviderSelect')?.value;
      if (isCustomProvider(provId)) {
        refreshCustomModels(provId);
      }
    });
  }

  const presetSelect = document.getElementById('settingModelPresetSelect');
  if (presetSelect) {
    presetSelect.onchange = (e) => {
      if (e.target.value && !e.target.value.startsWith('--')) {
        document.getElementById('settingModelInput').value = e.target.value;
      }
    };
  }

  const fetchBtn = document.getElementById('btnFetchFreeCatalog');
  if (fetchBtn) {
    fetchBtn.onclick = async () => {
      const provId = document.getElementById('settingProviderSelect').value;
      if (isCustomProvider(provId)) {
        return refreshCustomModels(provId);
      }
      fetchBtn.textContent = '⏳ Querying Catalog...';
      try {
        const res = await fetch(`/api/providers/catalog?provider=${provId}`);
        const data = await res.json();
        if (data && data.models && data.models.length > 0) {
          populateModelPresets(data.models, document.getElementById('settingModelInput').value);
          fetchBtn.textContent = `✓ Fetched ${data.models.length} Models`;
        } else {
          fetchBtn.textContent = 'No Models Found';
        }
      } catch (err) {
        fetchBtn.textContent = 'Fetch Failed';
      } finally {
        setTimeout(() => {
          fetchBtn.textContent = '⚡ Fetch Live Free Catalog';
        }, 3000);
      }
    };
  }
}

async function refreshCustomModels(targetProvId) {
  const provId = targetProvId || currentModalProviderId || document.getElementById('settingProviderSelect')?.value;
  if (!isCustomProvider(provId)) return;

  const apiKey = document.getElementById('settingApiKeyInput')?.value.trim() || '';
  const baseUrl = document.getElementById('settingBaseUrlInput')?.value.trim() || '';
  const headersRaw = document.getElementById('settingCustomHeadersInput')?.value.trim() || '';
  const fetchBtn = document.getElementById('btnFetchFreeCatalog');
  const presetSelect = document.getElementById('settingModelPresetSelect');
  const modelInput = document.getElementById('settingModelInput');
  const hint = document.getElementById('settingModelHint');

  if (!apiKey && !baseUrl) {
    if (presetSelect) {
      presetSelect.innerHTML = '<option value="">-- Enter API Key to discover models --</option>';
    }
    if (fetchBtn) fetchBtn.textContent = '⚡ Refresh Models';
    return;
  }

  if (fetchBtn) fetchBtn.textContent = '⏳ Querying Models...';
  if (presetSelect && presetSelect.options.length <= 1) {
    presetSelect.innerHTML = '<option value="">⏳ Fetching models for entered key...</option>';
  }

  try {
    let res = await fetch('/api/providers/catalog', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: provId,
        apiKey,
        baseUrl,
        customHeaders: headersRaw
      })
    }).catch(() => null);

    if (!res || !res.ok) {
      const q = new URLSearchParams({
        provider: provId,
        apiKey,
        baseUrl,
        customHeaders: headersRaw
      });
      res = await fetch(`/api/providers/catalog?${q.toString()}`);
    }
    const data = await res.json();

    if (data.models && data.models.length > 0) {
      populateModelPresets(data.models, modelInput.value);
      if (!modelInput.value || !data.models.some(m => m.id === modelInput.value)) {
        modelInput.value = data.models[0].id;
        if (presetSelect) presetSelect.value = data.models[0].id;
      }
      if (modalDraftSettings?.providers?.[provId]) {
        modalDraftSettings.providers[provId].models = data.models;
        modalDraftSettings.providers[provId].defaultModel = modelInput.value;
      }
      if (fetchBtn) fetchBtn.textContent = `✓ Fetched ${data.models.length} Models`;
      if (hint) hint.textContent = `✓ Discovered ${data.models.length} live models for your API key.`;
    } else if (data.error) {
      if (fetchBtn) fetchBtn.textContent = '⚠️ Check API Key';
      if (presetSelect) presetSelect.innerHTML = `<option value="">⚠️ ${escapeHtml(data.error)}</option>`;
      if (hint) hint.textContent = data.error;
    } else {
      if (fetchBtn) fetchBtn.textContent = 'No Models Found';
      if (presetSelect) presetSelect.innerHTML = '<option value="">-- No models returned for this key/URL --</option>';
      if (hint) hint.textContent = 'Endpoint reachable but returned 0 models. You can type a model name manually.';
    }
  } catch (err) {
    if (fetchBtn) fetchBtn.textContent = 'Connection Failed';
    if (presetSelect) presetSelect.innerHTML = '<option value="">-- Connection Failed --</option>';
    if (hint) hint.textContent = `Connection error: ${err.message}`;
  } finally {
    setTimeout(() => {
      const currentProv = document.getElementById('settingProviderSelect')?.value;
      if (fetchBtn) fetchBtn.textContent = isCustomProvider(currentProv) ? '⚡ Refresh Models' : '⚡ Fetch Live Free Catalog';
    }, 3500);
  }
}

function updateProviderFormFields(provId) {
  const prov = (modalDraftSettings?.providers || currentSettings.providers)?.[provId];
  const modelInput = document.getElementById('settingModelInput');
  const baseUrlInput = document.getElementById('settingBaseUrlInput');
  const apiKeyInput = document.getElementById('settingApiKeyInput');
  const headersInput = document.getElementById('settingCustomHeadersInput');
  const presetSelect = document.getElementById('settingModelPresetSelect');
  const hint = document.getElementById('settingModelHint');
  const nameGroup = document.getElementById('settingProviderNameGroup');
  const nameInput = document.getElementById('settingProviderNameInput');
  const deleteBtn = document.getElementById('btnDeleteCustomProvider');

  const custom = isCustomProvider(provId);

  if (nameGroup) {
    if (custom) {
      nameGroup.classList.remove('hidden');
      if (nameInput) nameInput.value = prov?.name || '';
    } else {
      nameGroup.classList.add('hidden');
    }
  }

  if (deleteBtn) {
    if (custom) {
      deleteBtn.classList.remove('hidden');
    } else {
      deleteBtn.classList.add('hidden');
    }
  }

  if (prov) {
    modelInput.value = prov.defaultModel || '';
    baseUrlInput.value = prov.baseUrl || '';
    apiKeyInput.value = prov.apiKey || '';
    if (headersInput) {
      headersInput.value = typeof prov.customHeaders === 'object' && prov.customHeaders !== null
        ? JSON.stringify(prov.customHeaders)
        : (prov.customHeaders || '');
    }

    if (custom) {
      // Strictly no preloaded dummy LLMs or default harness models
      const defaultHarnessIds = new Set([
        'kilo-auto/free', 'openai-fast', 'deepseek/deepseek-chat', 'deepseek/deepseek-r1',
        'qwen/qwen-2.5-coder-32b-instruct', 'meta-llama/llama-3.3-70b-instruct', 'custom-model'
      ]);
      const validModels = (prov.models || []).filter(m => m.id && !defaultHarnessIds.has(m.id));
      if (validModels.length > 0) {
        populateModelPresets(validModels, prov.defaultModel);
      } else {
        if (presetSelect) presetSelect.innerHTML = '<option value="">-- Enter API Key to discover models --</option>';
        if (!apiKeyInput.value.trim() && !baseUrlInput.value.trim()) {
          modelInput.value = '';
        }
      }
      if (hint) {
        hint.textContent = 'Models refresh automatically once you enter your API key or endpoint.';
      }
      if (apiKeyInput.value.trim() || baseUrlInput.value.trim()) {
        refreshCustomModels(provId);
      }
    } else {
      populateModelPresets(prov.models || [], prov.defaultModel);
      if (hint) {
        hint.textContent = 'Select from catalog presets or type any custom model ID supported by the provider.';
      }
    }
  }

  const customHeadersGroup = document.getElementById('settingCustomHeadersGroup');
  if (customHeadersGroup) {
    if (custom || (prov && prov.customHeaders)) {
      customHeadersGroup.classList.remove('hidden');
    } else {
      customHeadersGroup.classList.add('hidden');
    }
  }
}

function populateModelPresets(models, currentModel) {
  const select = document.getElementById('settingModelPresetSelect');
  if (!select) return;
  const isCustom = isCustomProvider(document.getElementById('settingProviderSelect')?.value);
  const defaultHarnessIds = new Set([
    'kilo-auto/free', 'openai-fast', 'deepseek/deepseek-chat', 'deepseek/deepseek-r1',
    'qwen/qwen-2.5-coder-32b-instruct', 'meta-llama/llama-3.3-70b-instruct', 'custom-model'
  ]);
  const filtered = (models || []).filter(m => m.id && (!isCustom || !defaultHarnessIds.has(m.id)));
  if (filtered.length === 0) {
    select.innerHTML = '<option value="">-- Enter API Key to discover models --</option>';
    return;
  }
  select.innerHTML = '<option value="">-- Choose from Discovered Models --</option>';
  filtered.forEach(m => {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = `${m.name || m.id}${m.note ? ` · ${m.note}` : ''}`;
    if (m.id === currentModel) opt.selected = true;
    select.appendChild(opt);
  });
}

async function loadSettings() {
  try {
    const res = await fetch('/api/settings');
    currentSettings = await res.json();

    // Query active workspace to ensure synchronization
    try {
      const wsRes = await fetch('/api/workspaces');
      const wsData = await wsRes.json();
      if (wsData && wsData.current) {
        currentSettings.currentWorkspace = wsData.current;
      }
    } catch (e) {}

    applySettingsToUI();
  } catch (err) {
    console.error('Failed to load settings:', err);
  }
}

function applySettingsToUI() {
  updateWorkingFolderIndicators(currentSettings.currentWorkspace || 'D:\\Windows Harness');
  document.getElementById('agentModeText').textContent = currentSettings.agentMode || 'ACT';
  document.getElementById('permissionModeText').textContent = formatPermissionLabel(currentSettings.permissionMode);
  document.getElementById('currentModelText').textContent = currentSettings.activeModel || 'kilo-auto/free';

  const pickerBtn = document.getElementById('modelPickerBtn');
  if (pickerBtn) {
    const activeProv = currentSettings.providers?.[currentSettings.activeProvider];
    const provName = activeProv?.name || currentSettings.activeProvider || 'Harness';
    pickerBtn.title = `Active: ${provName} · ${currentSettings.activeModel || 'default'} (Click to Configure)`;
  }

  const modeLabel = document.getElementById('composerModeLabel');
  const modeBtn = document.getElementById('composerModeToggleBtn');
  if (modeLabel && modeBtn) {
    const isPlan = currentSettings.agentMode === 'PLAN';
    modeLabel.textContent = isPlan ? 'PLAN MODE' : 'ACT MODE';
    if (isPlan) modeBtn.classList.add('plan-mode');
    else modeBtn.classList.remove('plan-mode');
  }
}

function updateWorkingFolderIndicators(folderPath) {
  if (!folderPath) return;
  const currentWorkspaceEl = document.getElementById('currentWorkspaceText');
  if (currentWorkspaceEl) currentWorkspaceEl.textContent = folderPath;
  const modalActiveFolderEl = document.getElementById('modalActiveFolder');
  if (modalActiveFolderEl) modalActiveFolderEl.textContent = folderPath;
  const welcomeFolderTextEl = document.getElementById('welcomeFolderText');
  if (welcomeFolderTextEl) welcomeFolderTextEl.textContent = folderPath;
  const composerFolderTextEl = document.getElementById('composerFolderText');
  if (composerFolderTextEl) composerFolderTextEl.textContent = folderPath;
}

function formatPermissionLabel(mode) {
  switch (mode) {
    case 'CONFIRM_ALL': return 'Confirm All';
    case 'CONFIRM_RISKY': return 'Confirm Risky';
    case 'FULL_ACCESS': return 'Full Access';
    case 'FULL_AUTO':
    default: return 'Full Auto';
  }
}

function openSettingsModal() {
  document.getElementById('settingsModal').classList.remove('hidden');

  modalDraftSettings = JSON.parse(JSON.stringify(currentSettings));
  if (!modalDraftSettings.providers) modalDraftSettings.providers = {};
  if (!modalDraftSettings.deletedProviders) modalDraftSettings.deletedProviders = [];

  const provId = modalDraftSettings.activeProvider || 'harness';
  currentModalProviderId = provId;

  renderProviderSelectOptions(provId);
  document.getElementById('settingProviderSelect').value = provId;
  updateProviderFormFields(provId);

  const fetchBtn = document.getElementById('btnFetchFreeCatalog');
  if (fetchBtn) {
    fetchBtn.textContent = isCustomProvider(provId) ? '⚡ Refresh Models' : '⚡ Fetch Live Free Catalog';
  }

  document.getElementById('settingPermissionSelect').value = modalDraftSettings.permissionMode || 'FULL_AUTO';
  document.getElementById('settingAutoUpdate').checked = modalDraftSettings.autoUpdateEnabled !== false;
}

function closeSettingsModal() {
  document.getElementById('settingsModal').classList.add('hidden');
  modalDraftSettings = null;
  currentModalProviderId = null;
}

async function saveSettings() {
  const provId = document.getElementById('settingProviderSelect').value;

  // Flush current form fields to active provider in draft
  flushModalFormToCurrentProvider(provId);

  const model = document.getElementById('settingModelInput').value.trim();
  const permissionMode = document.getElementById('settingPermissionSelect').value;
  const autoUpdate = document.getElementById('settingAutoUpdate').checked;

  const mergedProviders = {
    ...currentSettings.providers,
    ...(modalDraftSettings?.providers || {})
  };

  if (Array.isArray(modalDraftSettings?.deletedProviders)) {
    for (const delId of modalDraftSettings.deletedProviders) {
      delete mergedProviders[delId];
    }
  }

  const updated = {
    ...currentSettings,
    activeProvider: provId,
    activeModel: model,
    permissionMode,
    autoUpdateEnabled: autoUpdate,
    providers: mergedProviders,
    deletedProviders: modalDraftSettings?.deletedProviders || []
  };

  try {
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updated)
    });
    currentSettings = await res.json();
    applySettingsToUI();
    closeSettingsModal();
  } catch (err) {
    alert(`Failed to save settings: ${err.message}`);
  }
}

function toggleAgentMode() {
  const newMode = currentSettings.agentMode === 'ACT' ? 'PLAN' : 'ACT';
  currentSettings.agentMode = newMode;
  document.getElementById('agentModeText').textContent = newMode;

  const modeLabel = document.getElementById('composerModeLabel');
  const modeBtn = document.getElementById('composerModeToggleBtn');
  if (modeLabel && modeBtn) {
    const isPlan = newMode === 'PLAN';
    modeLabel.textContent = isPlan ? 'PLAN MODE' : 'ACT MODE';
    if (isPlan) modeBtn.classList.add('plan-mode');
    else modeBtn.classList.remove('plan-mode');
  }

  fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ agentMode: newMode })
  });
}

function cyclePermissionMode() {
  const modes = ['FULL_AUTO', 'CONFIRM_RISKY', 'CONFIRM_ALL', 'FULL_ACCESS'];
  const curIdx = modes.indexOf(currentSettings.permissionMode || 'FULL_AUTO');
  const nextMode = modes[(curIdx + 1) % modes.length];
  currentSettings.permissionMode = nextMode;
  document.getElementById('permissionModeText').textContent = formatPermissionLabel(nextMode);
  fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ permissionMode: nextMode })
  });
}

// Project & Workspace Manager
let currentExplorerPath = 'D:\\';
let selectedExplorerFolder = null;

function setupWorkspaceModal() {
  const modal = document.getElementById('projectModal');
  const closeBtn = document.getElementById('closeProjectModalBtn');
  const cancelBtn = document.getElementById('cancelProjectModalBtn');
  const btnCreate = document.getElementById('btnCreateProject');
  const btnSelectFolder = document.getElementById('btnSelectExplorerFolder');
  const btnUp = document.getElementById('btnExplorerUp');
  const btnRefresh = document.getElementById('btnExplorerRefresh');
  const btnNewFolder = document.getElementById('btnExplorerNewFolder');
  const btnNative = document.getElementById('btnNativePicker');
  const btnGitClone = document.getElementById('btnGitClone');
  const cloneUrlInput = document.getElementById('gitCloneUrlInput');
  const cloneDestInput = document.getElementById('gitCloneDestInput');
  const btnBrowseCloneDest = document.getElementById('btnBrowseCloneDest');
  const btnBrowseCreateDest = document.getElementById('btnBrowseCreateDest');

  closeBtn.addEventListener('click', closeProjectModal);
  cancelBtn.addEventListener('click', closeProjectModal);

  // Subtab switcher
  const subtabs = modal.querySelectorAll('.ws-subtab');
  subtabs.forEach(tab => {
    tab.addEventListener('click', () => {
      subtabs.forEach(t => t.classList.remove('active'));
      modal.querySelectorAll('.wstab-content').forEach(c => c.classList.add('hidden'));
      tab.classList.add('active');
      const target = document.getElementById(`wstab-${tab.dataset.wstab}`);
      if (target) target.classList.remove('hidden');

      if (tab.dataset.wstab === 'explorer') {
        loadExplorerDirs(currentSettings.currentWorkspace || currentExplorerPath);
      } else if (tab.dataset.wstab === 'recent') {
        loadRecentWorkspaces();
      }
    });
  });

  // Explorer View Handlers
  if (btnUp) btnUp.addEventListener('click', () => {
    if (currentExplorerPath) {
      const parent = currentExplorerPath.split(/[\\/]/).slice(0, -1).join('\\');
      loadExplorerDirs(parent || currentExplorerPath);
    }
  });

  if (btnRefresh) btnRefresh.addEventListener('click', () => {
    loadExplorerDirs(currentExplorerPath);
  });

  if (btnNewFolder) btnNewFolder.addEventListener('click', handleExplorerNewFolder);

  if (btnNative) btnNative.addEventListener('click', handleNativeFolderPicker);

  if (btnSelectFolder) btnSelectFolder.addEventListener('click', () => {
    const target = selectedExplorerFolder || currentExplorerPath;
    if (target) switchWorkspaceTo(target);
  });

  // Browse buttons in other tabs
  if (btnBrowseCloneDest) btnBrowseCloneDest.addEventListener('click', async () => {
    const picked = await openNativeOrExplorerPicker();
    if (picked) cloneDestInput.value = picked;
  });

  if (btnBrowseCreateDest) btnBrowseCreateDest.addEventListener('click', async () => {
    const picked = await openNativeOrExplorerPicker();
    if (picked) document.getElementById('newProjectPathInput').value = picked;
  });

  // GitHub Clone URL auto-fill destination
  if (cloneUrlInput) {
    cloneUrlInput.addEventListener('input', () => {
      const url = cloneUrlInput.value.trim();
      if (url && !cloneDestInput.value) {
        const repoName = url.split('/').pop().replace(/\.git$/i, '') || 'my-project';
        const parentDir = currentSettings.currentWorkspace ? currentSettings.currentWorkspace.split(/[\\/]/).slice(0, -1).join('\\') : 'D:\\Projects';
        cloneDestInput.value = `${parentDir}\\${repoName}`;
      }
    });
  }

  if (btnGitClone) btnGitClone.addEventListener('click', handleGitClone);

  // Action handlers for Create
  btnCreate.addEventListener('click', handleCreateProject);
}

function openProjectModal(activeSubtab = 'explorer') {
  const modal = document.getElementById('projectModal');
  modal.classList.remove('hidden');
  updateWorkingFolderIndicators(currentSettings.currentWorkspace);

  // Activate chosen subtab
  const tabBtn = modal.querySelector(`.ws-subtab[data-wstab="${activeSubtab}"]`);
  if (tabBtn) tabBtn.click();
}

function closeProjectModal() {
  document.getElementById('projectModal').classList.add('hidden');
}

// Visual Directory Explorer Loader
async function loadExplorerDirs(targetPath) {
  const view = document.getElementById('explorerFoldersView');
  const pathInput = document.getElementById('explorerCurrentPathInput');
  const drivesContainer = document.getElementById('explorerDrivesList');

  view.innerHTML = '<p class="empty-hint">Loading directories...</p>';

  try {
    const url = targetPath ? `/api/fs/dirs?path=${encodeURIComponent(targetPath)}` : '/api/fs/dirs';
    const res = await fetch(url);
    const data = await res.json();

    if (data.error) {
      view.innerHTML = `<p class="empty-hint" style="color: #ef4444;">Error: ${escapeHtml(data.error)}</p>`;
      return;
    }

    currentExplorerPath = data.current;
    selectedExplorerFolder = null;
    pathInput.value = data.current;

    // Render Drive Buttons
    if (data.drives && data.drives.length > 0 && drivesContainer) {
      drivesContainer.innerHTML = '';
      data.drives.forEach(drv => {
        const btn = document.createElement('button');
        btn.className = `drive-btn ${data.current.toLowerCase().startsWith(drv.path.toLowerCase()) ? 'active' : ''}`;
        btn.textContent = drv.path;
        btn.title = drv.label;
        btn.addEventListener('click', () => loadExplorerDirs(drv.path));
        drivesContainer.appendChild(btn);
      });
    }

    // Render Subdirectories
    view.innerHTML = '';
    if (!data.dirs || data.dirs.length === 0) {
      view.innerHTML = '<p class="empty-hint">No subfolders found in this directory. Click "Select & Open This Folder" to choose it.</p>';
      return;
    }

    data.dirs.forEach(d => {
      const item = document.createElement('div');
      item.className = 'explorer-folder-item';
      item.innerHTML = `
        <svg class="explorer-folder-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
        </svg>
        <span class="explorer-folder-name" title="${escapeHtml(d.name)}">${escapeHtml(d.name)}</span>
      `;

      // Single click selects
      item.addEventListener('click', () => {
        view.querySelectorAll('.explorer-folder-item').forEach(el => el.classList.remove('selected'));
        item.classList.add('selected');
        selectedExplorerFolder = d.fullPath;
        pathInput.value = d.fullPath;
      });

      // Double click drills inside
      item.addEventListener('dblclick', () => {
        loadExplorerDirs(d.fullPath);
      });

      view.appendChild(item);
    });

  } catch (err) {
    view.innerHTML = `<p class="empty-hint">Failed to load folders: ${escapeHtml(err.message)}</p>`;
  }
}

async function handleExplorerNewFolder() {
  const name = prompt(`Enter name for new folder inside ${currentExplorerPath}:`);
  if (!name || !name.trim()) return;

  try {
    const res = await fetch('/api/fs/mkdir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parentPath: currentExplorerPath, folderName: name.trim() })
    });
    const data = await res.json();
    if (data.success) {
      await loadExplorerDirs(data.path);
    } else {
      alert(`Could not create folder: ${data.error}`);
    }
  } catch (err) {
    alert(`Error creating folder: ${err.message}`);
  }
}

async function handleNativeFolderPicker() {
  try {
    const res = await fetch('/api/fs/pick-folder', { method: 'POST' });
    const data = await res.json();
    if (data.success && data.path) {
      await loadExplorerDirs(data.path);
      selectedExplorerFolder = data.path;
    }
  } catch (err) {
    alert(`Could not open Windows folder dialog: ${err.message}`);
  }
}

async function openNativeOrExplorerPicker() {
  try {
    const res = await fetch('/api/fs/pick-folder', { method: 'POST' });
    const data = await res.json();
    if (data.success && data.path) {
      return data.path;
    }
  } catch (e) {}
  return prompt('Enter or paste folder path:', currentSettings.currentWorkspace);
}

// GitHub Clone Action
async function handleGitClone() {
  const urlInput = document.getElementById('gitCloneUrlInput');
  const destInput = document.getElementById('gitCloneDestInput');
  const statusBox = document.getElementById('gitCloneStatus');
  const btnClone = document.getElementById('btnGitClone');

  const repoUrl = urlInput.value.trim();
  if (!repoUrl) {
    alert('Please enter a GitHub repository URL.');
    return;
  }

  statusBox.classList.remove('hidden');
  btnClone.disabled = true;

  try {
    const res = await fetch('/api/git/clone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: repoUrl,
        destPath: destInput.value.trim() || undefined
      })
    });
    const data = await res.json();

    if (data.success) {
      currentSettings.currentWorkspace = data.current;
      updateWorkingFolderIndicators(data.current);
      closeProjectModal();
      loadFilesTree();
      checkGitRepoInfo();
      appendAssistantNotification(`🎉 **GitHub Repository Cloned Successfully!**\n\n- **Remote URL:** \`${repoUrl}\`\n- **Local Workspace:** \`${data.current}\`\n\nThe agent is now active in this cloned repository.`);
      urlInput.value = '';
      destInput.value = '';
    } else {
      alert(`GitHub clone failed: ${data.error}`);
    }
  } catch (err) {
    alert(`Error cloning repository: ${err.message}`);
  } finally {
    statusBox.classList.add('hidden');
    btnClone.disabled = false;
  }
}

// GitHub Workspace Status & Sync
function setupGitHeaderIntegration() {
  const pullBtn = document.getElementById('gitPullHeaderBtn');
  const pushBtn = document.getElementById('gitPushHeaderBtn');

  if (pullBtn) {
    pullBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      pullBtn.textContent = '...';
      try {
        const res = await fetch('/api/git/pull', { method: 'POST' });
        const data = await res.json();
        if (data.success) {
          appendAssistantNotification(`⬇️ **Git Pull Output:**\n\`\`\`\n${data.output}\n\`\`\``);
          loadFilesTree();
        } else {
          alert(`Git Pull Error: ${data.error}`);
        }
      } catch (err) {
        alert(`Git Pull Failed: ${err.message}`);
      } finally {
        pullBtn.textContent = '⬇';
      }
    });
  }

  if (pushBtn) {
    pushBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      pushBtn.textContent = '...';
      try {
        const res = await fetch('/api/git/push', { method: 'POST' });
        const data = await res.json();
        if (data.success) {
          appendAssistantNotification(`⬆️ **Git Push Output:**\n\`\`\`\n${data.output}\n\`\`\``);
        } else {
          alert(`Git Push Error: ${data.error}`);
        }
      } catch (err) {
        alert(`Git Push Failed: ${err.message}`);
      } finally {
        pushBtn.textContent = '⬆';
      }
    });
  }
}

async function checkGitRepoInfo() {
  try {
    const res = await fetch('/api/git/info');
    const data = await res.json();
    const pill = document.getElementById('gitWorkspacePill');
    const branchEl = document.getElementById('gitBranchName');

    if (data.isGit && pill && branchEl) {
      pill.classList.remove('hidden');
      branchEl.textContent = data.branch;
      pill.title = `Git Repository on branch: ${data.branch}\nStatus: ${data.status}\nRemote: ${data.remoteUrl || 'Local only'}`;
    } else if (pill) {
      pill.classList.add('hidden');
    }
  } catch (e) {}
}

async function handleCreateProject() {
  const input = document.getElementById('newProjectPathInput');
  const templateSelect = document.getElementById('newProjectTemplateSelect');
  const folderPath = input.value.trim();
  if (!folderPath) {
    alert('Please enter a folder path for the new project.');
    return;
  }

  try {
    const res = await fetch('/api/workspaces/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        path: folderPath,
        template: templateSelect ? templateSelect.value : 'empty'
      })
    });
    const data = await res.json();
    if (data.success) {
      currentSettings.currentWorkspace = data.current;
      updateWorkingFolderIndicators(data.current);
      closeProjectModal();
      loadFilesTree();
      checkGitRepoInfo();
      refreshWorkspaceFilesList();
      updateContextStats();
      appendAssistantNotification(`Switched workspace to newly created project: **${escapeHtml(data.current)}**`);
      input.value = '';
    } else {
      alert(`Failed to create project: ${data.error}`);
    }
  } catch (err) {
    alert(`Error creating project: ${err.message}`);
  }
}

async function switchWorkspaceTo(targetPath) {
  try {
    const res = await fetch('/api/workspaces', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: targetPath })
    });
    const data = await res.json();
    if (data.success) {
      currentSettings.currentWorkspace = data.current;
      updateWorkingFolderIndicators(data.current);
      closeProjectModal();
      loadFilesTree();
      checkGitRepoInfo();
      refreshWorkspaceFilesList();
      updateContextStats();
      appendAssistantNotification(`Switched active workspace to: **${escapeHtml(data.current)}**`);
    } else {
      alert(`Invalid workspace: ${data.error}`);
    }
  } catch (err) {
    alert(`Error switching workspace: ${err.message}`);
  }
}

async function loadRecentWorkspaces() {
  const container = document.getElementById('recentProjectsContainer');
  container.innerHTML = '<p class="empty-hint">Loading...</p>';
  try {
    const res = await fetch('/api/workspaces');
    const data = await res.json();
    const history = data.history || [data.current];

    if (!history || history.length === 0) {
      container.innerHTML = '<p class="empty-hint">No recent workspaces.</p>';
      return;
    }

    container.innerHTML = '';
    history.forEach(wsPath => {
      const card = document.createElement('div');
      card.className = 'recent-project-card';
      const isCurrent = wsPath === data.current;
      card.innerHTML = `
        <div class="recent-project-info">
          <svg class="recent-project-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
          </svg>
          <span class="recent-project-path">${escapeHtml(wsPath)}</span>
        </div>
        ${isCurrent ? '<span class="recent-project-badge">ACTIVE</span>' : ''}
      `;
      card.addEventListener('click', () => switchWorkspaceTo(wsPath));
      container.appendChild(card);
    });
  } catch (err) {
    container.innerHTML = `<p class="empty-hint">Failed to load recent workspaces: ${escapeHtml(err.message)}</p>`;
  }
}

// Chat Sessions & History Management
if (!currentSessionId) {
  currentSessionId = `session_${Date.now()}`;
  localStorage.setItem('harness_active_session_id', currentSessionId);
}

function setupChatSessions() {
  const newChatBtn = document.getElementById('newChatBtn');
  const sessionsHistoryBtn = document.getElementById('sessionsHistoryBtn');
  const composerHistoryBtn = document.getElementById('composerHistoryBtn');
  const closeSessionsBtn = document.getElementById('closeSessionsModalBtn');
  const closeSessionsFooterBtn = document.getElementById('closeSessionsModalFooterBtn');
  const modalNewChatBtn = document.getElementById('modalNewChatBtn');
  const sessionSearchInput = document.getElementById('sessionSearchInput');
  const clearSessionSearchBtn = document.getElementById('clearSessionSearchBtn');
  const btnExportAllSessions = document.getElementById('btnExportAllSessions');

  if (newChatBtn) newChatBtn.addEventListener('click', createNewChat);

  if (sessionsHistoryBtn) sessionsHistoryBtn.addEventListener('click', openSessionsModal);
  if (composerHistoryBtn) composerHistoryBtn.addEventListener('click', openSessionsModal);
  if (closeSessionsBtn) closeSessionsBtn.addEventListener('click', closeSessionsModal);
  if (closeSessionsFooterBtn) closeSessionsFooterBtn.addEventListener('click', closeSessionsModal);

  const sessionsModal = document.getElementById('sessionsModal');
  if (sessionsModal) {
    sessionsModal.addEventListener('click', (e) => {
      if (e.target === sessionsModal) closeSessionsModal();
    });
  }

  if (modalNewChatBtn) {
    modalNewChatBtn.addEventListener('click', () => {
      closeSessionsModal();
      createNewChat();
    });
  }

  if (btnExportAllSessions) {
    btnExportAllSessions.addEventListener('click', exportAllSessions);
  }

  if (sessionSearchInput) {
    sessionSearchInput.addEventListener('input', (e) => {
      const q = e.target.value.trim().toLowerCase();
      if (clearSessionSearchBtn) {
        if (q) clearSessionSearchBtn.classList.remove('hidden');
        else clearSessionSearchBtn.classList.add('hidden');
      }
      renderFilteredSessions(q);
    });
  }

  if (clearSessionSearchBtn && sessionSearchInput) {
    clearSessionSearchBtn.addEventListener('click', () => {
      sessionSearchInput.value = '';
      clearSessionSearchBtn.classList.add('hidden');
      renderFilteredSessions('');
      sessionSearchInput.focus();
    });
  }

  // Keyboard shortcut Ctrl+N for New Chat, Ctrl+H for Sessions modal, Escape to close
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
      if (!isAgentRunning) {
        e.preventDefault();
        createNewChat();
      }
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h') {
      e.preventDefault();
      openSessionsModal();
    } else if (e.key === 'Escape') {
      const modal = document.getElementById('sessionsModal');
      if (modal && !modal.classList.contains('hidden')) {
        closeSessionsModal();
      }
    }
  });
}

async function createNewChat() {
  if (isAgentRunning) {
    handleStopAgent();
  }

  // Automatically archive the previous chat to sessions if it has messages
  if (chatHistory && chatHistory.length > 0) {
    await saveCurrentSessionToArchive();
  }

  // Reset state completely
  chatHistory = [];
  currentSessionId = `session_${Date.now()}`;
  localStorage.setItem('harness_active_session_id', currentSessionId);

  // Clear in-memory run tracking references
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

  // Reset context gauge to 0%
  const gaugeFill = document.getElementById('gaugeBarFill');
  const gaugeText = document.getElementById('gaugeText');
  if (gaugeFill) gaugeFill.style.width = '0%';
  if (gaugeText) gaugeText.textContent = '~0k / 128k (0%)';

  // Clear chat window & render clean welcome card (modern hero layout)
  const container = document.getElementById('chatMessages');
  container.innerHTML = `
    <div class="welcome-card">
      <div class="welcome-hero">
        <div class="welcome-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/>
          </svg>
        </div>
        <div class="welcome-hero-text">
          <span class="welcome-eyebrow">Autonomous AI Coding Agent · Microsoft Windows</span>
          <h2>Windows Harness Ready</h2>
          <p>Port of <strong>Sanuu7/AndroidHarness</strong> — plan, build, test, and ship code natively with PowerShell, Git, and a live browser.</p>
        </div>
      </div>
      <div class="active-folder-badge">
        <span class="folder-pin">📍 Working Folder:</span>
        <span class="folder-path-display font-mono" id="welcomeFolderText">${escapeHtml(currentSettings.currentWorkspace || 'D:\\Windows Harness')}</span>
        <button class="btn-text-action" id="welcomeSwitchBtn">Change Folder</button>
      </div>
      <div class="quick-chips">
        <button class="chip-btn" data-prompt="/doctor">🔍 Run Environment Check</button>
        <button class="chip-btn" data-prompt="List all files in the workspace and explain the project structure.">📂 Explore Workspace</button>
        <button class="chip-btn" data-prompt="Check the latest commits and updates from Sanuu7/AndroidHarness upstream.">🔄 Check Upstream Updates</button>
        <button class="chip-btn" data-prompt="Create an interactive HTML5 dashboard concept with preview.">🎨 Build Concept Artifact</button>
      </div>
    </div>
  `;

  // Re-bind quick chips and welcome card switch button
  container.querySelectorAll('.chip-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const textarea = document.getElementById('composerInput');
      textarea.value = btn.dataset.prompt;
      handleSendPrompt();
    });
  });
  const newWelcomeSwitchBtn = container.querySelector('#welcomeSwitchBtn');
  if (newWelcomeSwitchBtn) {
    newWelcomeSwitchBtn.addEventListener('click', () => openProjectModal());
  }

  // Delete live chat-history.json on server so reload starts fresh
  await fetch('/api/history', { method: 'DELETE' });
  updateHistoryCountBadge();

  // Switch to Chat tab if on another tab
  const chatTab = document.querySelector('.nav-tab[data-tab="chat"]');
  if (chatTab && !chatTab.classList.contains('active')) chatTab.click();

  // Focus input
  const textarea = document.getElementById('composerInput');
  if (textarea) {
    textarea.value = '';
    textarea.focus();
  }
}

async function saveCurrentSessionToArchive() {
  if (!chatHistory || chatHistory.length === 0) return;
  if (!currentSessionId) {
    currentSessionId = `session_${Date.now()}`;
  }
  localStorage.setItem('harness_active_session_id', currentSessionId);

  const firstUserMsg = chatHistory.find(m => m.role === 'user');
  let title = firstUserMsg ? firstUserMsg.content.slice(0, 48) : 'Conversation';
  if (firstUserMsg && firstUserMsg.content.length > 48) title += '...';

  try {
    const res = await fetch('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: currentSessionId,
        title,
        workspace: currentSettings.currentWorkspace,
        messages: chatHistory
      })
    });
    const data = await res.json();
    if (data && data.sessionId) {
      currentSessionId = data.sessionId;
      localStorage.setItem('harness_active_session_id', currentSessionId);
    }
    updateHistoryCountBadge();
  } catch (e) {
    console.error('Failed to save session archive:', e);
  }
}

function openSessionsModal() {
  const modal = document.getElementById('sessionsModal');
  if (modal) {
    modal.classList.remove('hidden');
    loadSessionsList();
    const searchInput = document.getElementById('sessionSearchInput');
    if (searchInput) {
      searchInput.value = '';
      setTimeout(() => searchInput.focus(), 50);
    }
  }
}

function closeSessionsModal() {
  const modal = document.getElementById('sessionsModal');
  if (modal) modal.classList.add('hidden');
}

async function loadSessionsList() {
  const container = document.getElementById('sessionsListContainer');
  const countEl = document.getElementById('sessionsStatsCount');
  if (container) container.innerHTML = '<p class="empty-hint">Loading sessions from .harness-data/sessions.json...</p>';
  try {
    const res = await fetch('/api/sessions');
    const sessions = await res.json();
    allCachedSessions = Array.isArray(sessions) ? sessions : [];

    const searchInput = document.getElementById('sessionSearchInput');
    const q = searchInput ? searchInput.value.trim().toLowerCase() : '';
    renderFilteredSessions(q);
  } catch (err) {
    if (container) container.innerHTML = `<p class="empty-hint">Error loading sessions: ${escapeHtml(err.message)}</p>`;
  }
}

function renderFilteredSessions(query = '') {
  const container = document.getElementById('sessionsListContainer');
  const countEl = document.getElementById('sessionsStatsCount');
  if (!container) return;

  const sessions = Array.isArray(allCachedSessions) ? allCachedSessions : [];
  let filtered = sessions;
  if (query) {
    filtered = sessions.filter(s => {
      const title = (s.title || '').toLowerCase();
      const ws = (s.workspace || '').toLowerCase();
      const msgsText = (s.messages || []).map(m => {
        if (!m || !m.content) return '';
        if (typeof m.content === 'string') return m.content;
        return JSON.stringify(m.content);
      }).join(' ').toLowerCase();
      return title.includes(query) || ws.includes(query) || msgsText.includes(query);
    });
  }

  if (countEl) {
    const totalMsgs = sessions.reduce((acc, s) => acc + (s.messages ? s.messages.length : 0), 0);
    countEl.textContent = `Showing ${filtered.length} of ${sessions.length} conversations (${totalMsgs} total messages)`;
  }

  if (filtered.length === 0) {
    if (query) {
      container.innerHTML = `<p class="empty-hint">No sessions match "${escapeHtml(query)}". Try another search keyword.</p>`;
    } else {
      container.innerHTML = `<p class="empty-hint">No saved sessions yet. Start a conversation and it will automatically be saved here.</p>`;
    }
    return;
  }

  container.innerHTML = '';
  filtered.forEach(sess => {
    const isCurrent = sess.id === currentSessionId;
    const card = document.createElement('div');
    card.className = `session-item-card ${isCurrent ? 'is-active' : ''}`;
    const dateStr = sess.updatedAt ? new Date(sess.updatedAt).toLocaleString() : '';
    const wsName = sess.workspace ? sess.workspace.split(/[\\/]/).pop() : 'Workspace';

    card.innerHTML = `
      <div class="session-item-meta">
        <div class="session-item-title-row">
          <span class="session-item-title">${escapeHtml(sess.title || 'Untitled Session')}</span>
          ${isCurrent ? '<span class="session-active-pill">ACTIVE NOW</span>' : ''}
        </div>
        <div class="session-item-sub">
          <span class="session-badge">📅 ${escapeHtml(dateStr)}</span>
          <span class="session-badge font-mono">📁 ${escapeHtml(wsName)}</span>
          <span class="session-badge">💬 ${sess.messages ? sess.messages.length : 0} messages</span>
        </div>
      </div>
      <div class="session-item-actions">
        <button class="btn-session-action btn-open-sess" title="Open and resume this session">
          <span>Resume</span>
        </button>
        <button class="btn-session-action btn-export-sess" title="Export conversation to Markdown file">
          <span>Export</span>
        </button>
        <button class="btn-session-action danger btn-delete-sess" title="Delete conversation">
          <span>Delete</span>
        </button>
      </div>
    `;

    card.addEventListener('click', (e) => {
      if (e.target.closest('.btn-session-action')) return;
      resumeArchivedSession(sess);
    });

    card.querySelector('.btn-open-sess').addEventListener('click', (e) => {
      e.stopPropagation();
      resumeArchivedSession(sess);
    });

    card.querySelector('.btn-export-sess').addEventListener('click', (e) => {
      e.stopPropagation();
      exportSingleSession(sess);
    });

    card.querySelector('.btn-delete-sess').addEventListener('click', async (e) => {
      e.stopPropagation();
      if (confirm(`Delete session "${sess.title}"?`)) {
        await deleteArchivedSession(sess.id);
      }
    });

    container.appendChild(card);
  });
}

function exportSingleSession(sess) {
  let md = `# Windows Harness Chat Session: ${sess.title || 'Untitled'}\n\n`;
  md += `- **Date:** ${new Date(sess.updatedAt || sess.createdAt || Date.now()).toLocaleString()}\n`;
  md += `- **Workspace:** ${sess.workspace || 'N/A'}\n`;
  md += `- **Session ID:** \`${sess.id}\`\n\n---\n\n`;

  (sess.messages || []).forEach(m => {
    if (m.role === 'user') {
      md += `### 👤 User:\n\n${m.content}\n\n`;
    } else if (m.role === 'assistant') {
      md += `### 🤖 Windows Harness Assistant:\n\n`;
      if (m.thinking && m.thinking.trim()) {
        md += `<details><summary>🧠 Thought Process</summary>\n\n\`\`\`\n${m.thinking.trim()}\n\`\`\`\n</details>\n\n`;
      }
      md += `${m.content || ''}\n\n`;
    } else if (m.role === 'tool') {
      md += `> **Tool (${m.toolName || 'tool'}):** \`${m.content}\`\n\n`;
    }
  });

  const blob = new Blob([md], { type: 'text/markdown' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const safeTitle = (sess.title || 'session').replace(/[^a-z0-9_-]/gi, '_').toLowerCase();
  a.download = `${safeTitle}-${sess.id}.md`;
  a.click();
  URL.revokeObjectURL(url);
}

function exportAllSessions() {
  const jsonStr = JSON.stringify(allCachedSessions, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `windows-harness-all-sessions-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

async function resumeArchivedSession(sess) {
  if (isAgentRunning) return;
  chatHistory = sess.messages || [];
  currentSessionId = sess.id;
  localStorage.setItem('harness_active_session_id', currentSessionId);

  const container = document.getElementById('chatMessages');
  container.innerHTML = '';
  chatHistory.forEach(m => {
    renderMessageItem(m, container);
  });

  if (sess.workspace && sess.workspace !== currentSettings.currentWorkspace) {
    await switchWorkspaceTo(sess.workspace);
  }

  saveHistory();
  closeSessionsModal();
  updateHistoryCountBadge();

  // Switch to the Agent Chat tab to continue conversation
  const chatTab = document.querySelector('.nav-tab[data-tab="chat"]');
  if (chatTab) chatTab.click();

  container.scrollTop = container.scrollHeight;
}

async function deleteArchivedSession(id) {
  try {
    await fetch(`/api/sessions/${id}`, { method: 'DELETE' });
    allCachedSessions = allCachedSessions.filter(s => s.id !== id);
    if (currentSessionId === id) {
      currentSessionId = `session_${Date.now()}`;
      localStorage.setItem('harness_active_session_id', currentSessionId);
    }
    updateHistoryCountBadge();
    loadSessionsList();
    const searchInput = document.getElementById('historyTabSearchInput');
    const q = searchInput ? searchInput.value.trim().toLowerCase() : '';
    renderHistoryTabSessions(q, currentHistoryWorkspaceFilter);
  } catch (e) {
    alert(`Failed to delete session: ${e.message}`);
  }
}

// Full Dedicated Chat History Tab Implementation
let currentHistoryWorkspaceFilter = 'all';

async function updateHistoryCountBadge() {
  try {
    const res = await fetch('/api/sessions');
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
  if (container) container.innerHTML = '<p class="empty-hint" style="grid-column: 1 / -1; text-align: center; padding: 30px;">Loading conversation history...</p>';
  try {
    const res = await fetch('/api/sessions');
    allCachedSessions = await res.json() || [];
    updateHistoryCountBadge();
    const searchInput = document.getElementById('historyTabSearchInput');
    const query = searchInput ? searchInput.value.trim().toLowerCase() : '';
    renderHistoryTabSessions(query, currentHistoryWorkspaceFilter);
  } catch (err) {
    if (container) container.innerHTML = `<p class="empty-hint" style="grid-column: 1 / -1; color: #ef4444;">Error loading history: ${escapeHtml(err.message)}</p>`;
  }
}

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
      const msgs = (s.messages || []).map(m => m.content || '').join(' ').toLowerCase();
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
        <div style="grid-column: 1 / -1; text-align: center; padding: 48px 16px; color: var(--text-muted);">
          <div style="font-size: 32px; margin-bottom: 8px;">🔍</div>
          <div style="font-size: 15px; font-weight: 600; color: #f1f5f9; margin-bottom: 4px;">No matching conversations</div>
          <p style="font-size: 13px;">No saved sessions matched "${escapeHtml(query)}" in the selected filter.</p>
        </div>
      `;
    } else {
      container.innerHTML = `
        <div style="grid-column: 1 / -1; text-align: center; padding: 48px 16px; color: var(--text-muted);">
          <div style="font-size: 36px; margin-bottom: 8px;">📜</div>
          <div style="font-size: 16px; font-weight: 600; color: #f1f5f9; margin-bottom: 4px;">No conversation history yet</div>
          <p style="font-size: 13px; max-width: 400px; margin: 0 auto 16px auto;">Every prompt and agent conversation is automatically tracked, indexed, and saved here.</p>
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

  container.innerHTML = '';
  filtered.forEach(sess => {
    const isCurrent = sess.id === currentSessionId;
    const card = document.createElement('div');
    card.className = `history-card ${isCurrent ? 'is-active' : ''}`;
    const dateStr = sess.updatedAt ? new Date(sess.updatedAt).toLocaleString() : (sess.createdAt ? new Date(sess.createdAt).toLocaleString() : '');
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

    card.addEventListener('click', (e) => {
      if (e.target.closest('.btn-history-action')) return;
      resumeArchivedSession(sess);
    });

    card.querySelector('.btn-history-action.resume').addEventListener('click', (e) => {
      e.stopPropagation();
      resumeArchivedSession(sess);
    });

    card.querySelector('.btn-history-action.export').addEventListener('click', (e) => {
      e.stopPropagation();
      exportSingleSession(sess);
    });

    card.querySelector('.btn-history-action.danger').addEventListener('click', async (e) => {
      e.stopPropagation();
      if (confirm(`Delete conversation "${sess.title}" from history?`)) {
        await deleteArchivedSession(sess.id);
      }
    });

    container.appendChild(card);
  });
}

async function clearAllHistorySessions() {
  if (!confirm('Are you sure you want to delete ALL saved conversation history? This cannot be undone.')) return;
  try {
    await fetch('/api/sessions', { method: 'DELETE' });
    allCachedSessions = [];
    updateHistoryCountBadge();
    loadHistoryTab();
  } catch (err) {
    alert(`Failed to clear history: ${err.message}`);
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

  const clearAllBtn = document.getElementById('btnHistoryTabClearAll');
  if (clearAllBtn) clearAllBtn.addEventListener('click', clearAllHistorySessions);

  const searchInput = document.getElementById('historyTabSearchInput');
  const clearSearchBtn = document.getElementById('clearHistoryTabSearchBtn');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      const q = e.target.value.trim().toLowerCase();
      if (clearSearchBtn) {
        if (q) clearSearchBtn.classList.remove('hidden');
        else clearSearchBtn.classList.add('hidden');
      }
      renderHistoryTabSessions(q, currentHistoryWorkspaceFilter);
    });
  }

  if (clearSearchBtn && searchInput) {
    clearSearchBtn.addEventListener('click', () => {
      searchInput.value = '';
      clearSearchBtn.classList.add('hidden');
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
      renderHistoryTabSessions(q, currentHistoryWorkspaceFilter);
    });
  });
}

function appendAssistantNotification(md) {
  const container = document.getElementById('chatMessages');
  const row = document.createElement('div');
  row.className = 'message-row message-assistant';
  row.innerHTML = `<div class="bubble-body"><div class="bubble-text">${renderMarkdown(md)}</div></div>`;
  container.appendChild(row);
  container.scrollTop = container.scrollHeight;
}

function renderMessageItem(m, container) {
  if (m.role === 'user') {
    const row = document.createElement('div');
    row.className = 'message-row message-user';
    row.innerHTML = `<div class="bubble-body">${escapeHtml(m.content)}</div>`;
    container.appendChild(row);
  } else if (m.role === 'assistant') {
    const hasThinking = m.thinking && m.thinking.trim();
    const hasContent = m.content && m.content.trim();
    const hasToolCalls = m.toolCalls && m.toolCalls.length > 0;

    // Avoid rendering empty assistant bubbles
    if (!hasThinking && !hasContent && !hasToolCalls) return;

    const row = document.createElement('div');
    row.className = 'message-row message-assistant';
    const body = document.createElement('div');
    body.className = 'bubble-body';

    // 1. Thinking content
    if (hasThinking) {
      const thinkBox = document.createElement('div');
      thinkBox.className = 'thinking-box collapsed';
      thinkBox.innerHTML = `
        <div class="thinking-header" title="Click to view agent thought process">
          <div class="thinking-title">
            <span class="thinking-brain-icon">🧠</span>
            <span class="thinking-label">Thought Process</span>
            <span class="thinking-timer done">Reasoning</span>
          </div>
          <div class="thinking-toggle">
            <span class="toggle-text">Show</span>
            <svg class="chevron-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="6 9 12 15 18 9"/>
            </svg>
          </div>
        </div>
        <div class="thinking-content">${escapeHtml(m.thinking.trim())}</div>
      `;
      thinkBox.querySelector('.thinking-header').addEventListener('click', () => {
        toggleThinkingBox(thinkBox);
      });
      body.appendChild(thinkBox);
    }

    // 2. Historical tool calls
    if (hasToolCalls) {
      m.toolCalls.forEach(call => {
        const card = document.createElement('div');
        card.className = 'tool-card';
        const cardId = call.id || Math.random().toString(36).substring(2);
        card.id = `history-tool-${cardId}`;
        card.dataset.toolName = call.name || '';
        const paramDisplay = formatToolCallParams(call.name, call.arguments);
        card.innerHTML = `
          <div class="tool-header">
            <span><strong class="tool-name-badge">⚡ ${escapeHtml(call.name)}</strong></span>
            <span class="tool-status success">Completed</span>
          </div>
          <div class="tool-body">
            <div class="tool-action-pill">${paramDisplay}</div>
          </div>
        `;
        body.appendChild(card);
      });
    }

    // 3. Text bubble with rich markdown (only if content exists)
    if (hasContent) {
      const textDiv = document.createElement('div');
      textDiv.className = 'bubble-text';
      textDiv.innerHTML = renderMarkdown(m.content);
      body.appendChild(textDiv);
    }

    row.appendChild(body);
    container.appendChild(row);
  } else if (m.role === 'tool') {
    // If there is an existing tool card for this toolCallId, append output
    let matchedCard = null;
    if (m.toolCallId) {
      matchedCard = container.querySelector(`#tool-${m.toolCallId}`) || container.querySelector(`#history-tool-${m.toolCallId}`);
    }
    if (matchedCard) {
      const body = matchedCard.querySelector('.tool-body');
      if (body && !body.querySelector('.tool-output-block')) {
        const outDiv = document.createElement('div');
        outDiv.className = 'tool-output-block';
        outDiv.style.cssText = 'margin-top:6px; border-top:1px dashed var(--border-color); padding-top:6px;';
        const toolName = matchedCard.dataset.toolName || (matchedCard.querySelector('.tool-name-badge') ? matchedCard.querySelector('.tool-name-badge').textContent.replace(/^⚡\s*/, '').trim() : '');
        outDiv.innerHTML = formatToolOutputContent(toolName, m.content);
        body.appendChild(outDiv);
      }
    }
  }
}

// Chat Persistence
async function loadHistory() {
  try {
    const res = await fetch('/api/history');
    const data = await res.json();
    if (data.messages && data.messages.length > 0) {
      chatHistory = data.messages;
      const container = document.getElementById('chatMessages');
      container.innerHTML = '';
      data.messages.forEach(m => {
        renderMessageItem(m, container);
      });
      container.scrollTop = container.scrollHeight;
    }
  } catch (e) {}
}

async function saveHistory() {
  if (!chatHistory || chatHistory.length === 0) return;
  try {
    await fetch('/api/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: chatHistory })
    });
    // Also keep current session updated in sessions archive
    await saveCurrentSessionToArchive();
  } catch (e) {}
}

async function clearChatHistory() {
  if (!confirm('Clear all conversation history?')) return;
  await createNewChat();
}

// Helpers
function escapeHtml(text) {
  if (!text) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

window.copyCodeSnippet = function(btn) {
  const wrapper = btn.closest('.code-block-wrapper');
  const code = wrapper ? (wrapper.querySelector('code')?.innerText || wrapper.querySelector('code')?.textContent) : '';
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
    candidate = candidate.replace(/^```[a-z0-9_-]*\s*/i, '').replace(/\s*```$/, '').trim();
  }

  if ((candidate.startsWith('{') && candidate.endsWith('}')) || (candidate.startsWith('[') && candidate.endsWith(']'))) {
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
    return obj.steps.map((s, idx) => `${idx + 1}. ${typeof s === 'string' ? s : (s.title || s.step || JSON.stringify(s))}`).join('\n');
  }
  if (obj.type === 'metrics' && Array.isArray(obj.items)) {
    return obj.items.map(m => `- **${m.label || m.name || 'Metric'}**: ${m.value}`).join('\n');
  }

  if (Array.isArray(obj)) {
    return obj.map((item) => {
      if (typeof item === 'string') return `- ${item}`;
      if (typeof item === 'object' && item !== null) return formatJsonObjectToClientText(item);
      return `- ${item}`;
    }).join('\n');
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
 * Media and Asset URL Resolver
 * Resolves local workspace paths, file:// schemes, or external URLs
 * into valid endpoints (/api/file/raw?path=...)
 */
function resolveMediaUrl(rawUrl) {
  if (!rawUrl) return '';
  rawUrl = rawUrl.trim();

  // If already an absolute web URL or data URL
  if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://') || rawUrl.startsWith('data:') || rawUrl.startsWith('blob:')) {
    return rawUrl;
  }

  // Strip file:/// or file://
  let cleanPath = rawUrl;
  if (cleanPath.startsWith('file:///')) cleanPath = cleanPath.replace('file:///', '');
  else if (cleanPath.startsWith('file://')) cleanPath = cleanPath.replace('file://', '');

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

      slices.push(`<path class="chart-pie-slice" d="${d}" fill="${color}" stroke="#0f172a" stroke-width="2"><title>${escapeHtml(label)}: ${num} (${pct}%)</title></path>`);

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
      const yVal = plotBottom - (plotH * (step / 4));
      const labelVal = Math.round(maxVal * (step / 4));
      gridLines.push(`
        <line x1="${plotLeft}" y1="${yVal}" x2="${plotRight}" y2="${yVal}" stroke="rgba(255,255,255,0.06)" stroke-dasharray="3,3" />
        <text x="${plotLeft - 8}" y="${yVal + 4}" fill="#64748b" font-size="10" text-anchor="end" font-family="monospace">${labelVal}</text>
      `);
    }

    const pathData = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
    const areaData = `${pathData} L ${points[points.length - 1].x} ${plotBottom} L ${points[0].x} ${plotBottom} Z`;

    const dots = points.map(p => `
      <circle class="chart-line-point" cx="${p.x}" cy="${p.y}" r="5" fill="#38bdf8" stroke="#0f172a" stroke-width="2">
        <title>${escapeHtml(p.label)}: ${p.num}</title>
      </circle>
      <text x="${p.x}" y="${p.y - 8}" fill="#e2e8f0" font-size="11" font-weight="600" text-anchor="middle" font-family="monospace">${p.num}</text>
      <text x="${p.x}" y="${plotBottom + 18}" fill="#94a3b8" font-size="11" text-anchor="middle">${escapeHtml(p.label)}</text>
    `).join('');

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
    const yVal = plotBottom - (plotH * (step / 4));
    const labelVal = Math.round(maxVal * (step / 4));
    gridLines.push(`
      <line x1="${plotLeft}" y1="${yVal}" x2="${plotRight}" y2="${yVal}" stroke="rgba(255,255,255,0.06)" stroke-dasharray="3,3" />
      <text x="${plotLeft - 8}" y="${yVal + 4}" fill="#64748b" font-size="10" text-anchor="end" font-family="monospace">${labelVal}</text>
    `);
  }

  values.forEach((val, idx) => {
    const num = Number(val) || 0;
    const h = Math.max(4, (num / maxVal) * plotH);
    const x = plotLeft + (idx * slotW) + (slotW - barW) / 2;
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
      if (matchValues) values = matchValues[1].split(',').map(s => parseFloat(s.trim())).filter(n => !isNaN(n));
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
          <button class="table-action-btn" onclick="exportChartSvg(this)">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            <span>Export SVG</span>
          </button>
          <button class="table-action-btn" onclick="copyChartData(this)">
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
          <button class="table-action-btn" onclick="copyCodeSnippet(this)">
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

function initMermaidDiagrams() {
  if (window.mermaid) {
    try {
      mermaid.run({
        querySelector: '.mermaid'
      });
    } catch (e) {}
  }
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
  const lines = normalized.trim().split('\n').filter(l => l.trim().length > 0);
  if (lines.length < 2) return escapeHtml(tableBlock);

  const headerCells = lines[0].split('|').slice(1, -1).map(c => c.trim());
  const alignSpecs = (lines[1] || '').split('|').slice(1, -1).map(c => {
    const s = c.trim();
    if (s.startsWith(':') && s.endsWith(':')) return 'text-center';
    if (s.endsWith(':')) return 'text-right';
    return 'text-left';
  });

  const headerHtml = headerCells.map((h, i) => {
    const align = alignSpecs[i] || 'text-left';
    return `<th class="${align}">${renderInlineMarkdown(h)}</th>`;
  }).join('');

  const bodyRows = lines.slice(2).map(rowLine => {
    const cells = rowLine.split('|').slice(1, -1);
    const cellsHtml = cells.map((cell, i) => {
      const align = alignSpecs[i] || 'text-left';
      return `<td class="${align}">${renderInlineMarkdown(cell.trim())}</td>`;
    }).join('');
    return `<tr>${cellsHtml}</tr>`;
  }).join('');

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
          <button class="table-action-btn" onclick="copyTableMarkdown(this)" title="Copy raw markdown table">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
            <span>Copy</span>
          </button>
          <button class="table-action-btn" onclick="exportTableToCsv(this)" title="Export as CSV file">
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

// Global Image Lightbox Controls
let currentLightboxZoom = 1;

function openImageLightbox(src, title) {
  const modal = document.getElementById('imageLightboxModal');
  const img = document.getElementById('lightboxImg');
  const titleEl = document.getElementById('lightboxTitle');
  const downloadBtn = document.getElementById('lightboxDownloadBtn');
  if (!modal || !img) return;

  img.src = src;
  currentLightboxZoom = 1;
  img.style.transform = 'scale(1)';

  if (titleEl) titleEl.textContent = title || 'Image Preview';
  if (downloadBtn) {
    downloadBtn.href = src;
    downloadBtn.download = (title || 'image').replace(/[^a-zA-Z0-9_-]/g, '_');
  }

  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeImageLightbox() {
  const modal = document.getElementById('imageLightboxModal');
  if (modal) modal.classList.add('hidden');
  document.body.style.overflow = '';
}

function zoomLightbox(delta) {
  currentLightboxZoom = Math.max(0.4, Math.min(4, currentLightboxZoom + delta));
  const img = document.getElementById('lightboxImg');
  if (img) img.style.transform = `scale(${currentLightboxZoom})`;
}

function resetLightboxZoom() {
  currentLightboxZoom = 1;
  const img = document.getElementById('lightboxImg');
  if (img) img.style.transform = 'scale(1)';
}

// ==========================================================================
// CONVERSATION IMAGE GALLERY
// ==========================================================================
let galleryImagesCache = [];
let galleryOpen = false;

function collectChatImages() {
  const found = [];
  const seen = new Set();
  document.querySelectorAll('#chatMessages .chat-image-element').forEach(img => {
    const src = img.getAttribute('data-original-src') || img.src || '';
    if (!src || seen.has(src)) return;
    seen.add(src);
    const fileName = src.split(/[/\\]/).pop().split('?')[0] || 'image';
    const alt = img.alt || fileName;
    found.push({ src, fileName, alt });
  });
  // Reverse so newest images appear first
  return found.reverse();
}

function updateGalleryBadge() {
  const badge = document.getElementById('galleryCountBadge');
  const totalBadge = document.getElementById('galleryTotalBadge');
  const count = collectChatImages().length;
  if (badge) {
    if (count > 0) {
      badge.textContent = count;
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  }
  if (totalBadge) totalBadge.textContent = `${count} image${count === 1 ? '' : 's'}`;
  return count;
}

function refreshGalleryGrid() {
  const grid = document.getElementById('imageGalleryGrid');
  const totalBadge = document.getElementById('galleryTotalBadge');
  if (!grid) return;
  galleryImagesCache = collectChatImages();
  if (totalBadge) totalBadge.textContent = `${galleryImagesCache.length} image${galleryImagesCache.length === 1 ? '' : 's'}`;

  if (galleryImagesCache.length === 0) {
    grid.innerHTML = '<p class="empty-hint" style="grid-column: 1 / -1;">No images in this conversation yet. Ask the agent to create or show images and they will appear here.</p>';
    return;
  }

  grid.innerHTML = '';
  galleryImagesCache.forEach((img, idx) => {
    const item = document.createElement('div');
    item.className = 'gallery-image-item';
    item.title = img.fileName;
    item.innerHTML = `
      <span class="gallery-image-index">${idx + 1}</span>
      <img src="${escapeHtml(img.src)}" alt="${escapeHtml(img.alt)}" loading="lazy" onerror="this.closest('.gallery-image-item').style.display='none'">
      <button class="gallery-image-zoom" title="Zoom image">🔍</button>
      <div class="gallery-image-overlay">
        <span class="gallery-image-name">${escapeHtml(img.fileName)}</span>
      </div>
    `;
    const zoomBtn = item.querySelector('.gallery-image-zoom');
    zoomBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openImageLightbox(img.src, img.fileName);
    });
    item.addEventListener('click', () => {
      openImageLightbox(img.src, img.fileName);
    });
    grid.appendChild(item);
  });
}

function openImageGallery() {
  const modal = document.getElementById('imageGalleryModal');
  if (!modal) return;
  galleryOpen = true;
  modal.classList.remove('hidden');
  refreshGalleryGrid();
}

function closeImageGallery() {
  const modal = document.getElementById('imageGalleryModal');
  if (modal) modal.classList.add('hidden');
  galleryOpen = false;
}

function setupImageGallery() {
  const openBtn = document.getElementById('openImageGalleryBtn');
  if (openBtn) openBtn.addEventListener('click', openImageGallery);
  const closeBtn = document.getElementById('closeImageGalleryBtn');
  if (closeBtn) closeBtn.addEventListener('click', closeImageGallery);
  const closeFooterBtn = document.getElementById('closeImageGalleryFooterBtn');
  if (closeFooterBtn) closeFooterBtn.addEventListener('click', closeImageGallery);
  const refreshBtn = document.getElementById('imageGalleryRefreshBtn');
  if (refreshBtn) refreshBtn.addEventListener('click', refreshGalleryGrid);

  // Close gallery via Escape
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && galleryOpen) closeImageGallery();
  });

  // Live-update the badge as the agent streams new images
  const observer = new MutationObserver(() => {
    updateGalleryBadge();
    if (galleryOpen) refreshGalleryGrid();
  });
  const container = document.getElementById('chatMessages');
  if (container) {
    observer.observe(container, { childList: true, subtree: true });
  }

  updateGalleryBadge();
}

// ==========================================================================
// CONVERSATION IMAGE GALLERY END
// ==========================================================================

function handleChatImageError(img, alt) {
  const card = img.closest('.chat-image-card');
  if (card) {
    img.style.display = 'none';
    const fallback = document.createElement('div');
    fallback.className = 'image-fallback-badge';
    fallback.innerHTML = `
      <div class="fallback-icon">⚠️</div>
      <div class="fallback-text">
        <span class="fallback-title">Image could not be loaded</span>
        <span class="fallback-path font-mono">${escapeHtml(img.getAttribute('data-original-src') || img.src)}</span>
      </div>
    `;
    card.querySelector('.chat-image-preview-wrapper')?.appendChild(fallback);
  }
}

function exportTableToCsv(btn) {
  const card = btn.closest('.table-card');
  if (!card) return;
  const table = card.querySelector('table');
  if (!table) return;

  const rows = Array.from(table.querySelectorAll('tr'));
  const csvContent = rows.map(r => {
    const cells = Array.from(r.querySelectorAll('th, td'));
    return cells.map(c => {
      let text = c.innerText.replace(/"/g, '""').trim();
      return `"${text}"`;
    }).join(',');
  }).join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'table_export_' + Date.now() + '.csv';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function copyTableMarkdown(btn) {
  const card = btn.closest('.table-card');
  if (!card) return;
  const table = card.querySelector('table');
  const raw = table ? decodeURIComponent(table.getAttribute('data-raw') || '') : '';
  if (raw) {
    navigator.clipboard.writeText(raw).then(() => {
      const orig = btn.innerHTML;
      btn.innerHTML = '<span>✅ Copied!</span>';
      setTimeout(() => { btn.innerHTML = orig; }, 1500);
    });
  }
}

function exportChartSvg(btn) {
  const card = btn.closest('.chart-card');
  if (!card) return;
  const svg = card.querySelector('svg');
  if (!svg) return;
  const svgData = new XMLSerializer().serializeToString(svg);
  const blob = new Blob([svgData], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'chart_export_' + Date.now() + '.svg';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function copyChartData(btn) {
  const card = btn.closest('.chart-card');
  if (!card) return;
  const raw = decodeURIComponent(card.getAttribute('data-raw') || '');
  if (raw) {
    navigator.clipboard.writeText(raw).then(() => {
      const orig = btn.innerHTML;
      btn.innerHTML = '<span>✅ Copied!</span>';
      setTimeout(() => { btn.innerHTML = orig; }, 1500);
    });
  }
}

// Escape key listener for image modal
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeImageLightbox();
});

/**
 * Enhanced renderMarkdown:
 * Supports Tables (with CSV export), SVG Charts (Bar, Line, Pie),
 * Images & Media, GitHub-style Callouts, Task Lists, Math, and Code Blocks.
 */
function renderMarkdown(md) {
  if (!md) return '';

  // 0. Unwrap any raw JSON envelopes or AndroidHarness RichResponse blocks into clean markdown text
  md = unwrapClientJson(md);

  // 1. First extract embedded <think>...</think> tags if any
  let extractedThinking = '';
  let content = md.replace(/<think>([\s\S]*?)<\/think>/gi, (match, thinkText) => {
    extractedThinking += thinkText + '\n';
    return '';
  }).trim();

  // If the content was only a think block and it's not closed yet (during streaming):
  if (content.includes('<think>') && !content.includes('</think>')) {
    const parts = content.split('<think>');
    content = parts[0];
    extractedThinking += parts[1];
  }

  // 2. Protect fenced code blocks (including charts and mermaid) from regex interference
  const codeBlocks = [];
  content = content.replace(/```([a-z0-9_:-]*)\n([\s\S]*?)```/gi, (match, langTag, code) => {
    const rawLang = (langTag || '').trim().toLowerCase();
    const token = `%%%CODE_BLOCK_${codeBlocks.length}%%%`;

    // A. Mermaid Diagram
    if (rawLang === 'mermaid') {
      codeBlocks.push(renderMermaidBlock(code));
      return token;
    }

    // B. Interactive SVG Chart block
    if (rawLang.startsWith('chart')) {
      codeBlocks.push(renderChartBlock(rawLang, code));
      return token;
    }

    // C. Standard Code Block with language badge and copy button
    const langDisplay = rawLang ? rawLang.toUpperCase() : 'CODE';
    const blockHtml = `
      <div class="code-block-wrapper">
        <div class="code-block-header">
          <span class="code-lang-badge">${escapeHtml(langDisplay)}</span>
          <button class="btn-copy-code" onclick="copyCodeSnippet(this)">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
            <span>Copy</span>
          </button>
        </div>
        <pre><code class="language-${escapeHtml(rawLang)}">${escapeHtml(code)}</code></pre>
      </div>`;
    codeBlocks.push(blockHtml);
    return token;
  });

  // 3. Protect tables
  const tableBlocks = [];
  content = content.replace(/(?:^|\n)(\|.+?\|\n\|[-: |]+\|\n(?:\|.+?\|\n?)+)/g, (match, tableText) => {
    const token = `%%%TABLE_BLOCK_${tableBlocks.length}%%%`;
    tableBlocks.push(parseMarkdownTable(tableText));
    return '\n' + token + '\n';
  });

  let html = escapeHtml(content);

  // 4. Headings
  html = html.replace(/^#### (.*?)$/gm, '<h4>$1</h4>');
  html = html.replace(/^### (.*?)$/gm, '<h3>$1</h3>');
  html = html.replace(/^## (.*?)$/gm, '<h2>$1</h2>');
  html = html.replace(/^# (.*?)$/gm, '<h1>$1</h1>');

  // 5. GitHub-style Callouts / Alerts: > [!NOTE], > [!TIP], etc.
  html = html.replace(/^&gt; \[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(?:<br>|\n)?([\s\S]*?)(?=(?:\n\n|$|&gt;))/gim, (match, type, body) => {
    type = type.toUpperCase();
    const iconMap = {
      NOTE: 'ℹ️',
      TIP: '💡',
      IMPORTANT: '⚡',
      WARNING: '⚠️',
      CAUTION: '🛑'
    };
    const icon = iconMap[type] || 'ℹ️';
    const cleanBody = body.replace(/^&gt;\s?/gm, '').trim();
    return `<div class="chat-callout callout-${type.toLowerCase()}">
      <div class="callout-header">
        <span class="callout-icon">${icon}</span>
        <span class="callout-title">${type}</span>
      </div>
      <div class="callout-body">${cleanBody.replace(/\n/g, '<br>')}</div>
    </div>`;
  });

  // Standard blockquotes
  html = html.replace(/^&gt; (.*?)$/gm, '<blockquote>$1</blockquote>');

  // 6. Task Lists (- [ ] / - [x])
  html = html.replace(/^[\s]*[-*] \[([ xX])\] (.*?)$/gm, (match, checked, taskText) => {
    const isChecked = checked.toLowerCase() === 'x';
    return `<div class="chat-task-item ${isChecked ? 'completed' : ''}">
      <span class="chat-task-checkbox ${isChecked ? 'checked' : 'unchecked'}">${isChecked ? '☑' : '☐'}</span>
      <span class="task-label">${taskText}</span>
    </div>`;
  });

  // 7. Unordered and Ordered Lists
  html = html.replace(/^[\s]*[-*] (.*?)$/gm, '<li>$1</li>');
  html = html.replace(/((?:<li>.*?<\/li>\s*)+)/gs, '<ul>$1</ul>');

  // 8. Math Formulas: $$...$$ and $...$
  html = html.replace(/\$\$([\s\S]*?)\$\$/g, (match, formula) => {
    return `<div class="chat-math-block font-mono">$$\ ${formula.trim()}\ $$</div>`;
  });
  html = html.replace(/\$([^\$\n]+)\$/g, (match, formula) => {
    return `<span class="chat-math-inline font-mono">${formula.trim()}</span>`;
  });

  // 9. Images, Audio & Video
  html = html.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (match, alt, rawUrl) => {
    const cleanUrl = rawUrl.trim();
    const resolvedUrl = resolveMediaUrl(cleanUrl);
    const fileName = cleanUrl.split(/[/\\]/).pop().split('?')[0];

    // Audio
    if (cleanUrl.match(/\.(mp3|wav|ogg|m4a)$/i)) {
      return `<div class="media-card audio-card">
        <audio controls preload="metadata" src="${resolvedUrl}"></audio>
      </div>`;
    }

    // Video
    if (cleanUrl.match(/\.(mp4|webm|mov|mkv)$/i)) {
      return `<div class="media-card video-card">
        <video controls preload="metadata" src="${resolvedUrl}"></video>
      </div>`;
    }

    // Image Card with Zoom Lightbox
    return `
      <div class="chat-image-card">
        <div class="chat-image-header">
          <div class="chat-image-title">
            <span>🖼️</span>
            <span>${escapeHtml(alt || fileName || 'Image Preview')}</span>
          </div>
          <div class="chat-image-actions">
            <button class="table-action-btn" onclick="openImageLightbox('${resolvedUrl}', '${escapeJs(alt || fileName)}')">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/></svg>
              <span>Zoom</span>
            </button>
            <a class="table-action-btn" href="${resolvedUrl}" download="${escapeHtml(fileName || 'image')}" target="_blank">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
              <span>Download</span>
            </a>
          </div>
        </div>
        <div class="chat-image-preview-wrapper">
          <img src="${resolvedUrl}" alt="${escapeHtml(alt)}" data-original-src="${escapeHtml(cleanUrl)}" class="chat-image-element" onclick="openImageLightbox(this.src, '${escapeJs(alt || fileName)}')" onerror="handleChatImageError(this, '${escapeJs(alt || fileName)}')" loading="lazy" />
        </div>
      </div>
    `;
  });

  // 10. Inline code
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');

  // 11. Bold, Italics & Strikethrough
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  html = html.replace(/~~([^~]+)~~/g, '<del>$1</del>');

  // 12. Links
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

  // 13. Horizontal Rule
  html = html.replace(/^---$/gm, '<hr style="border:none;border-top:1px solid rgba(255,255,255,0.08);margin:16px 0;">');

  // 14. Restore protected tables and code blocks
  tableBlocks.forEach((tb, i) => {
    html = html.replace(`%%%TABLE_BLOCK_${i}%%%`, tb);
  });
  codeBlocks.forEach((cb, i) => {
    html = html.replace(`%%%CODE_BLOCK_${i}%%%`, cb);
  });

  // 15. Paragraphs
  html = html.split('\n\n').map(p => {
    p = p.trim();
    if (!p) return '';
    if (p.startsWith('<div') || p.startsWith('<table') || p.startsWith('<ul') || p.startsWith('<ol') || p.startsWith('<h') || p.startsWith('<blockquote') || p.startsWith('<hr')) {
      return p;
    }
    return `<p>${p.replace(/\n/g, '<br>')}</p>`;
  }).filter(Boolean).join('');

  // Prepend collapsible thinking box if present
  if (extractedThinking.trim()) {
    const thinkBoxHtml = `
      <div class="thinking-box collapsed">
        <div class="thinking-header" onclick="this.parentElement.classList.toggle('collapsed'); this.querySelector('.toggle-text').textContent = this.parentElement.classList.contains('collapsed') ? 'Show' : 'Hide';">
          <div class="thinking-title">
            <span class="thinking-brain-icon">🧠</span>
            <span class="thinking-label">Thought Process</span>
            <span class="thinking-timer done">Reasoning</span>
          </div>
          <div class="thinking-toggle">
            <span class="toggle-text">Show</span>
            <svg class="chevron-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>
          </div>
        </div>
        <div class="thinking-content">${escapeHtml(extractedThinking.trim())}</div>
      </div>
    `;
    return thinkBoxHtml + html;
  }

  return html;
}

// --- Dedicated Automated Browser (Microsoft Edge) Frontend Logic ---
let activeBrowserDrawerTab = 'elements';
let isBrowserScreencastActive = false;
let latestBrowserElements = [];
let isInspectOverlayActive = false;
let isNativeScaleActive = false;
let isMouseDownOnViewport = false;
let dragStartX = 0;
let dragStartY = 0;
let lastMouseMoveThrottled = 0;

function handleBrowserFrame(payload) {
  if (!payload || !payload.data) return;
  const imgEl = document.getElementById('browserLiveScreenshot');
  if (imgEl) {
    imgEl.src = `data:image/jpeg;base64,${payload.data}`;
    const emptyOverlay = document.getElementById('browserEmptyOverlay');
    if (emptyOverlay) emptyOverlay.classList.add('hidden');
  }
}

function startBrowserScreencast() {
  isBrowserScreencastActive = true;
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({
      type: 'browser_start_screencast',
      payload: { format: 'jpeg', quality: 80, maxWidth: 1280, maxHeight: 800, everyNthFrame: 1 }
    }));
  } else {
    fetch('/api/browser/screencast/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format: 'jpeg', quality: 80, maxWidth: 1280, maxHeight: 800 })
    }).catch(() => {});
  }
}

function stopBrowserScreencast() {
  isBrowserScreencastActive = false;
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'browser_stop_screencast' }));
  } else {
    fetch('/api/browser/screencast/stop', { method: 'POST' }).catch(() => {});
  }
}

function sendBrowserMouseEvent(mouseData) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'browser_mouse_event', payload: mouseData }));
  } else {
    fetch('/api/browser/mouse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(mouseData)
    }).catch(() => {});
  }
}

function sendBrowserKeyEvent(keyData) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'browser_key_event', payload: keyData }));
  } else {
    fetch('/api/browser/key-event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(keyData)
    }).catch(() => {});
  }
}

function sendBrowserPaste(text) {
  if (!text) return;
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'browser_paste', payload: { text } }));
  } else {
    fetch('/api/browser/paste', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text })
    }).catch(() => {});
  }
}

function getViewportPageCoords(e, imgEl) {
  const rect = imgEl.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;

  const naturalW = imgEl.naturalWidth || 1280;
  const naturalH = imgEl.naturalHeight || 800;

  const clientX = e.clientX - rect.left;
  const clientY = e.clientY - rect.top;

  const pageX = Math.round((clientX / rect.width) * naturalW);
  const pageY = Math.round((clientY / rect.height) * naturalH);

  return {
    x: Math.max(0, Math.min(naturalW, pageX)),
    y: Math.max(0, Math.min(naturalH, pageY)),
    localX: clientX,
    localY: clientY,
    naturalW,
    naturalH,
    scaleX: rect.width / naturalW,
    scaleY: rect.height / naturalH
  };
}

function getMouseButtonName(btnCode) {
  if (btnCode === 2) return 'right';
  if (btnCode === 1) return 'middle';
  return 'left';
}

function setupDedicatedBrowser() {
  const navBtn = document.getElementById('browserNavigateBtn');
  const backBtn = document.getElementById('browserBackBtn');
  const fwdBtn = document.getElementById('browserForwardBtn');
  const reloadBtn = document.getElementById('browserReloadBtn');
  const shotBtn = document.getElementById('browserScreenshotBtn');
  const domBtn = document.getElementById('browserDomBtn');
  const urlInput = document.getElementById('browserUrlInput');
  const sessionView = document.getElementById('browserSessionView');
  const iframeView = document.getElementById('previewFrame');
  const btnSession = document.getElementById('btnViewSession');
  const btnIframe = document.getElementById('btnViewIframe');
  const imgEl = document.getElementById('browserLiveScreenshot');
  const renderArea = document.getElementById('browserRenderArea');
  const wrapper = document.getElementById('browserViewportWrapper');
  const keyCapture = document.getElementById('browserKeyCapture');
  const kbdBadge = document.getElementById('browserKbdStatusBadge');
  const coordBadge = document.getElementById('browserCoordBadge');
  const dragBox = document.getElementById('browserDragBox');
  const hoverTooltip = document.getElementById('browserHoverTooltip');

  // Quick Action Buttons
  const btnTab = document.getElementById('btnQuickTab');
  const btnEnter = document.getElementById('btnQuickEnter');
  const btnBackspace = document.getElementById('btnQuickBackspace');
  const btnSelectAll = document.getElementById('btnQuickSelectAll');
  const btnPaste = document.getElementById('btnQuickPaste');
  const btnEsc = document.getElementById('btnQuickEsc');
  const btnInspect = document.getElementById('btnToggleInspectOverlay');
  const btnScale = document.getElementById('btnToggleViewportScale');

  // Address bar navigation
  if (navBtn && urlInput) {
    navBtn.onclick = () => navigateBrowser(urlInput.value);
    urlInput.onkeydown = (e) => {
      if (e.key === 'Enter') navigateBrowser(urlInput.value);
    };
  }

  if (backBtn) backBtn.onclick = () => triggerBrowserAction('/api/browser/back');
  if (fwdBtn) fwdBtn.onclick = () => triggerBrowserAction('/api/browser/forward');
  if (reloadBtn) reloadBtn.onclick = () => triggerBrowserAction('/api/browser/refresh');
  if (shotBtn) shotBtn.onclick = () => triggerBrowserAction('/api/browser/screenshot');
  if (domBtn) domBtn.onclick = () => refreshBrowserState();

  // Focus & Keyboard Capture on Viewport
  const activateKeyboard = () => {
    if (kbdBadge) {
      kbdBadge.classList.add('active');
      kbdBadge.textContent = '🟢 Keyboard Active • Typing into page';
    }
    if (wrapper) wrapper.classList.add('has-keyboard-focus');
    if (keyCapture) keyCapture.focus({ preventScroll: true });
  };

  const deactivateKeyboard = () => {
    if (kbdBadge) {
      kbdBadge.classList.remove('active');
      kbdBadge.textContent = '⌨️ Click screen to type';
    }
    if (wrapper) wrapper.classList.remove('has-keyboard-focus');
  };

  if (wrapper) {
    wrapper.addEventListener('focus', activateKeyboard);
    wrapper.addEventListener('blur', deactivateKeyboard);
  }

  // --- Interactive Mouse Handlers on Viewport Image ---
  if (imgEl && wrapper) {
    // 1. Mouse Down
    imgEl.addEventListener('mousedown', (e) => {
      activateKeyboard();
      const coords = getViewportPageCoords(e, imgEl);
      if (!coords) return;

      isMouseDownOnViewport = true;
      dragStartX = coords.localX;
      dragStartY = coords.localY;

      createClickRipple(coords.localX, coords.localY);

      sendBrowserMouseEvent({
        type: 'mousedown',
        x: coords.x,
        y: coords.y,
        button: getMouseButtonName(e.button),
        clickCount: e.detail || 1
      });
    });

    // 2. Mouse Move (Dynamic Cursor, Hover & Dragging)
    imgEl.addEventListener('mousemove', (e) => {
      const coords = getViewportPageCoords(e, imgEl);
      if (!coords) return;

      // Update Coordinate Badge
      if (coordBadge) {
        coordBadge.textContent = `X: ${coords.x}, Y: ${coords.y}`;
        coordBadge.classList.remove('hidden');
      }

      // Dynamic cursor update based on indexed elements
      let matchedTag = null;
      if (latestBrowserElements && latestBrowserElements.length > 0) {
        for (const el of latestBrowserElements) {
          const halfW = (el.width || 20) / 2;
          const halfH = (el.height || 20) / 2;
          if (
            coords.x >= (el.x - halfW) && coords.x <= (el.x + halfW) &&
            coords.y >= (el.y - halfH) && coords.y <= (el.y + halfH)
          ) {
            matchedTag = el;
            break;
          }
        }
      }

      if (matchedTag) {
        const tag = (matchedTag.tag || '').toLowerCase();
        const role = (matchedTag.role || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || role === 'textbox') {
          imgEl.className = 'live-viewport-img cursor-text';
        } else if (tag === 'a' || tag === 'button' || tag === 'select' || role === 'button' || role === 'link') {
          imgEl.className = 'live-viewport-img cursor-pointer';
        } else {
          imgEl.className = 'live-viewport-img';
        }

        if (hoverTooltip && isInspectOverlayActive) {
          hoverTooltip.textContent = `[${matchedTag.id}] <${matchedTag.tag}> ${matchedTag.text || matchedTag.placeholder || ''}`;
          hoverTooltip.classList.remove('hidden');
        }
      } else {
        imgEl.className = 'live-viewport-img';
        if (hoverTooltip) hoverTooltip.classList.add('hidden');
      }

      // Drag selection visual box
      if (isMouseDownOnViewport && dragBox) {
        const minX = Math.min(dragStartX, coords.localX);
        const minY = Math.min(dragStartY, coords.localY);
        const width = Math.abs(coords.localX - dragStartX);
        const height = Math.abs(coords.localY - dragStartY);

        dragBox.style.left = `${minX}px`;
        dragBox.style.top = `${minY}px`;
        dragBox.style.width = `${width}px`;
        dragBox.style.height = `${height}px`;
        dragBox.classList.remove('hidden');

        sendBrowserMouseEvent({
          type: 'mousemove',
          x: coords.x,
          y: coords.y,
          button: 'left'
        });
      } else {
        // Throttled mouse hover
        const now = Date.now();
        if (now - lastMouseMoveThrottled > 40) {
          lastMouseMoveThrottled = now;
          sendBrowserMouseEvent({
            type: 'mousemove',
            x: coords.x,
            y: coords.y,
            button: 'none'
          });
        }
      }
    });

    // 3. Mouse Up
    imgEl.addEventListener('mouseup', (e) => {
      const coords = getViewportPageCoords(e, imgEl);
      if (coords) {
        sendBrowserMouseEvent({
          type: 'mouseup',
          x: coords.x,
          y: coords.y,
          button: getMouseButtonName(e.button),
          clickCount: e.detail || 1
        });
      }
      isMouseDownOnViewport = false;
      if (dragBox) dragBox.classList.add('hidden');
    });

    // 4. Single Click
    imgEl.addEventListener('click', (e) => {
      const coords = getViewportPageCoords(e, imgEl);
      if (!coords) return;

      sendBrowserMouseEvent({
        type: 'click',
        x: coords.x,
        y: coords.y,
        button: getMouseButtonName(e.button),
        clickCount: 1
      });
    });

    // 5. Double Click
    imgEl.addEventListener('dblclick', (e) => {
      const coords = getViewportPageCoords(e, imgEl);
      if (!coords) return;

      sendBrowserMouseEvent({
        type: 'click',
        x: coords.x,
        y: coords.y,
        button: 'left',
        clickCount: 2
      });
    });

    // 6. Right-Click Context Menu
    imgEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      activateKeyboard();
      const coords = getViewportPageCoords(e, imgEl);
      if (!coords) return;

      createClickRipple(coords.localX, coords.localY);
      sendBrowserMouseEvent({
        type: 'click',
        x: coords.x,
        y: coords.y,
        button: 'right',
        clickCount: 1
      });
    });

    // 7. Mouse Wheel Scrolling
    imgEl.addEventListener('wheel', (e) => {
      e.preventDefault();
      const coords = getViewportPageCoords(e, imgEl);
      if (!coords) return;

      sendBrowserMouseEvent({
        type: 'wheel',
        x: coords.x,
        y: coords.y,
        deltaX: e.deltaX,
        deltaY: e.deltaY
      });
    }, { passive: false });

    // 8. Mouse Leave
    imgEl.addEventListener('mouseleave', () => {
      if (coordBadge) coordBadge.classList.add('hidden');
      if (dragBox) dragBox.classList.add('hidden');
      if (hoverTooltip) hoverTooltip.classList.add('hidden');
      if (isMouseDownOnViewport) {
        sendBrowserMouseEvent({ type: 'mouseup', x: 0, y: 0, button: 'left' });
        isMouseDownOnViewport = false;
      }
    });
  }

  // --- Interactive Physical Keyboard Handlers ---
  const handleKeyInteraction = (e) => {
    // If typing in address bar or an external input, ignore
    if (e.target && e.target.id === 'browserUrlInput') return;

    // Intercept keys that navigate or scroll the host page
    const interceptedKeys = [
      'Backspace', 'Tab', 'Enter', 'Escape', 'Delete',
      'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
      'Home', 'End', 'PageUp', 'PageDown', ' '
    ];

    const isModifierAction = (e.ctrlKey || e.metaKey) && ['a', 'c', 'v', 'x', 'z', 'y'].includes((e.key || '').toLowerCase());
    const isPrintable = e.key && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;

    if (interceptedKeys.includes(e.key) || isModifierAction || isPrintable) {
      e.preventDefault();
    }

    // Prevent duplicate propagation
    e.stopPropagation();

    // Ctrl+V paste handling
    if ((e.ctrlKey || e.metaKey) && (e.key === 'v' || e.key === 'V')) {
      if (navigator.clipboard && navigator.clipboard.readText) {
        navigator.clipboard.readText().then(text => {
          if (text) sendBrowserPaste(text);
        }).catch(() => {
          sendBrowserKeyEvent({ type: 'keydown', key: 'v', ctrlKey: true });
        });
      } else {
        sendBrowserKeyEvent({ type: 'keydown', key: 'v', ctrlKey: true });
      }
      return;
    }

    // Ctrl shortcut handling
    if (isModifierAction) {
      sendBrowserKeyEvent({
        type: 'keydown',
        key: e.key,
        code: e.code,
        ctrlKey: true
      });
      return;
    }

    // Printable character input
    if (isPrintable) {
      sendBrowserKeyEvent({
        type: 'keydown',
        key: e.key,
        code: e.code,
        text: e.key
      });
      return;
    }

    // Functional & special keys
    if (e.key) {
      sendBrowserKeyEvent({
        type: 'keydown',
        key: e.key,
        code: e.code,
        altKey: e.altKey,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey
      });
    }
  };

  // Attach keydown ONLY to wrapper to avoid duplicate events bubbling from keyCapture
  if (wrapper) wrapper.addEventListener('keydown', handleKeyInteraction);
  if (keyCapture) {
    keyCapture.addEventListener('paste', (e) => {
      e.preventDefault();
      const text = (e.clipboardData || window.clipboardData)?.getData('text');
      if (text) sendBrowserPaste(text);
    });
    keyCapture.addEventListener('input', (e) => {
      // Clear keyCapture without typing duplicate characters into browser
      e.target.value = '';
    });
  }

  // --- Quick Action Buttons Setup ---
  if (btnTab) btnTab.onclick = () => { activateKeyboard(); sendBrowserKeyEvent({ key: 'Tab' }); };
  if (btnEnter) btnEnter.onclick = () => { activateKeyboard(); sendBrowserKeyEvent({ key: 'Enter' }); };
  if (btnBackspace) btnBackspace.onclick = () => { activateKeyboard(); sendBrowserKeyEvent({ key: 'Backspace' }); };
  if (btnSelectAll) btnSelectAll.onclick = () => { activateKeyboard(); sendBrowserKeyEvent({ key: 'a', ctrlKey: true }); };
  if (btnEsc) btnEsc.onclick = () => { activateKeyboard(); sendBrowserKeyEvent({ key: 'Escape' }); };
  if (btnPaste) {
    btnPaste.onclick = async () => {
      activateKeyboard();
      try {
        if (navigator.clipboard && navigator.clipboard.readText) {
          const text = await navigator.clipboard.readText();
          if (text) sendBrowserPaste(text);
        } else {
          const text = prompt('Paste text to send into browser:');
          if (text) sendBrowserPaste(text);
        }
      } catch (err) {
        const text = prompt('Paste text to send into browser:');
        if (text) sendBrowserPaste(text);
      }
    };
  }

  // Inspect Elements Overlay Toggle
  if (btnInspect) {
    btnInspect.onclick = () => {
      isInspectOverlayActive = !isInspectOverlayActive;
      btnInspect.classList.toggle('active', isInspectOverlayActive);
      const overlay = document.getElementById('browserElementsOverlay');
      if (overlay) {
        overlay.classList.toggle('hidden', !isInspectOverlayActive);
        if (isInspectOverlayActive) {
          renderBrowserElementsOverlay(latestBrowserElements);
        }
      }
    };
  }

  // Viewport Scale Toggle (Fit Screen vs 1:1 Native Resolution)
  if (btnScale && renderArea) {
    btnScale.onclick = () => {
      isNativeScaleActive = !isNativeScaleActive;
      renderArea.classList.toggle('mode-fit', !isNativeScaleActive);
      renderArea.classList.toggle('mode-native', isNativeScaleActive);
      btnScale.classList.toggle('active', isNativeScaleActive);
      btnScale.textContent = isNativeScaleActive ? '⛶ 1:1 Native' : '⛶ Fit Screen';
      if (isInspectOverlayActive) {
        renderBrowserElementsOverlay(latestBrowserElements);
      }
    };
  }

  // View toggle: Agent Session vs Transparent Proxy Iframe
  if (btnSession && btnIframe) {
    btnSession.onclick = () => {
      btnSession.classList.add('active');
      btnIframe.classList.remove('active');
      sessionView.classList.remove('hidden');
      iframeView.classList.add('hidden');
      startBrowserScreencast();
    };
    btnIframe.onclick = () => {
      btnIframe.classList.add('active');
      btnSession.classList.remove('active');
      sessionView.classList.add('hidden');
      iframeView.classList.remove('hidden');
      stopBrowserScreencast();
      const val = (urlInput.value || '').trim();
      if (val && val !== 'about:blank') {
        if (val.startsWith('http://') || val.startsWith('https://')) {
          iframeView.src = `/api/browser/proxy?url=${encodeURIComponent(val)}`;
        } else {
          iframeView.src = val;
        }
      }
    };
  }

  // Drawer tabs
  document.querySelectorAll('.drawer-tab').forEach(tab => {
    tab.onclick = () => {
      document.querySelectorAll('.drawer-tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.drawer-tab-content').forEach(c => c.classList.add('hidden'));
      tab.classList.add('active');
      activeBrowserDrawerTab = tab.dataset.drawertab;
      const targetContent = document.getElementById(`drawertab-${activeBrowserDrawerTab}`);
      if (targetContent) targetContent.classList.remove('hidden');
    };
  });

  const closeDrawer = document.getElementById('closeDrawerBtn');
  if (closeDrawer) {
    closeDrawer.onclick = () => {
      const drawer = document.getElementById('browserDrawer');
      drawer.classList.toggle('hidden');
    };
  }
}

function createClickRipple(x, y) {
  const overlay = document.getElementById('browserClickOverlay');
  if (!overlay) return;
  const ripple = document.createElement('div');
  ripple.className = 'click-ripple';
  ripple.style.left = `${x}px`;
  ripple.style.top = `${y}px`;
  overlay.appendChild(ripple);
  setTimeout(() => ripple.remove(), 650);
}

async function navigateBrowser(targetUrl) {
  if (!targetUrl) return;
  const statusEl = document.getElementById('browserLiveStatus');
  if (statusEl) statusEl.textContent = 'Navigating...';

  try {
    const res = await fetch('/api/browser/navigate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: targetUrl })
    });
    const data = await res.json();
    if (data.success) {
      updateBrowserUI(data);
    }
  } catch (err) {
    console.error('Browser navigation failed:', err);
  } finally {
    if (statusEl) statusEl.textContent = 'Interactive • 1280×800';
  }
}

async function triggerBrowserAction(endpoint) {
  try {
    const res = await fetch(endpoint, { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      updateBrowserUI(data);
    }
  } catch (err) {
    console.error(`Browser action ${endpoint} error:`, err);
  }
}

async function refreshBrowserState() {
  try {
    const res = await fetch('/api/browser/state');
    const state = await res.json();
    updateBrowserUI(state);
  } catch (err) {}
}

function updateBrowserUI(state) {
  if (!state) return;

  const urlInput = document.getElementById('browserUrlInput');
  const titleEl = document.getElementById('browserPageTitle');
  const statusEl = document.getElementById('browserLiveStatus');
  const imgEl = document.getElementById('browserLiveScreenshot');
  const emptyOverlay = document.getElementById('browserEmptyOverlay');

  if (urlInput && state.url && state.url !== 'about:blank') {
    urlInput.value = state.url;
  }
  if (titleEl) {
    titleEl.textContent = state.title || state.url || 'Microsoft Edge Viewport';
  }
  if (statusEl) {
    statusEl.textContent = 'Interactive • 1280×800';
  }
  if (imgEl && !isBrowserScreencastActive) {
    imgEl.src = `/api/browser/preview?t=${Date.now()}`;
    if (emptyOverlay) emptyOverlay.classList.add('hidden');
  }

  // Update elements list in drawer & interactive overlay
  if (state.interactiveElements) {
    latestBrowserElements = state.interactiveElements;
    renderBrowserDomElements(state.interactiveElements);
    if (isInspectOverlayActive) {
      renderBrowserElementsOverlay(state.interactiveElements);
    }
  }
}

function renderBrowserElementsOverlay(elements) {
  const overlay = document.getElementById('browserElementsOverlay');
  const imgEl = document.getElementById('browserLiveScreenshot');
  if (!overlay || !imgEl) return;
  overlay.innerHTML = '';
  if (!isInspectOverlayActive || !elements || elements.length === 0) return;

  const rect = imgEl.getBoundingClientRect();
  const scaleX = rect.width / (imgEl.naturalWidth || 1280);
  const scaleY = rect.height / (imgEl.naturalHeight || 800);

  elements.forEach(el => {
    if (!el.inViewport) return;
    const tag = document.createElement('div');
    tag.className = 'element-highlight-tag';
    const left = (el.x - (el.width || 20) / 2) * scaleX;
    const top = (el.y - (el.height || 20) / 2) * scaleY;
    const width = (el.width || 20) * scaleX;
    const height = (el.height || 20) * scaleY;

    tag.style.left = `${left}px`;
    tag.style.top = `${top}px`;
    tag.style.width = `${width}px`;
    tag.style.height = `${height}px`;

    const badge = document.createElement('span');
    badge.className = 'element-highlight-badge';
    badge.textContent = `[${el.id}] ${el.tag}`;
    tag.appendChild(badge);

    overlay.appendChild(tag);
  });
}

function renderBrowserDomElements(elements) {
  const container = document.getElementById('domElementsList');
  const countEl = document.getElementById('domElementsCount');
  if (countEl) countEl.textContent = elements.length;
  if (!container) return;

  if (elements.length === 0) {
    container.innerHTML = '<p class="empty-hint">No interactive DOM elements found on page.</p>';
    return;
  }

  container.innerHTML = elements.map(el => `
    <div class="dom-element-row" title="Click to dispatch browser_click on [${el.id}]" onclick="dispatchBrowserClick(${el.id})">
      <span class="dom-tag-id">[${el.id}]</span>
      <span class="dom-tag-name">&lt;${escapeHtml(el.tag)}${el.type ? ` type="${el.type}"` : ''}&gt;</span>
      <span class="dom-tag-text">${escapeHtml(el.text || el.placeholder || el.name || el.ariaLabel || el.href || '')}</span>
      ${!el.inViewport ? '<span style="font-size:10px; color:#f59e0b; margin-left:auto;">[out-of-view]</span>' : ''}
    </div>
  `).join('');
}

async function dispatchBrowserClick(id) {
  try {
    const res = await fetch('/api/browser/click', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id })
    });
    const data = await res.json();
    if (data.success) {
      updateBrowserUI(data);
    }
  } catch (err) {
    console.error('Click error:', err);
  }
}

function appendBrowserConsoleLog(log) {
  const container = document.getElementById('browserConsoleLogsList');
  const countEl = document.getElementById('consoleLogsCount');
  if (!container) return;

  if (container.querySelector('.empty-hint')) {
    container.innerHTML = '';
  }

  const row = document.createElement('div');
  row.style.cssText = 'padding: 3px 6px; border-bottom: 1px solid rgba(255,255,255,0.05); font-size: 11px;';
  const color = log.level === 'ERROR' ? '#f87171' : log.level === 'WARN' ? '#fbbf24' : '#94a3b8';
  row.innerHTML = `<span style="color:${color}; font-weight:700;">[${log.level}]</span> <span style="color:#e2e8f0;">${escapeHtml(log.message)}</span>`;
  container.appendChild(row);
  if (countEl) countEl.textContent = container.children.length;
}

// --- Side-by-Side Split Mode & Native Edge Window Support ---
let isSplitModeActive = false;

function setupSplitMode() {
  const toggleBtn = document.getElementById('toggleSplitViewBtn');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => toggleSplitMode());
  }

  // Hotkey: Ctrl+B to toggle Side-by-Side view anytime
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'b' || e.key === 'B')) {
      e.preventDefault();
      toggleSplitMode();
    }
  });

  // Native Edge visible window toggle
  const nativeBtn = document.getElementById('btnToggleNativeEdge');
  if (nativeBtn) {
    nativeBtn.addEventListener('click', toggleNativeEdgeWindow);
    checkNativeEdgeStatus();
  }
}

function toggleSplitMode(forceState) {
  const main = document.querySelector('.app-main');
  const toggleBtn = document.getElementById('toggleSplitViewBtn');
  const btnText = document.getElementById('splitViewBtnText');

  isSplitModeActive = forceState !== undefined ? forceState : !isSplitModeActive;

  if (isSplitModeActive) {
    main.classList.add('split-mode');
    if (toggleBtn) toggleBtn.classList.add('active-split');
    if (btnText) btnText.textContent = 'Exit Split';
    // Ensure both chat and preview panels are active simultaneously
    document.getElementById('panel-chat').classList.add('active');
    document.getElementById('panel-preview').classList.add('active');
    refreshBrowserState();
    startBrowserScreencast();
  } else {
    main.classList.remove('split-mode');
    if (toggleBtn) toggleBtn.classList.remove('active-split');
    if (btnText) btnText.textContent = 'Side-by-Side';
    // Restore single active tab
    const activeTab = document.querySelector('.nav-tab.active');
    const tabName = activeTab ? activeTab.dataset.tab : 'chat';
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
    const target = document.getElementById(`panel-${tabName}`);
    if (target) target.classList.add('active');
    if (tabName !== 'preview') {
      stopBrowserScreencast();
    }
  }
}

async function checkNativeEdgeStatus() {
  const btn = document.getElementById('btnToggleNativeEdge');
  if (!btn) return;
  try {
    const res = await fetch('/api/browser/mode');
    const data = await res.json();
    if (!data.headless) {
      btn.classList.add('active');
      btn.textContent = '🖥️ Native Edge (Visible)';
      btn.style.color = '#38bdf8';
    } else {
      btn.classList.remove('active');
      btn.textContent = '🖥️ Native Edge';
      btn.style.color = '';
    }
  } catch (e) {}
}

async function toggleNativeEdgeWindow() {
  const btn = document.getElementById('btnToggleNativeEdge');
  try {
    const statusRes = await fetch('/api/browser/mode');
    const statusData = await statusRes.json();
    const newHeadless = !statusData.headless;

    const res = await fetch('/api/browser/mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ headless: newHeadless })
    });
    const result = await res.json();
    if (!result.headless) {
      if (btn) {
        btn.classList.add('active');
        btn.textContent = '🖥️ Native Edge (Visible)';
        btn.style.color = '#38bdf8';
      }
      appendAssistantNotification('🌐 **Microsoft Edge Native Window Opened Side-by-Side on Desktop.**\nYou can now see the agent control the browser directly in the visible Edge window.');
    } else {
      if (btn) {
        btn.classList.remove('active');
        btn.textContent = '🖥️ Native Edge';
        btn.style.color = '';
      }
      appendAssistantNotification('🌐 **Microsoft Edge set to Headless.** Embedded side-by-side preview continues streaming.');
    }
    refreshBrowserState();
  } catch (err) {
    console.error('Failed to toggle native Edge window:', err);
  }
}

// ==========================================================================
// AUDIO ENGINE (Web Audio API Synthesizer)
// ==========================================================================
let audioEngine = {
  ctx: null,
  enabled: localStorage.getItem('harness_sound_enabled') !== 'false',

  init() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    } catch (e) {}
  },

  playBlip() {
    if (!this.enabled) return;
    try {
      if (!this.ctx) this.init();
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') this.ctx.resume();

      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, this.ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, this.ctx.currentTime + 0.08);

      gain.gain.setValueAtTime(0.06, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.08);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      osc.stop(this.ctx.currentTime + 0.08);
    } catch (e) {}
  },

  playTool() {
    if (!this.enabled) return;
    try {
      if (!this.ctx) this.init();
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') this.ctx.resume();

      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(650, this.ctx.currentTime);
      osc.frequency.setValueAtTime(780, this.ctx.currentTime + 0.03);

      gain.gain.setValueAtTime(0.04, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.06);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      osc.stop(this.ctx.currentTime + 0.06);
    } catch (e) {}
  },

  playSuccess() {
    if (!this.enabled) return;
    try {
      if (!this.ctx) this.init();
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') this.ctx.resume();

      const notes = [523.25, 659.25, 783.99]; // C5, E5, G5
      notes.forEach((freq, i) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, this.ctx.currentTime + i * 0.07);

        gain.gain.setValueAtTime(0.06, this.ctx.currentTime + i * 0.07);
        gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + i * 0.07 + 0.18);

        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(this.ctx.currentTime + i * 0.07);
        osc.stop(this.ctx.currentTime + i * 0.07 + 0.18);
      });
    } catch (e) {}
  },

  playError() {
    if (!this.enabled) return;
    try {
      if (!this.ctx) this.init();
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') this.ctx.resume();

      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, this.ctx.currentTime);
      osc.frequency.linearRampToValueAtTime(140, this.ctx.currentTime + 0.15);

      gain.gain.setValueAtTime(0.05, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.15);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      osc.stop(this.ctx.currentTime + 0.15);
    } catch (e) {}
  }
};

function setupAudioEngine() {
  updateSoundButtonUI();
}

function toggleSoundFX() {
  audioEngine.enabled = !audioEngine.enabled;
  localStorage.setItem('harness_sound_enabled', String(audioEngine.enabled));
  updateSoundButtonUI();
  if (audioEngine.enabled) audioEngine.playSuccess();
}

function updateSoundButtonUI() {
  const btn = document.getElementById('toggleSoundBtn');
  if (!btn) return;
  if (audioEngine.enabled) {
    btn.className = 'icon-btn sound-active';
    btn.title = 'Sound FX: Enabled (Click to Mute)';
  } else {
    btn.className = 'icon-btn sound-muted';
    btn.title = 'Sound FX: Muted (Click to Enable)';
  }
}

// ==========================================================================
// SKILLS & TOOLS HUB MODULE
// ==========================================================================
let cachedSkills = [];
let activeSkillCategory = 'all';

function setupSkillsTab() {
  const refreshBtn = document.getElementById('btnRefreshSkills');
  if (refreshBtn) refreshBtn.addEventListener('click', loadSkillsHub);

  const newSkillBtn = document.getElementById('btnCreateSkillModal');
  if (newSkillBtn) newSkillBtn.addEventListener('click', openCreateSkillModal);

  const closeCreateSkillBtn = document.getElementById('closeCreateSkillModalBtn');
  if (closeCreateSkillBtn) closeCreateSkillBtn.addEventListener('click', closeCreateSkillModal);

  const cancelCreateSkillBtn = document.getElementById('cancelCreateSkillBtn');
  if (cancelCreateSkillBtn) cancelCreateSkillBtn.addEventListener('click', closeCreateSkillModal);

  const saveSkillBtn = document.getElementById('saveCustomSkillBtn');
  if (saveSkillBtn) saveSkillBtn.addEventListener('click', handleSaveCustomSkill);

  // Search input
  const searchInput = document.getElementById('skillsSearchInput');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      renderSkillsGrid();
    });
  }

  // Category filter tabs
  const catTabs = document.querySelectorAll('#skillsCategoryTabs .cat-pill');
  catTabs.forEach(pill => {
    pill.addEventListener('click', () => {
      catTabs.forEach(p => p.classList.remove('active'));
      pill.classList.add('active');
      activeSkillCategory = pill.dataset.cat;
      renderSkillsGrid();
    });
  });

  // Direct tool trigger buttons
  const runTestsBtn = document.getElementById('directRunTestsBtn');
  if (runTestsBtn) runTestsBtn.addEventListener('click', () => executeDirectTool('run_tests', {}, 'Test Suite Execution'));

  const secretScanBtn = document.getElementById('directSecretScanBtn');
  if (secretScanBtn) secretScanBtn.addEventListener('click', () => executeDirectTool('secret_scan', {}, 'Security & Secret Scan'));

  const codeLintBtn = document.getElementById('directCodeLintBtn');
  if (codeLintBtn) codeLintBtn.addEventListener('click', () => executeDirectTool('code_lint', {}, 'Code Linter Execution'));

  const sysInfoBtn = document.getElementById('directSystemInfoBtn');
  if (sysInfoBtn) sysInfoBtn.addEventListener('click', () => executeDirectTool('system_info', {}, 'Windows System Telemetry'));

  const closeToolOutputBtn = document.getElementById('closeDirectToolOutputBtn');
  if (closeToolOutputBtn) {
    closeToolOutputBtn.addEventListener('click', () => {
      document.getElementById('directToolOutputPanel').classList.add('hidden');
    });
  }
}

async function loadSkillsHub() {
  const container = document.getElementById('skillsGridContainer');
  if (!container) return;

  try {
    const res = await fetch('/api/skills');
    const data = await res.json();
    cachedSkills = data.skills || (Array.isArray(data) ? data : []);

    const badge = document.getElementById('skillsCountBadge');
    if (badge) badge.textContent = cachedSkills.length;

    renderSkillsGrid();
  } catch (err) {
    container.innerHTML = `<div class="empty-hint" style="color: #ef4444;">Failed to load skills: ${escapeHtml(err.message)}</div>`;
  }
}

function renderSkillsGrid() {
  const container = document.getElementById('skillsGridContainer');
  if (!container) return;

  const searchInput = document.getElementById('skillsSearchInput');
  const query = (searchInput ? searchInput.value : '').toLowerCase().trim();

  let filtered = cachedSkills.filter(skill => {
    const matchCat = activeSkillCategory === 'all' || (skill.category || '').toLowerCase() === activeSkillCategory;
    if (!matchCat) return false;
    if (!query) return true;
    const matchName = (skill.name || '').toLowerCase().includes(query);
    const matchDesc = (skill.description || '').toLowerCase().includes(query);
    const matchId = (skill.id || '').toLowerCase().includes(query);
    const matchTags = (skill.tags || []).some(t => t.toLowerCase().includes(query));
    return matchName || matchDesc || matchId || matchTags;
  });

  if (filtered.length === 0) {
    container.innerHTML = `<div class="empty-hint" style="grid-column: 1 / -1; padding: 40px; text-align: center;">No matching skills found for category "${activeSkillCategory}".</div>`;
    return;
  }

  const categoryIcons = {
    testing: '🧪',
    security: '🛡️',
    refactoring: '🏗️',
    research: '🔍',
    windows: '🪟',
    api: '🌐',
    git: '🐙',
    custom: '⚡'
  };

  container.innerHTML = filtered.map(skill => {
    const icon = categoryIcons[skill.category] || '⚡';
    const tagsHtml = (skill.tags || []).map(t => `<span class="skill-tag">${escapeHtml(t)}</span>`).join('');
    const isCustom = skill.origin === 'custom';

    return `
      <div class="skill-card" data-skill-id="${escapeHtml(skill.id)}">
        <div class="skill-card-top">
          <div class="skill-card-title-group">
            <div class="skill-card-icon">${icon}</div>
            <div>
              <h3 class="skill-card-name">${escapeHtml(skill.name)}</h3>
              <div class="skill-card-id">${escapeHtml(skill.id)}</div>
            </div>
          </div>
          <span class="skill-origin-badge ${isCustom ? 'custom' : ''}">${escapeHtml(skill.origin || 'BUILT-IN')}</span>
        </div>
        <p class="skill-card-desc">${escapeHtml(skill.description)}</p>
        <div class="skill-card-tags">${tagsHtml}</div>
        <div class="skill-card-footer">
          <span class="skill-category-label">${escapeHtml(skill.category || 'General')}</span>
          <div class="skill-card-actions">
            ${isCustom ? `<button class="btn-delete-skill" title="Delete custom skill" onclick="handleDeleteSkill('${escapeHtml(skill.id)}')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg></button>` : ''}
            <button class="btn-run-skill" onclick="runSkillInAgent('${escapeHtml(skill.id)}')">
              <span>Run Skill</span>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="12" height="12">
                <polygon points="5 3 19 12 5 21 5 3"/>
              </svg>
            </button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function runSkillInAgent(skillId) {
  // Switch to chat tab
  const chatTab = document.querySelector('.nav-tab[data-tab="chat"]');
  if (chatTab) chatTab.click();

  const composer = document.getElementById('composerInput');
  if (composer) {
    composer.value = `/skill ${skillId} `;
    composer.focus();
    composer.selectionStart = composer.selectionEnd = composer.value.length;
  }
}

async function handleDeleteSkill(skillId) {
  if (!confirm(`Are you sure you want to delete custom skill "${skillId}"?`)) return;
  try {
    const res = await fetch(`/api/skills/${encodeURIComponent(skillId)}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      await loadSkillsHub();
    } else {
      alert(`Failed to delete skill: ${data.error}`);
    }
  } catch (err) {
    alert(`Error: ${err.message}`);
  }
}

function openCreateSkillModal() {
  const modal = document.getElementById('createSkillModal');
  if (modal) modal.classList.remove('hidden');
}

function closeCreateSkillModal() {
  const modal = document.getElementById('createSkillModal');
  if (modal) modal.classList.add('hidden');
  const form = document.getElementById('createSkillForm');
  if (form) form.reset();
}

async function handleSaveCustomSkill() {
  const id = document.getElementById('newSkillId').value.trim().toLowerCase();
  const name = document.getElementById('newSkillName').value.trim();
  const category = document.getElementById('newSkillCategory').value;
  const description = document.getElementById('newSkillDesc').value.trim();
  const tagsRaw = document.getElementById('newSkillTags').value;
  const prompt = document.getElementById('newSkillPrompt').value.trim();

  if (!id || !name || !description || !prompt) {
    alert('Please fill out all required fields.');
    return;
  }

  const tags = tagsRaw.split(',').map(t => t.trim()).filter(Boolean);

  try {
    const res = await fetch('/api/skills', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, name, category, description, tags, prompt })
    });
    const data = await res.json();
    if (data.success) {
      closeCreateSkillModal();
      await loadSkillsHub();
      if (audioEngine) audioEngine.playSuccess();
    } else {
      alert(`Failed to save skill: ${data.error}`);
    }
  } catch (err) {
    alert(`Error: ${err.message}`);
  }
}

async function executeDirectTool(toolName, args, title) {
  const panel = document.getElementById('directToolOutputPanel');
  const titleEl = document.getElementById('directToolOutputTitle');
  const pre = document.getElementById('directToolOutputPre');

  if (panel && titleEl && pre) {
    panel.classList.remove('hidden');
    titleEl.textContent = `Running: ${title}...`;
    pre.textContent = 'Executing tool in workspace... please wait...';
  }

  if (audioEngine) audioEngine.playTool();

  try {
    const res = await fetch('/api/tools/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: toolName, args })
    });
    const data = await res.json();
    if (titleEl) titleEl.textContent = `${title} — Finished`;
    if (pre) {
      const output = typeof data.result === 'string' ? data.result : JSON.stringify(data.result, null, 2);
      pre.textContent = output || (data.error ? `Error: ${data.error}` : 'Success (No output returned)');
    }
    if (audioEngine) audioEngine.playSuccess();
  } catch (err) {
    if (titleEl) titleEl.textContent = `${title} — Failed`;
    if (pre) pre.textContent = `Execution Error: ${err.message}`;
    if (audioEngine) audioEngine.playError();
  }
}

// ==========================================================================
// IMPORT SKILL MODAL LOGIC
// ==========================================================================
function setupImportSkillModal() {
  const modal = document.getElementById('importSkillModal');
  const openBtn = document.getElementById('btnImportSkillModal');
  const closeBtn = document.getElementById('closeImportSkillModalBtn');
  const cancelBtn = document.getElementById('cancelImportSkillBtn');
  const submitBtn = document.getElementById('submitImportSkillBtn');
  const errorEl = document.getElementById('importSkillError');

  let importedFileContent = '';
  let importedFileName = '';
  let activeImportTab = 'file';

  if (!modal) return;

  function openModal() {
    modal.classList.remove('hidden');
    resetImportForm();
  }

  function closeModal() {
    modal.classList.add('hidden');
    resetImportForm();
  }

  function resetImportForm() {
    importedFileContent = '';
    importedFileName = '';
    if (errorEl) {
      errorEl.textContent = '';
      errorEl.classList.add('hidden');
    }
    const fileInput = document.getElementById('skillFileInput');
    if (fileInput) fileInput.value = '';
    const nameEl = document.getElementById('selectedSkillFileName');
    if (nameEl) {
      nameEl.textContent = '';
      nameEl.classList.add('hidden');
    }
    const contentArea = document.getElementById('importSkillContent');
    if (contentArea) contentArea.value = '';
    const urlInput = document.getElementById('importSkillUrl');
    if (urlInput) urlInput.value = '';
    switchImportTab('file');
  }

  function switchImportTab(tabKey) {
    activeImportTab = tabKey;
    document.querySelectorAll('.import-source-tabs .cat-pill').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.importtab === tabKey);
    });
    const paneFile = document.getElementById('importPaneFile');
    const panePaste = document.getElementById('importPanePaste');
    const paneUrl = document.getElementById('importPaneUrl');
    if (paneFile) paneFile.classList.toggle('hidden', tabKey !== 'file');
    if (panePaste) panePaste.classList.toggle('hidden', tabKey !== 'paste');
    if (paneUrl) paneUrl.classList.toggle('hidden', tabKey !== 'url');
  }

  if (openBtn) openBtn.addEventListener('click', openModal);
  if (closeBtn) closeBtn.addEventListener('click', closeModal);
  if (cancelBtn) cancelBtn.addEventListener('click', closeModal);

  // Tab switching
  document.querySelectorAll('.import-source-tabs .cat-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      switchImportTab(btn.dataset.importtab);
    });
  });

  // File Upload Handlers
  const dropArea = document.getElementById('skillDropArea');
  const fileInput = document.getElementById('skillFileInput');
  const browseBtn = document.getElementById('btnBrowseSkillFile');
  const selectedName = document.getElementById('selectedSkillFileName');

  if (browseBtn && fileInput) {
    browseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      fileInput.click();
    });
  }

  if (dropArea && fileInput) {
    dropArea.addEventListener('click', () => fileInput.click());
    dropArea.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropArea.style.borderColor = 'var(--primary)';
    });
    dropArea.addEventListener('dragleave', () => {
      dropArea.style.borderColor = 'var(--border-color)';
    });
    dropArea.addEventListener('drop', (e) => {
      e.preventDefault();
      dropArea.style.borderColor = 'var(--border-color)';
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        handleFileSelect(e.dataTransfer.files[0]);
      }
    });
  }

  if (fileInput) {
    fileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files.length > 0) {
        handleFileSelect(e.target.files[0]);
      }
    });
  }

  function handleFileSelect(file) {
    importedFileName = file.name;
    if (selectedName) {
      selectedName.textContent = `Selected: ${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
      selectedName.classList.remove('hidden');
    }
    const reader = new FileReader();
    reader.onload = (evt) => {
      importedFileContent = evt.target.result;
    };
    reader.onerror = () => {
      showError('Failed to read file contents');
    };
    reader.readAsText(file);
  }

  function showError(msg) {
    if (errorEl) {
      errorEl.textContent = msg;
      errorEl.classList.remove('hidden');
    }
  }

  // Submit Import
  if (submitBtn) {
    submitBtn.addEventListener('click', async () => {
      if (errorEl) errorEl.classList.add('hidden');

      let payload = {};
      if (activeImportTab === 'file') {
        if (!importedFileContent) {
          showError('Please choose or drop a .json or SKILL.md file first.');
          return;
        }
        payload = { content: importedFileContent, filename: importedFileName };
      } else if (activeImportTab === 'paste') {
        const text = (document.getElementById('importSkillContent') ? document.getElementById('importSkillContent').value : '').trim();
        if (!text) {
          showError('Please paste your skill JSON or Markdown text.');
          return;
        }
        payload = { content: text };
      } else if (activeImportTab === 'url') {
        const url = (document.getElementById('importSkillUrl') ? document.getElementById('importSkillUrl').value : '').trim();
        if (!url) {
          showError('Please enter a valid remote skill URL.');
          return;
        }
        payload = { url };
      }

      submitBtn.disabled = true;
      submitBtn.textContent = 'Importing...';

      try {
        const res = await fetch('/api/skills/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (data.success && data.skill) {
          closeModal();
          await loadSkillsHub();
          if (typeof audioEngine !== 'undefined' && audioEngine) audioEngine.playSuccess();
          appendAssistantNotification(`⚡ **Skill Imported Successfully:** \`${data.skill.name}\` (\`${data.skill.id}\`)\nYou can now execute it using \`/skill ${data.skill.id}\` or from the Skills tab.`);
        } else {
          showError(data.error || 'Failed to import skill');
          if (typeof audioEngine !== 'undefined' && audioEngine) audioEngine.playError();
        }
      } catch (err) {
        showError(`Import error: ${err.message}`);
        if (typeof audioEngine !== 'undefined' && audioEngine) audioEngine.playError();
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Import & Install Skill';
      }
    });
  }
}

// ==========================================================================
// COMMAND PALETTE MODULE (Ctrl+K Spotlight)
// ==========================================================================
let cmdPaletteState = {
  visible: false,
  selectedIndex: 0,
  items: []
};

function setupCommandPalette() {
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (cmdPaletteState.visible) {
        closeCommandPalette();
      } else {
        openCommandPalette();
      }
    }
  });

  const modal = document.getElementById('commandPaletteModal');
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeCommandPalette();
    });
  }

  const closeBtn = document.getElementById('closeCmdPaletteBtn');
  if (closeBtn) closeBtn.addEventListener('click', closeCommandPalette);

  const input = document.getElementById('cmdPaletteInput');
  if (input) {
    input.addEventListener('input', () => {
      filterCommandPaletteItems();
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (cmdPaletteState.items.length > 0) {
          cmdPaletteState.selectedIndex = (cmdPaletteState.selectedIndex + 1) % cmdPaletteState.items.length;
          renderCommandPaletteItems();
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (cmdPaletteState.items.length > 0) {
          cmdPaletteState.selectedIndex = (cmdPaletteState.selectedIndex - 1 + cmdPaletteState.items.length) % cmdPaletteState.items.length;
          renderCommandPaletteItems();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        executeCommandPaletteItem(cmdPaletteState.selectedIndex);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeCommandPalette();
      }
    });
  }
}

function getCommandPaletteRegistry() {
  return [
    // Direct Tool Actions
    { id: 'tool_tests', group: 'Direct Power Tools', icon: '🧪', title: 'Run Test Suites', desc: 'Auto-detect and run workspace test suites', action: () => executeDirectTool('run_tests', {}, 'Test Suite Execution') },
    { id: 'tool_secrets', group: 'Direct Power Tools', icon: '🔒', title: 'Secret & Credential Audit', desc: 'Scan workspace for leaked API keys and tokens', action: () => executeDirectTool('secret_scan', {}, 'Security & Secret Scan') },
    { id: 'tool_lint', group: 'Direct Power Tools', icon: '🧹', title: 'Code Linter Execution', desc: 'Run workspace linters (ESLint, Prettier, Ruff, Clippy)', action: () => executeDirectTool('code_lint', {}, 'Code Linter Execution') },
    { id: 'tool_sysinfo', group: 'Direct Power Tools', icon: '💻', title: 'Windows System Telemetry', desc: 'Inspect Windows OS, CPU, RAM and hardware status', action: () => executeDirectTool('system_info', {}, 'Windows System Telemetry') },

    // Built-in Skills
    { id: 'skill_tdd', group: 'Engineering Skills', icon: '🧪', title: 'TDD Workflow', desc: 'Test-driven red-green-refactor methodology', action: () => runSkillInAgent('tdd-workflow') },
    { id: 'skill_sec', group: 'Engineering Skills', icon: '🛡️', title: 'Security Audit', desc: 'Inspect vulnerabilities, injection vectors, and auth flows', action: () => runSkillInAgent('security-audit') },
    { id: 'skill_perf', group: 'Engineering Skills', icon: '⚡', title: 'Performance Profiler', desc: 'Diagnose CPU/memory hotspots, I/O bottlenecks and bundles', action: () => runSkillInAgent('performance-profiler') },
    { id: 'skill_refactor', group: 'Engineering Skills', icon: '🏗️', title: 'Code Refactoring', desc: 'Clean architecture, SOLID patterns, and deduplication', action: () => runSkillInAgent('code-refactoring') },
    { id: 'skill_research', group: 'Engineering Skills', icon: '🔍', title: 'Web Researcher', desc: 'Multi-query web exploration and technical briefing', action: () => runSkillInAgent('web-researcher') },
    { id: 'skill_win', group: 'Engineering Skills', icon: '🪟', title: 'Windows Automation', desc: 'PowerShell 7/5 automation, services, and registry tools', action: () => runSkillInAgent('windows-automation') },
    { id: 'skill_api', group: 'Engineering Skills', icon: '🌐', title: 'API Craft', desc: 'REST, WebSocket, OpenAPI 3.1 contracts and mock design', action: () => runSkillInAgent('api-craft') },
    { id: 'skill_git', group: 'Engineering Skills', icon: '🐙', title: 'Git Power', desc: 'Branch hygiene, squash rebasing, stashes, and changelogs', action: () => runSkillInAgent('git-power') },

    // Agent Navigation & Workflows
    { id: 'act_newchat', group: 'Agent Workflows', icon: '⚡', title: 'New Conversation', desc: 'Start a fresh agent session', action: () => document.getElementById('newChatBtn').click() },
    { id: 'act_sessions', group: 'Agent Workflows', icon: '📜', title: 'Chat Sessions & History', desc: 'Browse, export, and resume past agent turns', action: () => openSessionsModal() },
    { id: 'act_skills', group: 'Agent Workflows', icon: '⭐', title: 'Open Skills & Tools Hub', desc: 'View complete library of methodologies and triggers', action: () => document.querySelector('.nav-tab[data-tab="skills"]').click() },
    { id: 'act_split', group: 'Agent Workflows', icon: '🖥️', title: 'Toggle Side-by-Side View', desc: 'Open agent chat and browser preview concurrently', action: () => toggleSplitMode() },
    { id: 'act_plan', group: 'Agent Workflows', icon: '📋', title: 'Toggle Plan / Act Mode', desc: 'Switch between read-only planning and execution', action: () => toggleAgentMode() },
    { id: 'act_doctor', group: 'Agent Workflows', icon: '🩺', title: 'Run Diagnostics (/doctor)', desc: 'Verify PowerShell, Git, Node & Python health', action: () => runDoctorCommand() },
    { id: 'act_sound', group: 'Agent Workflows', icon: '🔊', title: 'Toggle Sound Effects', desc: 'Enable or mute synthetic audio feedback cues', action: () => toggleSoundFX() },
    { id: 'act_settings', group: 'Agent Workflows', icon: '⚙️', title: 'Open Settings', desc: 'Configure AI providers, models, API keys, and workspace', action: () => openSettingsModal() }
  ];
}

function openCommandPalette() {
  const modal = document.getElementById('commandPaletteModal');
  const input = document.getElementById('cmdPaletteInput');
  if (!modal || !input) return;

  cmdPaletteState.visible = true;
  cmdPaletteState.selectedIndex = 0;
  modal.classList.remove('hidden');
  input.value = '';
  input.focus();

  filterCommandPaletteItems();
}

function closeCommandPalette() {
  const modal = document.getElementById('commandPaletteModal');
  if (modal) modal.classList.add('hidden');
  cmdPaletteState.visible = false;
}

function filterCommandPaletteItems() {
  const input = document.getElementById('cmdPaletteInput');
  const query = (input ? input.value : '').toLowerCase().trim();
  const allItems = getCommandPaletteRegistry();

  if (!query) {
    cmdPaletteState.items = allItems;
  } else {
    cmdPaletteState.items = allItems.filter(item => {
      const matchTitle = item.title.toLowerCase().includes(query);
      const matchDesc = item.desc.toLowerCase().includes(query);
      const matchGroup = item.group.toLowerCase().includes(query);
      return matchTitle || matchDesc || matchGroup;
    });
  }

  cmdPaletteState.selectedIndex = 0;
  renderCommandPaletteItems();
}

function renderCommandPaletteItems() {
  const listEl = document.getElementById('cmdPaletteList');
  if (!listEl) return;

  if (cmdPaletteState.items.length === 0) {
    listEl.innerHTML = `<div class="empty-hint" style="padding: 24px; text-align: center;">No matching commands found.</div>`;
    return;
  }

  let html = '';
  let currentGroup = '';

  cmdPaletteState.items.forEach((item, idx) => {
    if (item.group !== currentGroup) {
      currentGroup = item.group;
      html += `<div class="cmd-group-label">${escapeHtml(currentGroup)}</div>`;
    }

    const isActive = idx === cmdPaletteState.selectedIndex;
    html += `
      <div class="cmd-palette-item ${isActive ? 'active' : ''}" onclick="executeCommandPaletteItem(${idx})">
        <div class="cmd-item-left">
          <span class="cmd-item-icon">${item.icon}</span>
          <div class="cmd-item-info">
            <span class="cmd-item-title">${escapeHtml(item.title)}</span>
            <span class="cmd-item-desc">${escapeHtml(item.desc)}</span>
          </div>
        </div>
        <div class="cmd-item-right">
          <span class="cmd-badge">Jump</span>
        </div>
      </div>
    `;
  });

  listEl.innerHTML = html;

  // Ensure active item is visible in scroll
  const activeEl = listEl.querySelector('.cmd-palette-item.active');
  if (activeEl) {
    activeEl.scrollIntoView({ block: 'nearest' });
  }
}

function executeCommandPaletteItem(index) {
  const item = cmdPaletteState.items[index];
  if (!item) return;
  closeCommandPalette();
  if (typeof item.action === 'function') {
    item.action();
  }
}



