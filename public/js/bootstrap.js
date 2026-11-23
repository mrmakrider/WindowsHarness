// Initialize
document.addEventListener('DOMContentLoaded', async () => {
  // Migration substrate (T1.5a): opt-in via
  // localStorage['harness.migration.worker'] = '1' | 'true'. Loads the
  // Phase 1 facade + worker bridge behind the flag; no-ops otherwise.
  // Never throws — a failure here must not break the classic bootstrap.
  try {
    const flag = localStorage.getItem('harness.migration.worker');
    if ((flag === '1' || flag === 'true') && !window.__harnessSubstrate__) {
      const [{ createSubstrate }, { createWorkerBridge }, { createApiClient }] = await Promise.all([
        import('../src/shared/substrate.js'),
        import('../src/worker/bridge.js'),
        import('../src/shared/apiClient.js'),
      ]);

      // T1.5d: API client wired for cookie/CSRF parity (same-origin credentials,
      // XSRF token on state-changing calls). Exposed via substrate.api.
      const api = createApiClient({
        fetchImpl: window.fetch.bind(window),
        getCsrf: () => {
          const m = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/);
          return m ? decodeURIComponent(m[1]) : '';
        },
      });

      // T1.5e: persistent event log backend (IndexedDB) when available.
      let eventLog = null;
      try {
        const [{ createIndexedDbBackend }, { createEventLogDb }] = await Promise.all([
          import('../src/worker/backend/indexeddb.js'),
          import('../src/worker/eventLogDb.js'),
        ]);
        eventLog = createEventLogDb({ backend: createIndexedDbBackend() });
      } catch (err) {
        console.warn('[migration] indexeddb event log unavailable:', err);
      }

      const substrate = createSubstrate({
        api,
        eventLog,
        bridge: createWorkerBridge({
          // Module worker: transport.worker.js uses ES imports.
          workerFactory: () => new Worker('/src/worker/transport.worker.js', { type: 'module' }),
        }),
      });
      await substrate.init();
      window.__harnessSubstrate__ = substrate;
    }
  } catch (err) {
    console.warn('[migration] substrate unavailable:', err);
  }

  await loadIdentity();
  if (typeof setupAuth === 'function') setupAuth();
  setupThemeToggle();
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
  setupMcpManager();
  setupCommandPalette();
  setupAudioEngine();
  setupHistoryTab();
  if (typeof setupConversationTabs === 'function') setupConversationTabs();
  setupImageGallery();
  setupImageGen();

  // Restore a persisted message queue from a previous page load (if any).
  if (typeof restoreQueue === 'function') {
    restoreQueue();
    if (typeof messageQueue !== 'undefined' && messageQueue.length && typeof renderMessageQueueTray === 'function') {
      renderMessageQueueTray();
      window.__queueRestored = true;
    }
  }

  // Connect WebSocket early so real-time engine events and send actions are available immediately
  connectWebSocket();

  // Load state and background data concurrently
  await Promise.allSettled([
    loadSettings(),
    loadHistory(),
    updateHistoryCountBadge(),
    checkUpstreamStatus(),
    checkGitRepoInfo(),
    refreshWorkspaceFilesList(),
    updateContextStats(),
    loadSkillsHub(),
  ]);
});

// WebSocket Connection
