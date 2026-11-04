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
