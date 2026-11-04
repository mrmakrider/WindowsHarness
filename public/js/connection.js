function connectWebSocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}`;
  ws = new WebSocket(wsUrl);

  ws.onopen = () => {
    console.log('Connected to Windows Harness Engine');
    updateConnectionStatus(true);
    if (isBrowserScreencastActive || document.getElementById('panel-preview')?.classList.contains('active')) {
      startBrowserScreencast();
      refreshBrowserState();
    }
  };

  ws.onclose = () => {
    console.log('Disconnected from Windows Harness Engine. Reconnecting...');
    updateConnectionStatus(false);
    setTimeout(connectWebSocket, 2000);
  };

  ws.onerror = err => {
    console.error('WebSocket Error:', err);
  };

  ws.onmessage = event => {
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
  const sidebarEl = document.querySelector('.app-sidebar');
  const sidebarBackdrop = document.getElementById('sidebarBackdrop');

  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      tabs.forEach(t => {
        const isActive = t === tab;
        t.classList.toggle('active', isActive);
        t.setAttribute('aria-selected', isActive ? 'true' : 'false');
      });
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));

      tab.classList.add('active');
      const targetPanel = document.getElementById(`panel-${tab.dataset.tab}`);
      if (targetPanel) targetPanel.classList.add('active');

      // Close mobile drawer if open
      if (sidebarEl && sidebarEl.classList.contains('mobile-open')) {
        sidebarEl.classList.remove('mobile-open');
        if (sidebarBackdrop) sidebarBackdrop.classList.remove('active');
      }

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
      if (tab.dataset.tab === 'mcp') loadMcpServers();
    });
  });

  // Mobile hamburger menu & backdrop
  const mobileMenuBtn = document.getElementById('mobileMenuBtn');
  if (mobileMenuBtn && sidebarEl) {
    mobileMenuBtn.addEventListener('click', () => {
      const isOpen = sidebarEl.classList.toggle('mobile-open');
      if (sidebarBackdrop) sidebarBackdrop.classList.toggle('active', isOpen);
    });
  }
  if (sidebarBackdrop && sidebarEl) {
    sidebarBackdrop.addEventListener('click', () => {
      sidebarEl.classList.remove('mobile-open');
      sidebarBackdrop.classList.remove('active');
    });
  }

  // Top header quick clicks
  document.getElementById('agentModeBtn').addEventListener('click', toggleAgentMode);
  document.getElementById('permissionModeBtn').addEventListener('click', cyclePermissionMode);
  document.getElementById('modelPickerBtn').addEventListener('click', () => openSettingsModal());
  document.getElementById('upstreamBtn').addEventListener('click', () => {
    document.querySelector('.nav-tab[data-tab="upstream"]').click();
  });
  document.getElementById('quickSyncBtn').addEventListener('click', e => {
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

