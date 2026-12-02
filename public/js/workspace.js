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
      view.innerHTML =
        '<p class="empty-hint">No subfolders found in this directory. Click "Select & Open This Folder" to choose it.</p>';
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
  const name = await showPrompt(`Enter name for new folder inside ${currentExplorerPath}:`, {
    title: 'New Folder',
    placeholder: 'folder-name',
  });
  if (!name || !name.trim()) return;

  try {
    const res = await fetch('/api/fs/mkdir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parentPath: currentExplorerPath, folderName: name.trim() }),
    });
    const data = await res.json();
    if (data.success) {
      await loadExplorerDirs(data.path);
      showToast('Folder created', 'success');
    } else {
      showToast(`Could not create folder: ${data.error}`, 'error');
    }
  } catch (err) {
    showToast(`Error creating folder: ${err.message}`, 'error');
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
    showToast(`Could not open Windows folder dialog: ${err.message}`, 'warning');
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
  return await showPrompt('Enter or paste folder path:', {
    title: 'Select Folder',
    defaultValue: currentSettings.currentWorkspace,
  });
}

// GitHub Clone Action
async function handleGitClone() {
  const urlInput = document.getElementById('gitCloneUrlInput');
  const destInput = document.getElementById('gitCloneDestInput');
  const statusBox = document.getElementById('gitCloneStatus');
  const btnClone = document.getElementById('btnGitClone');

  const repoUrl = urlInput.value.trim();
  if (!repoUrl) {
    showToast('Please enter a GitHub repository URL.', 'warning');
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
        destPath: destInput.value.trim() || undefined,
      }),
    });
    const data = await res.json();

    if (data.success) {
      currentSettings.currentWorkspace = data.current;
      updateWorkingFolderIndicators(data.current);
      closeProjectModal();
      loadFilesTree();
      checkGitRepoInfo();
      appendAssistantNotification(
        `🎉 **GitHub Repository Cloned Successfully!**\n\n- **Remote URL:** \`${repoUrl}\`\n- **Local Workspace:** \`${data.current}\`\n\nThe agent is now active in this cloned repository.`,
      );
      urlInput.value = '';
      destInput.value = '';
      showToast('Repository cloned successfully', 'success');
    } else {
      showToast(`GitHub clone failed: ${data.error}`, 'error');
    }
  } catch (err) {
    showToast(`Error cloning repository: ${err.message}`, 'error');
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
    pullBtn.addEventListener('click', async e => {
      e.stopPropagation();
      pullBtn.textContent = '...';
      try {
        const res = await fetch('/api/git/pull', { method: 'POST' });
        const data = await res.json();
        if (data.success) {
          appendAssistantNotification(`⬇️ **Git Pull Output:**\n\`\`\`\n${data.output}\n\`\`\``);
          loadFilesTree();
          showToast('Git Pull completed', 'success');
        } else {
          showToast(`Git Pull Error: ${data.error}`, 'error');
        }
      } catch (err) {
        showToast(`Git Pull Failed: ${err.message}`, 'error');
      } finally {
        pullBtn.textContent = '⬇';
      }
    });
  }

  if (pushBtn) {
    pushBtn.addEventListener('click', async e => {
      e.stopPropagation();
      pushBtn.textContent = '...';
      try {
        const res = await fetch('/api/git/push', { method: 'POST' });
        const data = await res.json();
        if (data.success) {
          appendAssistantNotification(`⬆️ **Git Push Output:**\n\`\`\`\n${data.output}\n\`\`\``);
          showToast('Git Push completed', 'success');
        } else {
          showToast(`Git Push Error: ${data.error}`, 'error');
        }
      } catch (err) {
        showToast(`Git Push Failed: ${err.message}`, 'error');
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
    showToast('Please enter a folder path for the new project.', 'warning');
    return;
  }

  try {
    const res = await fetch('/api/workspaces/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        path: folderPath,
        template: templateSelect ? templateSelect.value : 'empty',
      }),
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
      showToast('Project created successfully', 'success');
    } else {
      showToast(`Failed to create project: ${data.error}`, 'error');
    }
  } catch (err) {
    showToast(`Error creating project: ${err.message}`, 'error');
  }
}

async function switchWorkspaceTo(targetPath) {
  if (
    (typeof isAgentRunning !== 'undefined' && isAgentRunning) ||
    (typeof runningSessionIds !== 'undefined' && runningSessionIds.size > 0)
  ) {
    const ok =
      typeof showConfirm === 'function'
        ? await showConfirm(
            'An agent run is currently active. Switching workspaces may interrupt in-flight tool paths. Switch anyway?',
            { title: 'Switch Workspace', confirmText: 'Switch' },
          )
        : true;
    if (!ok) return;
  }
  try {
    const res = await fetch('/api/workspaces', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: targetPath }),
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
      showToast('Switched workspace', 'success');
    } else {
      showToast(`Invalid workspace: ${data.error}`, 'error');
    }
  } catch (err) {
    showToast(`Error switching workspace: ${err.message}`, 'error');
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
        <div class="recent-project-actions" style="display:flex;align-items:center;gap:6px;">
          ${isCurrent ? '<span class="recent-project-badge">ACTIVE</span>' : '<button type="button" class="icon-btn-tiny recent-project-remove" title="Remove from recent workspaces" aria-label="Remove recent workspace">&times;</button>'}
        </div>
      `;
      const removeBtn = card.querySelector('.recent-project-remove');
      if (removeBtn) {
        removeBtn.addEventListener('click', async e => {
          e.stopPropagation();
          const nextHistory = history.filter(p => p !== wsPath);
          try {
            const saveRes = await fetch('/api/settings', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...currentSettings, workspaceHistory: nextHistory }),
            });
            if (saveRes.ok) {
              currentSettings = await saveRes.json();
              loadRecentWorkspaces();
              showToast('Removed workspace from recent list', 'info');
            }
          } catch (err) {
            showToast(`Failed to remove workspace: ${err.message}`, 'error');
          }
        });
      }
      card.addEventListener('click', () => switchWorkspaceTo(wsPath));
      container.appendChild(card);
    });
  } catch (err) {
    container.innerHTML = `<p class="empty-hint">Failed to load recent workspaces: ${escapeHtml(err.message)}</p>`;
  }
}

// Chat Sessions & History Management
if (!currentSessionId) {
  currentSessionId = mintSessionId();
  sessionStorage.setItem(hsScopeKey('tab_session_id'), currentSessionId);
  localStorage.setItem(hsScopeKey('active_session_id'), currentSessionId);
}

function setupChatSessions() {
  const newChatBtn = document.getElementById('newChatBtn');
  const sessionsHistoryBtn = document.getElementById('sessionsHistoryBtn');
  const composerHistoryBtn = document.getElementById('composerHistoryBtn');

  if (newChatBtn) newChatBtn.addEventListener('click', createNewChat);
  if (sessionsHistoryBtn) sessionsHistoryBtn.addEventListener('click', openSessionsModal);
  if (composerHistoryBtn) composerHistoryBtn.addEventListener('click', openSessionsModal);

  // Keyboard shortcut Ctrl+N for New Chat, Ctrl+H for History tab
  window.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
      e.preventDefault();
      createNewChat();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h') {
      e.preventDefault();
      openSessionsModal();
    }
  });
}

function renderWelcomeCard(container) {
  if (!container) container = document.getElementById('chatMessages');
  if (!container) return;

  container.innerHTML = `
    <div class="chat-virtual-content" id="virtualContent">
      <div class="welcome-card">
        <div class="welcome-hero">
          <div class="welcome-icon-glow">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/>
            </svg>
          </div>
          <div class="welcome-hero-text">
            <span class="welcome-eyebrow">Autonomous AI Engineering Studio</span>
            <h2>What would you like to build?</h2>
            <p>Windows Harness plans, executes PowerShell commands, modifies files, and verifies changes with native Edge automation.</p>
          </div>
        </div>
        <div class="welcome-card-meta-row">
          <div class="active-folder-badge">
            <span class="folder-pin">📁 Active Workspace:</span>
            <span class="folder-path-display font-mono" id="welcomeFolderText">${escapeHtml(currentSettings.currentWorkspace || 'D:\\Windows Harness')}</span>
            <button class="btn-text-action" id="welcomeSwitchBtn">Change Workspace</button>
          </div>
          <div class="welcome-shortcuts-strip" aria-label="Keyboard shortcuts">
            <span><kbd>Ctrl+K</kbd> Commands</span>
            <span><kbd>Ctrl+I</kbd> Inspector</span>
            <span><kbd>Ctrl+Shift+Z</kbd> Focus</span>
          </div>
        </div>
        <div class="welcome-grid-suggestions">
          <button class="suggestion-tile chip-btn" data-prompt="/doctor">
            <div class="tile-icon">🩺</div>
            <div class="tile-text">
              <span class="tile-title">Health Check</span>
              <span class="tile-desc">Verify PowerShell, Git, Node & Python</span>
            </div>
          </button>
          <button class="suggestion-tile chip-btn" data-prompt="Map the entrypoints, architecture, and data flow of this workspace.">
            <div class="tile-icon">📂</div>
            <div class="tile-text">
              <span class="tile-title">Explore Architecture</span>
              <span class="tile-desc">Scan entrypoints & module topology</span>
            </div>
          </button>
          <button class="suggestion-tile chip-btn" data-prompt="/init">
            <div class="tile-icon">⚡</div>
            <div class="tile-text">
              <span class="tile-title">Generate AGENTS.md</span>
              <span class="tile-desc">Detect tech stack & create agent rules</span>
            </div>
          </button>
          <button class="suggestion-tile chip-btn" data-prompt="Inspect current git diff for bugs, security risks, or regressions.">
            <div class="tile-icon">🔍</div>
            <div class="tile-text">
              <span class="tile-title">Review Pending Diff</span>
              <span class="tile-desc">Audit uncommitted changes before commit</span>
            </div>
          </button>
          <button class="suggestion-tile chip-btn" data-prompt="Run the test suite, diagnose any failures, and verify everything passes.">
            <div class="tile-icon">🧪</div>
            <div class="tile-text">
              <span class="tile-title">Run &amp; Verify Tests</span>
              <span class="tile-desc">Execute checks and fix failing specs</span>
            </div>
          </button>
          <button class="suggestion-tile chip-btn" data-prompt="Create an interactive HTML5 dashboard concept with live Edge preview.">
            <div class="tile-icon">🎨</div>
            <div class="tile-text">
              <span class="tile-title">Build Web Prototype</span>
              <span class="tile-desc">Generate UI &amp; inspect in Web Preview</span>
            </div>
          </button>
        </div>
      </div>
    </div>
  `;

  // Re-bind quick chips and welcome card switch button
  container.querySelectorAll('.chip-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const textarea = document.getElementById('composerInput');
      if (textarea) textarea.value = btn.dataset.prompt;
      handleSendPrompt();
    });
  });
  const newWelcomeSwitchBtn = container.querySelector('#welcomeSwitchBtn');
  if (newWelcomeSwitchBtn) {
    newWelcomeSwitchBtn.addEventListener('click', () => openProjectModal());
  }
}
window.renderWelcomeCard = renderWelcomeCard;

async function createNewChat() {
  if (window.convTabs && typeof window.convTabs.createNewChatTab === 'function') {
    return await window.convTabs.createNewChatTab();
  }

  // Fallback only if convTabs is not loaded
  if (chatHistory && chatHistory.length > 0) {
    await saveCurrentSessionToArchive();
  }

  // Generate new distinct session ID for this chat tab
  currentSessionId = mintSessionId();
  sessionStorage.setItem(hsScopeKey('tab_session_id'), currentSessionId);
  localStorage.setItem(hsScopeKey('active_session_id'), currentSessionId);

  // Set isAgentRunning to false for the new chat
  isAgentRunning = false;
  messageQueue = [];
  renderMessageQueueTray();

  const sendBtn = document.getElementById('sendBtn');
  if (sendBtn) {
    sendBtn.classList.remove('hidden');
    sendBtn.title = 'Send message (Enter)';
  }
  const stopBtn = document.getElementById('stopAgentBtn');
  if (stopBtn) stopBtn.classList.add('hidden');

  // Reset state completely
  chatHistory = [];
  chatImageOverride = null; // new chat → read provider/model from Settings & Configuration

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
  renderWelcomeCard(container);

  updateHistoryCountBadge();

  // Register the fresh conversation as a tab.
  if (typeof ensureTab === 'function') ensureTab(currentSessionId);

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
    currentSessionId = mintSessionId();
  }
  localStorage.setItem(hsScopeKey('active_session_id'), currentSessionId);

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
        messages: chatHistory,
      }),
    });
    const data = await res.json();
    if (data && data.sessionId) {
      currentSessionId = data.sessionId;
      localStorage.setItem(hsScopeKey('active_session_id'), currentSessionId);
    }
    updateHistoryCountBadge();
  } catch (e) {
    console.error('Failed to save session archive:', e);
  }
}

function openSessionsModal() {
  if (typeof window.activateTab === 'function') {
    window.activateTab('history');
  } else {
    document.querySelector('.nav-tab[data-tab="history"]')?.click();
  }
  setTimeout(() => {
    const searchInput = document.getElementById('historyTabSearchInput');
    if (searchInput) searchInput.focus();
  }, 50);
}

function closeSessionsModal() {
  // Unified with #panel-history; retained as a safe no-op for existing callers.
}

async function loadSessionsList() {
  const container = document.getElementById('sessionsListContainer');
  const countEl = document.getElementById('sessionsStatsCount');
  if (container) container.innerHTML = '<p class="empty-hint">Loading sessions from .harness-data/sessions.json...</p>';
  try {
    const res = await fetch('/api/sessions');
    if (typeof isLoginRequiredResponse === 'function' && (await isLoginRequiredResponse(res))) {
      if (typeof renderSignInRequired === 'function') renderSignInRequired(container);
      if (countEl) countEl.textContent = '0';
      return;
    }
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
      const msgsText = (s.messages || [])
        .map(m => {
          if (!m || !m.content) return '';
          if (typeof m.content === 'string') return m.content;
          return JSON.stringify(m.content);
        })
        .join(' ')
        .toLowerCase();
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

    card.addEventListener('click', e => {
      if (e.target.closest('.btn-session-action')) return;
      resumeArchivedSession(sess);
    });

    card.querySelector('.btn-open-sess').addEventListener('click', e => {
      e.stopPropagation();
      resumeArchivedSession(sess);
    });

    card.querySelector('.btn-export-sess').addEventListener('click', e => {
      e.stopPropagation();
      exportSingleSession(sess);
    });

    card.querySelector('.btn-delete-sess').addEventListener('click', async e => {
      e.stopPropagation();
      if (
        await showConfirm(`Delete session "${sess.title}"?`, {
          title: 'Delete Session',
          okText: 'Delete',
          danger: true,
        })
      ) {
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
  if (!sess || !sess.id) return;
  if (sess.workspace && sess.workspace !== currentSettings.currentWorkspace) {
    await switchWorkspaceTo(sess.workspace);
  }

  closeSessionsModal();

  if (window.convTabs && typeof window.convTabs.activateTab === 'function') {
    window.convTabs.ensureTab(sess.id, sess.title);
    window.convTabs.setTabMessages(sess.id, sess.messages || []);
    await window.convTabs.activateTab(sess.id);
  } else {
    // Archive current session before switching if it has messages
    if (chatHistory && chatHistory.length > 0) {
      await saveCurrentSessionToArchive();
    }

    chatHistory = sess.messages || [];
    currentSessionId = sess.id;
    sessionStorage.setItem(hsScopeKey('tab_session_id'), currentSessionId);
    localStorage.setItem(hsScopeKey('active_session_id'), currentSessionId);

    // Update UI run state based on whether this specific session is currently active
    isAgentRunning = runningSessionIds.has(currentSessionId);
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

    // Clear in-memory run tracking references for active streaming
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

    const container = document.getElementById('chatMessages');
    if (chatHistory.length === 0) {
      renderWelcomeCard(container);
    } else {
      container.innerHTML = '<div class="chat-virtual-content" id="virtualContent"></div>';
      const vc = document.getElementById('virtualContent') || container;
      chatHistory.forEach(m => {
        renderMessageItem(m, vc);
      });
    }

    // Register/activate this session as a tab.
    if (typeof ensureTab === 'function') ensureTab(sess.id, sess.title);

    // Switch to the Agent Chat tab to continue conversation
    const chatTab = document.querySelector('.nav-tab[data-tab="chat"]');
    if (chatTab) chatTab.click();

    container.scrollTop = container.scrollHeight;
  }

  saveHistory();
  updateHistoryCountBadge();
}

async function deleteArchivedSession(id) {
  try {
    await fetch(`/api/sessions/${id}`, { method: 'DELETE' });
    allCachedSessions = allCachedSessions.filter(s => s.id !== id);
    if (currentSessionId === id) {
      currentSessionId = mintSessionId();
      sessionStorage.setItem(hsScopeKey('tab_session_id'), currentSessionId);
      localStorage.setItem(hsScopeKey('active_session_id'), currentSessionId);
    }
    updateHistoryCountBadge();
    loadSessionsList();
    const searchInput = document.getElementById('historyTabSearchInput');
    const q = searchInput ? searchInput.value.trim().toLowerCase() : '';
    renderHistoryTabSessions(q, currentHistoryWorkspaceFilter);
    showToast('Session deleted', 'info');
  } catch (e) {
    showToast(`Failed to delete session: ${e.message}`, 'error');
  }
}
