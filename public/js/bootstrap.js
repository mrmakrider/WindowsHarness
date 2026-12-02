// Initialize
document.addEventListener('DOMContentLoaded', async () => {
  // Migration substrate (T1.5a / Step 1.3): enabled by default.
  // Opt-out / rollback via localStorage['harness.migration.worker'] = '0' | 'false'.
  // Never throws — a failure here must not break the classic bootstrap.
  try {
    const flag = localStorage.getItem('harness.migration.worker');
    const enabled = flag !== '0' && flag !== 'false';
    if (enabled && !window.__harnessSubstrate__) {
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

      // T1.5f: off-thread markdown rendering (Phase 2 · Slice 4). The render
      // worker computes HTML off the critical path; main thread still sanitizes
      // at the DOM write point. Falls back to main-thread rendering if the
      // worker cannot start.
      try {
        const [{ createRenderWorkerClient }, { createMarkdownRenderer }, { escapeHtml }, { installComponents }] =
          await Promise.all([
            import('../src/render/renderWorkerClient.js'),
            import('../src/render/markdown.js'),
            import('../src/render/escape.js'),
            import('../src/render/components/index.js'),
          ]);
        installComponents(window);
        const renderClient = createRenderWorkerClient({
          WorkerCtor: Worker,
          workerUrl: '/src/worker/render.worker.js',
          workerOptions: { type: 'module' },
        });
        substrate.renderTask = renderClient.render.bind(renderClient);
        substrate.renderWorkerReady = () => renderClient.ready;
        substrate.disposeRenderWorker = () => renderClient.dispose();
        const hooks = {};
        if (typeof resolveMediaUrl === 'function') hooks.resolveMediaUrl = resolveMediaUrl;
        if (typeof renderMermaidBlock === 'function') hooks.renderMermaidBlock = renderMermaidBlock;
        if (typeof renderChartBlock === 'function') hooks.renderChartBlock = renderChartBlock;
        hooks.onLinkPreview = (token, url) => {
          window.__pendingLinkPreviews = window.__pendingLinkPreviews || [];
          window.__pendingLinkPreviews.push({ token, url });
        };
        window.__harnessMarkdownRenderer__ = createMarkdownRenderer(hooks);
        window.__harnessEscapeHtml = escapeHtml;
      } catch (err) {
        console.warn('[migration] render worker unavailable:', err);
      }

      window.__harnessSubstrate__ = substrate;
    }
  } catch (err) {
    console.warn('[migration] substrate unavailable:', err);
  }

  await loadIdentity();
  const authPromise = typeof setupAuth === 'function' ? setupAuth() : Promise.resolve({ authenticated: true });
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

  // Client-side router (T3.1)
  try {
    const { createRouter } = await import('../src/shared/router.js');
    window.__harnessRouter__ = createRouter({
      location: window.location,
      onRoute: route => {
        if (!route) return;
        const tabName = route.name === 'browser' ? 'preview' : route.name;
        if (typeof window.activateTab === 'function') {
          window.activateTab(tabName, true);
        }
        if (route.name === 'chat' && route.params.sessionId) {
          if (window.convTabs && typeof window.convTabs.activateTab === 'function') {
            window.convTabs.activateTab(route.params.sessionId, false);
          } else if (typeof window.selectConversationTab === 'function') {
            window.selectConversationTab(route.params.sessionId);
          }
        }
      },
    });
    window.__harnessRouter__.start();
  } catch (err) {
    console.warn('[router] failed to initialize:', err);
  }

  // Restore a persisted message queue from a previous page load (if any).
  if (typeof restoreQueue === 'function') {
    restoreQueue();
    if (typeof messageQueue !== 'undefined' && messageQueue.length && typeof renderMessageQueueTray === 'function') {
      renderMessageQueueTray();
      window.__queueRestored = true;
    }
  }

  // Connect WebSocket early so real-time engine status and send actions work immediately
  connectWebSocket();

  // Wait for auth check before firing protected HTTP fetches so unauthenticated
  // first loads do not trigger spurious 401 toast errors.
  const authState = await authPromise.catch(() => ({ authenticated: false }));
  if (authState && authState.authenticated) {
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
  }
});

// WebSocket Connection
