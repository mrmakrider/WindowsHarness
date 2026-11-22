// Initialize
document.addEventListener('DOMContentLoaded', async () => {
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
