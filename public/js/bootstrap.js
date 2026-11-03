// Initialize
document.addEventListener('DOMContentLoaded', async () => {
  await loadIdentity();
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
