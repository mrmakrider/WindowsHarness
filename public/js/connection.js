function connectLegacySocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}`;
  ws = new WebSocket(wsUrl);

  ws.onopen = () => {
    console.log('Connected to Windows Harness Engine');
    updateConnectionStatus(true);
    if (typeof isAgentRunning !== 'undefined' && isAgentRunning && typeof currentSessionId !== 'undefined' && currentSessionId) {
      try {
        ws.send(JSON.stringify({ type: 'reattach_run', payload: { sessionId: currentSessionId } }));
      } catch {}
    }
    if (isBrowserScreencastActive || document.getElementById('panel-preview')?.classList.contains('active')) {
      startBrowserScreencast();
      refreshBrowserState();
    }
  };

  ws.onclose = () => {
    console.log('Disconnected from Windows Harness Engine. Reconnecting...');
    updateConnectionStatus(false);
    setTimeout(connectLegacySocket, 2000);
  };

  ws.onerror = err => {
    console.error('WebSocket Error:', err);
  };

  ws.onmessage = event => {
    try {
      const { type, payload } = JSON.parse(event.data);
      observeMigrationEvent(type, payload);
      handleServerEvent(type, payload);
    } catch (e) {
      console.error('Failed to parse WebSocket message:', e);
    }
  };
}

// Feed every inbound event to the Phase 1 substrate (T1.5c) when available.
// Non-throwing; no-ops when the migration is not active.
function observeMigrationEvent(type, payload) {
  try {
    if (window.__harnessSubstrate__ && typeof window.__harnessSubstrate__.observe === 'function') {
      window.__harnessSubstrate__.observe(type, payload);
    }
  } catch {
    /* observer must never break the socket loop */
  }
}

// Migration socket (T1.5b / Step 1.3): route through the worker transport bridge by
// default when the substrate is loaded. Falls back to classic WebSocket if
// explicitly disabled via localStorage['harness.migration.worker'] = '0'|'false'
// or on any failure.
function connectWebSocket() {
  const flag = localStorage.getItem('harness.migration.worker');
  const disabled = flag === '0' || flag === 'false';
  const wantShim = window.__harnessSubstrate__ && !disabled;
  if (!wantShim) {
    connectLegacySocket();
    return;
  }
  import('../src/shared/wsCompat.js')
    .then(({ createWsCompat }) => {
      ws = createWsCompat({ bridge: window.__harnessSubstrate__.bridge });
      ws.onopen = () => {
        console.log('Connected to Windows Harness Engine (shim)');
        updateConnectionStatus(true);
        if (typeof isAgentRunning !== 'undefined' && isAgentRunning && typeof currentSessionId !== 'undefined' && currentSessionId) {
          try {
            ws.send(JSON.stringify({ type: 'reattach_run', payload: { sessionId: currentSessionId } }));
          } catch {}
        }
        if (isBrowserScreencastActive || document.getElementById('panel-preview')?.classList.contains('active')) {
          startBrowserScreencast();
          refreshBrowserState();
        }
      };
      ws.onclose = () => {
        console.log('Disconnected (shim); transport will auto-reconnect.');
        updateConnectionStatus(false);
      };
      ws.onerror = err => {
        console.error('WebSocket Error (shim):', err);
      };
      ws.onmessage = event => {
        try {
          const { type, payload } = JSON.parse(event.data);
          observeMigrationEvent(type, payload);
          handleServerEvent(type, payload);
        } catch (e) {
          console.error('Failed to parse WebSocket message:', e);
        }
      };
    })
    .catch(err => {
      console.warn('[migration] shim load failed, using legacy socket:', err);
      connectLegacySocket();
    });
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
  // Keep the status-bar engine indicator in sync.
  const barText = document.getElementById('statusbarEngineText');
  const barDot = document.getElementById('statusbarEngineDot');
  if (barText && barDot) {
    barText.textContent = online ? 'Engine Online' : 'Engine Connecting…';
    barDot.classList.toggle('online', !!online);
  }
}

function activateTab(tabName, skipHashUpdate = false) {
  const tabs = document.querySelectorAll('.nav-tab[data-tab]');
  const sidebarEl = document.querySelector('.app-sidebar');
  const sidebarBackdrop = document.getElementById('sidebarBackdrop');
  const tab = document.querySelector(`.nav-tab[data-tab="${tabName}"]`);
  if (!tab) return;

  tabs.forEach(t => {
    const isActive = t === tab;
    t.classList.toggle('active', isActive);
    t.setAttribute('aria-selected', isActive ? 'true' : 'false');
    t.setAttribute('tabindex', isActive ? '0' : '-1');
  });
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));

  tab.classList.add('active');
  const targetPanel = document.getElementById(`panel-${tabName}`);
  if (targetPanel) targetPanel.classList.add('active');

  if (typeof window.announceA11y === 'function') {
    const label = tab.querySelector('span:not(.tab-badge)')?.textContent?.trim() || tabName;
    window.announceA11y(`Navigated to ${label} panel`);
  }

  // Close mobile drawer if open
  if (sidebarEl && sidebarEl.classList.contains('mobile-open')) {
    sidebarEl.classList.remove('mobile-open');
    if (sidebarBackdrop) sidebarBackdrop.classList.remove('active');
  }

  // Sync hash route via router facade (T3.1)
  if (!skipHashUpdate && window.__harnessRouter__) {
    const routeName = tabName === 'preview' ? 'browser' : tabName;
    window.__harnessRouter__.navigate({ name: routeName });
  }

  if (tabName === 'files') loadFilesTree();
  if (tabName === 'diffs') loadWorkspaceDiff();
  if (tabName === 'upstream') checkUpstreamStatus();
  if (tabName === 'preview') {
    if (typeof refreshTabs === 'function') refreshTabs();
    if (typeof refreshBrowserState === 'function') refreshBrowserState();
    if (typeof startBrowserScreencast === 'function') startBrowserScreencast();
    const previewImg = document.getElementById('browserLiveScreenshot');
    if (previewImg) previewImg.src = `/api/browser/preview?t=${Date.now()}`;
  } else if (!isSplitModeActive) {
    if (typeof stopBrowserScreencast === 'function') stopBrowserScreencast();
  }
  if (tabName === 'skills') loadSkillsHub();
  if (tabName === 'history') loadHistoryTab();
  if (tabName === 'library' && typeof window.refreshMediaLibrary === 'function') window.refreshMediaLibrary();
  if (tabName === 'studio') {
    if (!window.__mediaStudioPromise) {
      window.__mediaStudioPromise = import('../src/studio/mediaStudio.js');
    }
    window.__mediaStudioPromise
      .then(mod => {
        if (mod && typeof mod.mountMediaStudio === 'function') mod.mountMediaStudio();
      })
      .catch(err => {
        console.error('Failed to load Media Studio:', err);
      });
  }
  if (tabName === 'mcp') loadMcpServers();
}
window.activateTab = activateTab;

// Navigation Tabs
function setupNavigation() {
  const tabs = Array.from(document.querySelectorAll('.nav-tab[data-tab]'));
  const sidebarEl = document.querySelector('.app-sidebar');
  const sidebarBackdrop = document.getElementById('sidebarBackdrop');

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => {
      activateTab(tab.dataset.tab);
    });

    // Arrow-key roving tabs navigation (WCAG 2.1 keyboard roving tabindex)
    tab.addEventListener('keydown', e => {
      let targetIdx = -1;
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        targetIdx = (index + 1) % tabs.length;
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        targetIdx = (index - 1 + tabs.length) % tabs.length;
      } else if (e.key === 'Home') {
        targetIdx = 0;
      } else if (e.key === 'End') {
        targetIdx = tabs.length - 1;
      }

      if (targetIdx >= 0) {
        e.preventDefault();
        tabs[targetIdx].focus();
        tabs[targetIdx].click();
      }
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
  const agentModeBtn = document.getElementById('agentModeBtn');
  if (agentModeBtn) agentModeBtn.addEventListener('click', toggleAgentMode);
  const permissionModeBtn = document.getElementById('permissionModeBtn');
  if (permissionModeBtn) permissionModeBtn.addEventListener('click', cyclePermissionMode);
  const modelPickerBtn = document.getElementById('modelPickerBtn');
  if (modelPickerBtn) modelPickerBtn.addEventListener('click', () => openSettingsModal());
  const upstreamBtn = document.getElementById('upstreamBtn');
  if (upstreamBtn) {
    upstreamBtn.addEventListener('click', () => {
      document.querySelector('.nav-tab[data-tab="upstream"]')?.click();
    });
  }
  const quickSyncBtn = document.getElementById('quickSyncBtn');
  if (quickSyncBtn) {
    quickSyncBtn.addEventListener('click', e => {
      e.stopPropagation();
      syncUpstreamNow();
    });
  }
  const workspaceBtn = document.getElementById('workspaceBtn');
  if (workspaceBtn) workspaceBtn.addEventListener('click', () => openProjectModal());
  const welcomeSwitchBtn = document.getElementById('welcomeSwitchBtn');
  if (welcomeSwitchBtn) welcomeSwitchBtn.addEventListener('click', () => openProjectModal());
  const composerSwitchBtn = document.getElementById('composerSwitchBtn');
  if (composerSwitchBtn) composerSwitchBtn.addEventListener('click', () => openProjectModal());
  const clearChatBtn = document.getElementById('clearChatBtn');
  if (clearChatBtn) clearChatBtn.addEventListener('click', clearChatHistory);

  const cmdPaletteBtn = document.getElementById('openCmdPaletteBtn');
  if (cmdPaletteBtn) cmdPaletteBtn.addEventListener('click', openCommandPalette);
  const soundBtn = document.getElementById('toggleSoundBtn');
  if (soundBtn) soundBtn.addEventListener('click', toggleSoundFX);
}
