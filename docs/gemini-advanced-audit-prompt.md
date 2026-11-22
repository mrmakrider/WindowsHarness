You are a senior full-stack code reviewer. You are auditing the "Windows Harness" project: an autonomous AI coding agent for Microsoft Windows, built with Node.js / Express (backend) and vanilla JS/HTML/CSS (frontend). The user wants to improve the FRONTEND and BACKEND.

Produce a structured Markdown report with:
1. Summary (project health, scale, strengths).
2. Backend findings: architecture, API routes, security, error handling, MCP integrations, performance, monoliths (e.g. server/index.js ~160KB, server/tools/index.js ~151KB), maintainability, testability. Give concrete file-level recommendations with severity labels (P0/P1/P2) and estimated effort.
3. Frontend findings: DOM/CSS architecture, JS modularity, state management, accessibility, performance, code duplication, dead code (note public/ids_used.txt and selectors_used.txt exist). Same severity/effort format.
4. Risks & quick wins (top 10, prioritized).
5. Suggested phased refactoring roadmap.

Be specific, concrete, and actionable. Reference actual files/functions you see. Do not invent facts not present in the context.

===== PROJECT CONTEXT =====

# Windows Harness â€” Project Snapshots for AI Audit

Generated: 2026-11-22T12:16:06.173Z

## Directory structure (selected)

```
  AGENTS.md (1001 B)
  CHANGELOG.md (2332 B)
  CONTRIBUTING.md (4475 B)
  LICENSE (1085 B)
  [dir] MakProject/
    AGENTS.md (969 B)
    InternalVapt.pdf (72356 B)
    architecture.md (2512 B)
    [dir] claude-skills/
      README.md (5648 B)
      THIRD_PARTY_NOTICES.md (46566 B)
      [dir] skills/
      [dir] spec/
      [dir] template/
    code-review.md (4407 B)
    corn_plantation.docx (44668 B)
    corn_plantation.pdf (36658 B)
    create_corn_docx.py (1539 B)
    create_corn_research_report.py (28843 B)
    get_faostat.py (1355 B)
    index.html (9682 B)
    readme_jsd.md (5552 B)
    script.js (15287 B)
    skills-main.zip (35116 B)
    style.css (10316 B)
    test.txt (35107 B)
  README.md (10224 B)
  SECURITY.md (2815 B)
  Start-WindowsHarness.ps1 (1777 B)
  WindowsHarness.bat (727 B)
  WindowsHarness.deps.json (415 B)
  WindowsHarness.dll (5632 B)
  WindowsHarness.exe (139776 B)
  WindowsHarness.pdb (10964 B)
  WindowsHarness.runtimeconfig.json (331 B)
  [dir] bin/
  browser-smoke.mjs (1317 B)
  build_err.log (9958 B)
  bukra-test.html (3209 B)
  callback.err.log (301 B)
  callback.out.log (206 B)
  [dir] chatbridge/
    README.md (9407 B)
    package.json (549 B)
    [dir] public/
      bridge.js (11286 B)
      index.html (32971 B)
    [dir] src/
      api.js (6570 B)
      config.js (804 B)
      context-manager.js (5038 B)
      cookies.js (2070 B)
      demo.js (3290 B)
      edits.js (3297 B)
      harness-router.js (7512 B)
      index.js (11496 B)
      profiles.js (5157 B)
      [dir] providers/
      server.js (1207 B)
      store.js (3304 B)
      [dir] util/
      workspace-reader.js (3799 B)
    [dir] test/
      context-manager.test.js (2864 B)
      cookies.test.js (1546 B)
      deepseek.test.js (944 B)
      edits.test.js (2217 B)
      profiles.test.js (1418 B)
      providers.test.js (1424 B)
      router.e2e.test.js (2297 B)
      store.test.js (2379 B)
      workspace-reader.test.js (2085 B)
  [dir] config/
    [dir] mcp/
      servers.json (1296 B)
  [dir] docs/
    ANDROID_FEATURE_MATRIX.md (9291 B)
    ARCHITECTURE.md (3008 B)
    BING-WORKFLOW.md (2550 B)
    BROWSER_AUDIT.md (3342 B)
    CAPABILITY_REPORT.md (2028 B)
    CAPABILITY_REVIEW.md (7175 B)
    CLAWBROWSER_RUNBOOK.md (4781 B)
    ENHANCEMENT_PLAN.md (24556 B)
    ENHANCEMENT_PLAN_CHECK.md (8630 B)
    HANDOFF.md (6001 B)
    IMAGE-GEN.md (3363 B)
    MEMORY.md (2518 B)
    PACKAGING.md (2603 B)
    PROMPT-BEST-PRACTICES.md (6651 B)
    PROMPT-TECHNIQUE-DIVERSITY.md (3277 B)
    UPSTREAM-SYNC.md (5194 B)
  eslint.config.js (3378 B)
  fix-composer.js (418 B)
  fix-composer.py (734 B)
  [dir] image-gen-demo/
    index.html (26709 B)
  [dir] installer/
    WindowsHarness.iss (2247 B)
  man_running.svg (5907 B)
  [dir] memory/
    knowledge-base.json (2706 B)
  oc-free-probe.log (6843 B)
  oc-free-status.json (374 B)
  opencode.json (299 B)
  package-lock.json (103536 B)
  package.json (2561 B)
  provider-config.json (535 B)
  [dir] public/
    [dir] css/
      base.css (27120 B)
      browser.css (19525 B)
      chat.css (40569 B)
      files.css (32162 B)
      layout.css (21817 B)
      media-library.css (3740 B)
      modals.css (26298 B)
      modern.css (8220 B)
      responsive.css (16131 B)
      themes.css (9590 B)
    favicon.ico (509 B)
    favicon.svg (509 B)
    ids_used.txt (3674 B)
    index.html (183864 B)
    [dir] js/
      agent.js (55459 B)
      app-extra.js (44396 B)
      auth.js (6551 B)
      bootstrap.js (1486 B)
      browser.js (56856 B)
      composer.js (37596 B)
      connection.js (6001 B)
      core.js (9458 B)
      diff.js (3561 B)
      files.js (11689 B)
      history.js (52294 B)
      imagegen.js (21192 B)
      lightbox.js (12517 B)
      liveMode.js (11767 B)
      mcp-manager.js (15030 B)
      media-library.js (6550 B)
      modalManager.js (3031 B)
      rendering.js (12739 B)
      settings.js (82785 B)
      sysinfo.js (24678 B)
      tabs.js (19282 B)
      workspace.js (32191 B)
    selectors_used.txt (846 B)
    [dir] vendor/
      [dir] xterm/
  python_env_test.py (1067 B)
  [dir] scratch/
    build-context.mjs (2579 B)
    gemini-probe.mjs (1178 B)
    maiSaveServer.mjs (1676 B)
  [dir] scripts/
    audit-browser-view.mjs (1263 B)
    audit-ui-visuals.mjs (2475 B)
    auth-wabi.mjs (2998 B)
    bing-brief.mjs (11867 B)
    bing-download.mjs (5426 B)
    bootstrap-mcp.mjs (5400 B)
    claw-mcp-worker.ps1 (4580 B)
    claw-recover.ps1 (3695 B)
    enter-secret.mjs (2846 B)
    gemini-chat.mjs (5992 B)
    generate-image.mjs (33421 B)
    llm-call.mjs (827 B)
    oc-free-probe.mjs (3156 B)
    package-portable.ps1 (5073 B)
    plot-example.py (840 B)
    secret-box-github.mjs (5595 B)
    secret-box.mjs (7800 B)
    self-assessment.mjs (5900 B)
    send-test-result.png (205812 B)
    settings-console.mjs (14852 B)
    split-css.mjs (1857 B)
    split-frontend.mjs (2315 B)
    start-tools.mjs (1523 B)
    test-browser-send.mjs (2081 B)
    test-fetch-models.mjs (3584 B)
    test-live-nav.mjs (1280 B)
    thinking-expanded.png (144739 B)
    [dir] ui-audit/
      01-main-dashboard.png (163223 B)
      02-settings-modal.png (193594 B)
      03-files-editor.png (126499 B)
      04-terminal.png (130151 B)
      05-split-view.png (252280 B)
    verify-browser-redesign.mjs (5155 B)
    verify-conversation-tabs.mjs (8848 B)
    verify-fetch-models.mjs (5925 B)
    verify-send-button.mjs (3571 B)
    verify-tab-switch-perf.mjs (4359 B)
    verify-thinking-toggle.mjs (5342 B)
  [dir] server/
    agentEngine.js (72652 B)
    [dir] browser/
      browserController.js (56723 B)
      cookieImport.js (8284 B)
    checkpoint.js (6488 B)
    config.js (26697 B)
    [dir] docs/
      [dir] openapi/
    index.js (159698 B)
    [dir] lib/
      activity.js (2256 B)
      auth.js (6112 B)
      auth.ts (7364 B)
      automations.js (4919 B)
      backup.js (5253 B)
      bookmarks.js (2411 B)
      codegraph.js (5701 B)
      contextBudget.js (8930 B)
      costLedger.js (4989 B)
      dpapi.js (8191 B)
      fileHistory.js (7007 B)
      generateMaiWeb.js (8768 B)
      github.js (5258 B)
      harnessConfig.js (3637 B)
      httpMcpClient.js (10484 B)
      liveMode.js (5089 B)
      llm-call.js (7107 B)
      mcpClient.js (10514 B)
      mcpConfigParser.js (6815 B)
      mcpNames.js (1023 B)
      mcpOAuth.js (10863 B)
      mcpReconnectPolicy.js (2189 B)
      pluginAdapter.js (24741 B)
      pluginHooks.js (14634 B)
      questionAutoContinue.js (3993 B)
      runRecovery.js (1755 B)
      searchPool.js (13772 B)
      security.js (5326 B)
      sessionsUtil.js (1905 B)
      storageScanner.js (22546 B)
      tieredMemory.js (22270 B)
      toolOutputStore.js (5113 B)
      upstreamPortStore.js (3870 B)
      upstreamTriage.js (7195 B)
      userIdentity.d.ts (128 B)
      userIdentity.js (2304 B)
      verify.js (2223 B)
      visitor.js (3191 B)
      visualGuide.js (9476 B)
    [dir] llm/
      providers.js (43541 B)
    mcpManager.js (29284 B)
    memory.js (11636 B)
    [dir] middleware/
      auth.js (1604 B)
      csrf.js (1212 B)
      loopback.js (887 B)
      rateLimit.js (1781 B)
      securityHeaders.js (1582 B)
    repomap.js (7657 B)
    [dir] routes/
      auth.js (1828 B)
    [dir] scripts/
      check-updates.js (1235 B)
      triage-updates.js (3449 B)
    [dir] skills/
      index.js (33037 B)
    terminal.js (3939 B)
    [dir] tools/
      index.js (151130 B)
    updater.js (13613 B)
    [dir] validation/
      schemas.js (6267 B)
      validate.js (659 B)
  [dir] src-launcher/
    Program.cs (2341 B)
    WindowsHarness.csproj (289 B)
    [dir] bin/
      [dir] Debug/
      [dir] Release/
    [dir] obj/
      [dir] Debug/
      [dir] Release/
      WindowsHarness.csproj.nuget.dgspec.json (22066 B)
      WindowsHarness.csproj.nuget.g.props (1143 B)
      WindowsHarness.csproj.nuget.g.targets (150 B)
      project.assets.json (21419 B)
      project.nuget.cache (833 B)
  [dir] temp_repo/
    CHANGELOG.md (191013 B)
    CODE_OF_CONDUCT.md (2344 B)
    CONTRIBUTING.md (2994 B)
    FEATURES.md (79124 B)
    LICENSE (1084 B)
    PRIVACY.md (2533 B)
    README.md (16242 B)
    SECURITY.md (12507 B)
    [dir] app/
      build.gradle.kts (16923 B)
      proguard-rules.pro (1978 B)
      [dir] src/
    build.gradle.kts (1473 B)
    [dir] docs/
      [dir] configuration/
      harness.schema.json (14502 B)
    [dir] gradle/
      libs.versions.toml (4412 B)
      [dir] wrapper/
    gradle.properties (661 B)
    gradlew (9006 B)
    gradlew.bat (2959 B)
    helloworld.txt (13 B)
    [dir] local_gpu/
      build.gradle.kts (629 B)
      [dir] src/
    [dir] repowiki/
      01-application-initialization-and-state.md (12168 B)
      02-ui-shell-navigation-and-layouts.md (15008 B)
      03-foreground-service-and-execution-host.md (14519 B)
      04-settings-architecture-and-search.md (16794 B)
      05-chat-screen-and-view-model.md (13347 B)
      06-conversation-lifecycle-and-history.md (14641 B)
      07-message-rendering-and-markdown.md (16012 B)
      08-rich-responses-and-interactive-components.md (17908 B)
      09-activity-timeline-and-tool-cards.md (14302 B)
      10-composer-attachments-and-voice.md (14869 B)
      11-chat-agents-and-personalization.md (14750 B)
      12-chat-search-saved-answers-and-sharing.md (14839 B)
      13-chat-to-code-handoff.md (16094 B)
      14-agent-execution-engine.md (14960 B)
      15-run-lifecycle-recovery-and-verification.md (14843 B)
      16-context-management-and-compaction.md (15473 B)
      17-reasoning-and-thinking-levels.md (15044 B)
      18-streaming-retries-and-fallback.md (15762 B)
      19-subagents.md (13927 B)
      20-todos-steering-and-side-questions.md (13090 B)
      21-universal-memory-and-project-notes.md (16970 B)
      22-live-mode.md (15300 B)
      23-llm-core-contracts.md (15824 B)
      24-anthropic-and-gemini-providers.md (18082 B)
      25-openai-compatible-and-responses-providers.md (18195 B)
      26-chatgpt-accounts.md (19333 B)
      27-harness-keyless-provider.md (18022 B)
      28-model-catalog-and-capabilities.md (12836 B)
      29-pricing-cost-and-usage.md (12460 B)
      30-provider-controls-and-fallback-chains.md (14964 B)
      31-model-picker-and-per-chat-models.md (12695 B)
      32-local-models-and-9router.md (18764 B)
      33-tool-framework-and-permissions.md (13214 B)
      34-shell-execution-and-device-access.md (14844 B)
      35-shell-policy-and-secret-redaction.md (14356 B)
      36-background-processes.md (12469 B)
      37-file-tools-history-and-restore.md (15086 B)
      38-patch-diff-and-fuzzy-editing.md (12723 B)
      39-git-and-github-tools.md (14315 B)
      40-web-research-and-search-backends.md (13911 B)
      41-network-http-and-tls-diagnostics.md (11587 B)
      42-browser-control-and-web-preview.md (14810 B)
      43-device-and-environment-tools.md (12587 B)
      44-codegraph-repo-map-and-code-search.md (12078 B)
      45-workspace-manager-and-routing.md (14110 B)
      46-virtual-file-system-saf-and-ignore-filters.md (11343 B)
      47-storage-access-and-app-workspace.md (18062 B)
      48-file-manager-import-and-sharing.md (13960 B)
      49-editor-language-tools-and-drafts.md (19511 B)
      50-checkpoints-undo-and-file-history.md (16137 B)
      51-storage-inventory-and-cleanup.md (17359 B)
      52-plugin-manager-and-discovery.md (14832 B)
      53-plugin-formats-hooks-and-sandbox.md (19257 B)
      54-skills-system-and-manager.md (16776 B)
      55-slash-commands-snippets-and-prompts.md (17945 B)
      56-workspace-configuration.md (15849 B)
      57-mcp-client-manager.md (14710 B)
      58-mcp-transports-oauth-and-adapters.md (19191 B)
      59-ssh-remote-development.md (16222 B)
      60-ftp-and-sftp-transfers.md (18210 B)
      61-interactive-terminal.md (19337 B)
      62-scheduled-automations.md (19619 B)
      63-telegram-remote-control.md (19378 B)
      64-theme-palettes-and-canvas.md (15956 B)
      65-motion-glass-and-haptics.md (17656 B)
      66-learn-tips-and-whats-new.md (15805 B)
      67-localization.md (15523 B)
      68-database-and-persistence.md (16592 B)
      69-backups-and-encryption.md (17183 B)
      70-security-model-and-approvals.md (20672 B)
      71-background-reliability-and-live-activities.md (18394 B)
      72-update-manager-and-install-routes.md (17869 B)
      73-troubleshooting-and-diagnostics.md (20028 B)
      74-build-ci-and-testing.md (18620 B)
      75-shared-core-models.md (15284 B)
      README.md (6627 B)
    [dir] scripts/
      [dir] editor-tools/
      [dir] local-model-smoke/
      [dir] release-smoke/
      test_legacy_storage.sh (2786 B)
      test_message_truncation.py (2423 B)
    settings.gradle.kts (464 B)
  test.html (3001 B)
  test_output.txt (4578 B)
  [dir] tests/
    auth.test.js (2880 B)
    automations.test.js (3976 B)
    backup.test.js (3378 B)
    bing-brief.test.js (4849 B)
    bing-download.test.js (1251 B)
    bookmarks.test.js (1317 B)
    browser-controller.test.js (7768 B)
    browser.integration.test.js (17394 B)
    checkpoint.test.js (4840 B)
    codegraph.test.js (1677 B)
    cookie-import.test.js (2019 B)
    costLedger.test.js (2012 B)
    custom-media-llm.test.js (6388 B)
    custom-settings-routes.test.js (2074 B)
    diagnose-browser-auth.test.js (10302 B)
    dpapi.test.js (1564 B)
    emptyArgumentsHint.test.js (1956 B)
    file-history.test.js (2774 B)
    git-tools.test.js (4149 B)
    github.test.js (1339 B)
    harnessConfig.test.js (1647 B)
    llm-provider-wire.test.js (14833 B)
    mai-llm-provider.test.js (4706 B)
    mai-provider.test.js (1544 B)
    mcpClient.test.js (8404 B)
    mcpFeatures.test.js (10817 B)
    mcpOAuth-callback.test.js (1694 B)
    mcpOAuth-e2e.test.js (5483 B)
    mcpWorkspace.test.js (7778 B)
    mediaSelfHealing.test.js (4649 B)
    memory-upgrade.test.js (2772 B)
    opencode-tool.test.js (1698 B)
    openrouterGate.test.js (2604 B)
    phase1-autonomy.test.js (6161 B)
    phase2-terminal.test.js (1431 B)
    phase2-tools.test.js (6574 B)
    phase3-adapter.test.js (7080 B)
    phase3-hooks.test.js (2877 B)
    phase3-skills-manager.test.js (8987 B)
    phase4-context-meter.test.js (3007 B)
    phase4-live-mode.test.js (5479 B)
    phase4-resume-search.test.js (7533 B)
    phase4-storage.test.js (5370 B)
    questionAutoContinue.test.js (3228 B)
    queueAndImages.test.js (11297 B)
    repomap.test.js (2667 B)
    security-hardening.test.js (5760 B)
    security.test.js (3125 B)
    sessionsUtil.test.js (1864 B)
    stop-agent-action.test.js (4498 B)
    tieredMemory.test.js (5771 B)
    tool-sandbox.test.js (2444 B)
    updater.test.js (5920 B)
    upstream-triage.test.js (4937 B)
    userIdentity.test.js (1758 B)
    verify.test.js (1755 B)
    visitor.test.js (2197 B)
  tsconfig.json (686 B)
  welcome_app.py (35 B)
```

## Source excerpts

### `package.json` (62 of 62 lines)

```js
{
  "name": "windows-harness",
  "version": "1.1.0",
  "type": "module",
  "description": "Windows Harness - Autonomous AI Coding Agent for Microsoft Windows (Ported from Sanuu7/AndroidHarness with Live Upstream Sync)",
  "main": "server/index.js",
  "scripts": {
    "start": "node server/index.js",
    "app": "node server/index.js --launch",
    "check-updates": "node server/scripts/check-updates.js",
    "triage": "node server/scripts/triage-updates.js",
    "triage:write": "node server/scripts/triage-updates.js --write",
    "test": "node --test --test-force-exit \"tests/*.test.js\"",
    "test:watch": "node --test --watch \"tests/*.test.js\"",
    "coverage": "node --test --experimental-test-coverage \"tests/*.test.js\"",
    "coverage:lcov": "node --test --experimental-test-coverage --test-reporter=lcov \"tests/*.test.js\" > coverage/lcov.info",
    "lint": "eslint server/ public/ tests/",
    "lint:fix": "eslint --fix server/ public/ tests/",
    "tsc": "tsc --noEmit",
    "assess": "node scripts/self-assessment.mjs",
    "assess:write": "node scripts/self-assessment.mjs --write",
    "llm:ask": "node scripts/llm-call.mjs",
    "mcp:bootstrap": "node scripts/bootstrap-mcp.mjs",
    "wabi:auth": "node scripts/auth-wabi.mjs",
    "probe:oc-free": "node scripts/oc-free-probe.mjs",
    "claw:recover": "powershell -NoProfile -ExecutionPolicy Bypass -File scripts/claw-recover.ps1",
    "claw:rotate": "powershell -NoProfile -ExecutionPolicy Bypass -File scripts/claw-recover.ps1 -Rotate",
    "claw:worker-demo": "powershell -NoProfile -ExecutionPolicy Bypass -File scripts/claw-mcp-worker.ps1 -Demo",
    "format": "prettier --write \"server/**/*.js\" \"public/**/*.js\" \"tests/**/*.js\" \"*.{js,json}\"",
    "format:check": "prettier --check \"server/**/*.js\" \"public/**/*.js\" \"tests/**/*.js\" \"*.{js,json}\"",
    "verify": "npm run lint && npm run tsc && npm test"
  },
  "keywords": [
    "ai-agent",
    "coding-agent",
    "windows",
    "androidharness",
    "llm",
    "autonomous"
  ],
  "author": "Windows Harness Contributors",
  "license": "MIT",
  "dependencies": {
    "@modelcontextprotocol/server-filesystem": "2.2.0",
    "@modelcontextprotocol/server-memory": "2.1.0",
    "cors": "2.8.6",
    "express": "4.22.3",
    "node-pty": "^1.1.0",
    "playwright-core": "^1.64.1",
    "ws": "8.22.0",
    "zod": "^4.6.7"
  },
  "devDependencies": {
    "@types/express": "^5.0.6",
    "@types/node": "^26.6.6",
    "eslint": "^10.0.0",
    "prettier": "^3.3.0",
    "tsx": "^4.23.15",
    "typescript": "^7.0.2"
  }
}

```

### `.env.example` (44 of 44 lines)

```js
# â”€â”€ Windows Harness Â· Image/Video provider secrets â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
# Copy this file to .env and fill in values (or use the local "Secret Box"
# UI: `node scripts/secret-box.mjs` â†’ writes here automatically).
# .env is git-ignored â€” never commit real secrets.

# Cloudflare Workers AI (free tier: 10,000 neurons/day; $0.011/1K beyond)
# Get token: https://dash.cloudflare.com/profile/api-tokens  (role: Workers AI)
# Account ID: shown in https://dash.cloudflare.com â†’ Workers & Pages
CF_API_TOKEN=
CF_ACCOUNT_ID=

# Optional budget guard (defaults shown). The generator refuses to exceed these.
# Neurons are estimated per model; stay under 10,000/day to remain free.
CF_DAILY_NEURON_CAP=9000
CF_DAILY_IMAGE_CAP=0

# Hugging Face Inference (free tier, rate-limited)
# Token: https://huggingface.co/settings/tokens  (read)
HF_TOKEN=

# fal.ai video (LTX text-to-video) â€” free tier/credits
# Key: https://fal.ai/dashboard/keys
FAL_KEY=

# Microsoft MAI (Foundry / Azure AI Inference)
#   - Image (text-to-image): in the app select "Microsoft MAI Image (Web)" â€” it
#     generates through your signed-in Microsoft account in the Harness browser
#     (no API key needed). The CLI (--provider mai) uses Azure AI Foundry.
#   - LLM chat (MAI Thinking / Code / Cyber): the "Microsoft MAI (Foundry)"
#     provider calls the OpenAI-compatible /mai/v1 Chat Completions endpoint.
#     Set the Foundry resource endpoint + API key (or a Microsoft Entra ID
#     token). Example endpoint: https://<resource>.services.ai.azure.com
MAI_FOUNDRY_ENDPOINT=
MAI_FOUNDRY_KEY=
# Optional: authenticate with a Microsoft Entra ID bearer token instead of an
# API key (az account get-access-token --resource https://cognitiveservices.azure.com)
AZURE_ENTRA_TOKEN=
# Optional: override the default MAI image model id used by the Foundry API.
MAI_API_MODEL=microsoft/mai-image-2.7

# OpenAI-compatible images endpoint (optional; e.g. OpenAI, Together, Groq)
IMAGE_API_BASE=
IMAGE_API_KEY=

```

### `provider-config.json` (11 of 11 lines)

```js
{
  "defaultProvider": "mai",
  "cloudflareModel": "flux-1-schnell",
  "maiModel": "microsoft/mai-image-2.7",
  "defaultLLM": "nvidia/nemotron-3-ultra-550b-a55b:free",
  "llmProvider": "openrouter",
  "llmFallback": ["gemini/gemini-2.5-flash", "cloudflare/mistral-7b-instruct-v0.2-lora"],
  "resilientCaller": "scripts/llm-call.mjs",
  "llmNote": "Resilient free-LLM default (2026-11). Primary + fallback chain so rate limits degrade gracefully instead of stalling the project. Uses retry/backoff, then escalates through providers."
}

```

### `AGENTS.md` (25 of 25 lines)

```js
# AGENTS.md - Development Rules for Windows Harness

> This file provides project context, build commands, and architectural rules for Windows Harness AI Agent.

## 1. Project Overview
- **Project Name:** Windows Harness
- **Primary Environment:** Microsoft Windows (PowerShell)
- **Tech Stack:** Node.js / JavaScript / TypeScript

## 2. Common Commands
- Start: `npm start` or `npm run start`
- Test: `npm test`
- Lint: `npm run lint`

## 3. Code & Architecture Guidelines
- Always explore files using `search_files` or `grep` before making changes.
- Prefer `edit_file` for targeted updates; use `write_file` when creating new components.
- Run tests or builds via `shell` to verify changes before completing tasks.
- Keep components modular and maintainable.
- Respect existing code formatting and styling conventions.

## 4. Windows Development Specifics
- Shell commands run in `powershell.exe`. Use valid PowerShell syntax.
- Paths should use forward slashes or standard Windows relative paths.

```

### `server/config.js` (350 of 746 lines)

```js
import fs from 'fs';
import path from 'path';
import { secureLoad, secureStore } from './lib/dpapi.js';

// Placeholder substituted for real secret values when settings are serialized
// out to the client. The server preserves the existing stored secret when the
// client returns this placeholder unchanged.
export const REDACTED_SECRET = 'â€¢â€¢â€¢setâ€¢â€¢â€¢';

const DATA_DIR = path.join(process.cwd(), '.harness-data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

const DEFAULT_SETTINGS = {
  activeProvider: 'harness',
  activeModel: 'kilo-auto/free',
  permissionMode: 'FULL_AUTO', // 'CONFIRM_ALL' | 'CONFIRM_RISKY' | 'FULL_AUTO' | 'FULL_ACCESS'
  agentMode: 'CODE', // 'CODE' | 'ARCHITECT' | 'ASK' | 'DEBUG'
  conversationType: 'auto', // 'auto' | 'chat' | 'image' | 'video' | 'audio'
  adaptiveMediaRouting: {
    enabled: true,
    autoDetectPromptIntent: true,
    autoHealImageModelErrors: true,
    autoHealImageErrors: true,
    adaptiveFallback: true,
    fallbackProvider: 'harness',
    fallbackModel: 'kilo-auto/free',
    requestTimeoutSeconds: 120,
    maxRetries: 2,
    fastRouterModel: '',
    visionModel: '',
    embeddingModel: '',
    autoTruncateLargeOutput: true,
    defaultImageProvider: 'auto',
    defaultVideoProvider: 'auto',
  },
  imageGen: {
    provider: 'auto',
    model: 'agnes-image-2.5-flash',
    apiBase: '',
    apiKey: '',
    customHeaders: '',
    width: 1024,
    height: 1024,
    aspectRatio: '1:1',
    steps: 25,
    cfgScale: 7.5,
    sampler: 'auto',
    negativePrompt: '',
    seed: -1,
    format: 'png',
  },
  videoGen: {
    provider: 'auto',
    model: 'veo-3.0-generate-001',
    apiBase: '',
    apiKey: '',
    customHeaders: '',
    durationSeconds: 5,
    resolution: '720p',
    aspectRatio: '16:9',
    fps: 24,
    motionBucket: 127,
    negativePrompt: '',
  },
  audioGen: {
    provider: 'browser',
    model: 'tts-1',
    apiBase: '',
    apiKey: '',
    customHeaders: '',
    voice: 'alloy',
    speed: 1.0,
    format: 'mp3',
    sttProvider: 'browser',
    sttModel: 'whisper-1',
    sttApiBase: '',
    sttApiKey: '',
  },
  globalModelDefaults: {
    contextWindow: 128000,
    autoCompactThreshold: 80,
    thinkingLevel: 'medium',
    customInstructions: '',
  },
  currentWorkspace: process.cwd(),
  workspaceHistory: [process.cwd()],
  thinkingLevel: 'medium', // 'off' | 'low' | 'medium' | 'high'
  autoUpdateIntervalMinutes: 30,
  autoUpdateEnabled: true,
  shellPreference: 'powershell', // 'powershell' | 'cmd'
  browserHeadless: true, // headless Edge (true) vs visible Native Edge window (false). Visible mode is required to pass AWS WAF bot challenges on sites like DeepSeek.
  browserElevated: false, // elevated browser permissions (--no-sandbox, relaxed flags). Use only when you need Linux-browser parity for sites that block sandboxed Edge.
  autoContinueQuestions: true, // Auto-continue questions after 5 min with recommended option (upstream 3.4 parity)
  questionTimeoutMs: 300000, // 5 minutes (default)
  showTodoList: true, // Show/hide agent to-do checklist in Code
  allowSubagents: true, // Master switch: enable or block subagent execution
  disabledSkills: [], // Disabled skill IDs list (upstream SkillsScreen parity)
  resumePrompt: '', // Custom prompt sent when resuming tasks (upstream #88)
  webSearchProvider: 'keyless', // 'keyless' | 'brave' | 'tavily'
  searchKeys: {
    brave: [],
    tavily: [],
  },
  providers: {
    custom: {
      id: 'custom',
      name: 'Custom OpenAI-Compatible Provider',
      type: 'OPENAI_COMPAT',
      baseUrl: '',
      apiKey: '',
      defaultModel: '',
      customHeaders: '',
      temperature: 0.2,
      contextWindow: 128000,
      maxTokens: 4096,
      topP: 0.95,
      supportsTools: true,
      stream: true,
      systemPrompt: '',
      models: [],
      isCustom: true,
    },
    harness: {
      id: 'harness',
      name: 'Harness Keyless (Community Pool: Kilo + Pollinations)',
      type: 'OPENAI_COMPAT',
      baseUrl: 'https://api.kilo.ai/api/gateway',
      apiKey: 'harness-keyless',
      defaultModel: 'kilo-auto/free',
      isKeyless: true,
      models: [
        {
          id: 'kilo-auto/free',
          name: 'Kilo Auto Free Router (Default)',
          category: 'Auto',
          note: 'Kilo Â· ~200 req/hr per IP',
        },
        { id: 'openai-fast', name: 'Pollinations Fast', category: 'Fast', note: 'Pollinations Â· ~4 req/min per IP' },
        { id: 'deepseek/deepseek-chat', name: 'DeepSeek V3 (Free Gateway)', category: 'General', note: 'Free Keyless' },
        {
          id: 'qwen/qwen-2.5-coder-32b-instruct',
          name: 'Qwen 2.5 Coder 32B',
          category: 'Coding',
          note: 'Free Keyless',
        },
        { id: 'meta-llama/llama-3.3-70b-instruct', name: 'Llama 3.3 70B', category: 'General', note: 'Free Keyless' },
      ],
    },
    kilo: {
      id: 'kilo',
      name: 'Kilo Code / Gateway (Keyless Free Tier)',
      type: 'OPENAI_COMPAT',
      baseUrl: 'https://api.kilo.ai/api/gateway',
      apiKey: 'harness-keyless',
      defaultModel: 'kilo-auto/free',
      isKeyless: true,
      models: [
        { id: 'kilo-auto/free', name: 'Kilo Auto Free Router', category: 'Auto', note: 'Free Gateway (~200 req/hr)' },
        { id: 'deepseek/deepseek-chat', name: 'DeepSeek Chat (V3)', category: 'General', note: 'Free Gateway' },
        { id: 'deepseek/deepseek-r1', name: 'DeepSeek R1 (Reasoning)', category: 'Reasoning', note: 'Free Gateway' },
        {
          id: 'qwen/qwen-2.5-coder-32b-instruct',
          name: 'Qwen 2.5 Coder 32B',
          category: 'Coding',
          note: 'Free Gateway',
        },
        {
          id: 'meta-llama/llama-3.3-70b-instruct',
          name: 'Llama 3.3 70B Instruct',
          category: 'General',
          note: 'Free Gateway',
        },
      ],
    },
    openrouter: {
      id: 'openrouter',
      name: 'OpenRouter (Free Keyless Models & Keyed)',
      type: 'OPENAI_COMPAT',
      baseUrl: 'https://openrouter.ai/api/v1',
      apiKey: '',
      defaultModel: 'deepseek/deepseek-r1:free',
      isKeyless: true,
      models: [
        {
          id: 'deepseek/deepseek-r1:free',
          name: 'DeepSeek R1 (Free)',
          category: 'Reasoning',
          note: 'OpenRouter Free Model',
        },
        {
          id: 'deepseek/deepseek-chat:free',
          name: 'DeepSeek V3 (Free)',
          category: 'General',
          note: 'OpenRouter Free Model',
        },
        {
          id: 'meta-llama/llama-3.3-70b-instruct:free',
          name: 'Llama 3.3 70B (Free)',
          category: 'General',
          note: 'OpenRouter Free Model',
        },
        {
          id: 'google/gemini-2.0-flash-exp:free',
          name: 'Gemini 2.0 Flash Exp (Free)',
          category: 'Fast',
          note: 'OpenRouter Free Model',
        },
        {
          id: 'mistralai/mistral-small-24b-instruct-2501:free',
          name: 'Mistral Small 24B (Free)',
          category: 'General',
          note: 'OpenRouter Free Model',
        },
        {
          id: 'qwen/qwen-2.5-coder-32b-instruct:free',
          name: 'Qwen 2.5 Coder 32B (Free)',
          category: 'Coding',
          note: 'OpenRouter Free Model',
        },
      ],
    },
    pollinations: {
      id: 'pollinations',
      name: 'Pollinations AI (100% Free & Keyless)',
      type: 'OPENAI_COMPAT',
      baseUrl: 'https://text.pollinations.ai/openai',
      apiKey: 'pollinations-free',
      defaultModel: 'openai-fast',
      isKeyless: true,
      models: [
        { id: 'openai-fast', name: 'OpenAI Fast (Default)', category: 'Fast', note: '100% Free Keyless' },
        { id: 'openai', name: 'GPT-4o Mini via Pollinations', category: 'General', note: '100% Free Keyless' },
        { id: 'mistral', name: 'Mistral Large via Pollinations', category: 'General', note: '100% Free Keyless' },
        {
          id: 'deepseek',
          name: 'DeepSeek Reasoning via Pollinations',
          category: 'Reasoning',
          note: '100% Free Keyless',
        },
      ],
    },
    ollama: {
      id: 'ollama',
      name: 'Ollama (Local Offline Zero-Key)',
      type: 'OPENAI_COMPAT',
      baseUrl: 'http://localhost:11434/v1',
      apiKey: 'ollama',
      defaultModel: 'qwen2.5-coder:latest',
      isKeyless: true,
      models: [
        { id: 'qwen2.5-coder:latest', name: 'Qwen 2.5 Coder', category: 'Coding', note: 'Local Offline' },
        { id: 'llama3.3:latest', name: 'Llama 3.3', category: 'General', note: 'Local Offline' },
        { id: 'deepseek-r1:latest', name: 'DeepSeek R1', category: 'Reasoning', note: 'Local Offline' },
      ],
    },
    lmstudio: {
      id: 'lmstudio',
      name: 'LM Studio (Local Offline Zero-Key)',
      type: 'OPENAI_COMPAT',
      baseUrl: 'http://127.0.0.1:1234/v1',
      apiKey: 'lm-studio',
      defaultModel: 'local-model',
      isKeyless: true,
      models: [
        { id: 'local-model', name: 'Active Loaded Model in LM Studio', category: 'Local', note: 'Local Offline' },
      ],
    },
    groq: {
      id: 'groq',
      name: 'Groq Cloud (Fast)',
      type: 'OPENAI_COMPAT',
      baseUrl: 'https://api.groq.com/openai/v1',
      apiKey: '',
      defaultModel: 'llama-3.3-70b-versatile',
      models: [
        { id: 'llama-3.3-70b-versatile', name: 'Llama 3.3 70B', category: 'General' },
        { id: 'deepseek-r1-distill-llama-70b', name: 'DeepSeek R1 Distill 70B', category: 'Reasoning' },
      ],
    },
    deepseek: {
      id: 'deepseek',
      name: 'DeepSeek Official',
      type: 'OPENAI_COMPAT',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      defaultModel: 'deepseek-chat',
      models: [
        { id: 'deepseek-chat', name: 'DeepSeek V3', category: 'General' },
        { id: 'deepseek-reasoner', name: 'DeepSeek R1', category: 'Reasoning' },
      ],
    },
    openai: {
      id: 'openai',
      name: 'OpenAI (Official)',
      type: 'OPENAI_COMPAT',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      defaultModel: 'gpt-4o',
      models: [
        { id: 'gpt-4o', name: 'GPT-4o', category: 'General' },
        { id: 'gpt-4o-mini', name: 'GPT-4o Mini', category: 'Fast' },
        { id: 'o1', name: 'o1 (Reasoning)', category: 'Reasoning' },
        { id: 'o3-mini', name: 'o3-mini', category: 'Reasoning' },
      ],
    },
    anthropic: {
      id: 'anthropic',
      name: 'Anthropic Claude',
      type: 'ANTHROPIC',
      baseUrl: 'https://api.anthropic.com/v1',
      apiKey: '',
      defaultModel: 'claude-3-7-sonnet-20250219',
      models: [
        { id: 'claude-3-7-sonnet-20250219', name: 'Claude 3.7 Sonnet (Hybrid Thinking)', category: 'Reasoning' },
        { id: 'claude-3-5-sonnet-20241022', name: 'Claude 3.5 Sonnet', category: 'General' },
        { id: 'claude-3-5-haiku-20241022', name: 'Claude 3.5 Haiku', category: 'Fast' },
      ],
    },
    gemini: {
      id: 'gemini',
      name: 'Google Gemini',
      type: 'GEMINI',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: '',
      defaultModel: 'gemini-2.5-flash',
      models: [
        { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash', category: 'Fast' },
        { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', category: 'General' },
        { id: 'gemini-3-flash-preview', name: 'Gemini 3 Flash Preview', category: 'Fast' },
        { id: 'gemini-3.1-pro-preview', name: 'Gemini 3.1 Pro Preview', category: 'Reasoning' },
        { id: 'gemini-3.5-flash', name: 'Gemini 3.5 Flash', category: 'Fast' },
        { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite', category: 'Fast' },
        { id: 'gemini-3.6-flash', name: 'Gemini 3.6 Flash', category: 'Fast' },
        { id: 'gemini-3.7-flash', name: 'Gemini 3.7 Flash', category: 'Fast' },
        { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', category: 'Fast' },
        { id: 'gemini-4-argon', name: 'Gemini 4 Argon', category: 'General' },
        { id: 'gemini-2.0-flash', name: 'Gemini 2.0 Flash', category: 'Fast' },
      ],
    },
    cloudflare: {
      id: 'cloudflare',
      name: 'Cloudflare Workers AI (OpenAI-Compatible)',
      type: 'OPENAI_COMPAT',
      accountId: '',
      apiToken: '',
      defaultModel: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
```

### `server/middleware/auth.js` (57 of 57 lines)

```js
/**
 * middleware/auth.js
 *
 * Authentication middleware:
 *   1. Resolve the logged-in account from the HTTP-only session cookie.
 *   2. Scope chat storage to the authenticated account.
 *   3. Gate every /api route behind login (except /api/auth/*).
 */
import { getCookie, getUserByToken, setCsrfCookie } from '../lib/auth.js';

const PUBLIC_API_PREFIXES = ['/api/auth', '/healthz'];

export function authMiddleware(rootDir) {
  const resolveAuth = (req, res, next) => {
    req.auth = null;
    const token = getCookie(req, 'wh_auth'); // AUTH_COOKIE
    if (token) {
      const acc = getUserByToken(rootDir, token);
      if (acc) req.auth = { user: acc, token };
    }
    next();
  };

  const scopeStorage = (req, res, next) => {
    if (req.auth && req.auth.user) {
      req.scope = {
        dataDir: req.auth.user.dataDir,
        userId: req.auth.user.username,
        isOwner: true,
      };
      if (!getCookie(req, 'XSRF-TOKEN') && res.cookie) {
        setCsrfCookie(res);
      }
    } else {
      req.scope = null;
    }
    next();
  };

  const gateApi = (req, res, next) => {
    const u = req.originalUrl || req.url;
    // Only gate /api routes (except public auth endpoints). Static assets, root, etc. pass through.
    if (!u.startsWith('/api/') && u !== '/api') {
      return next();
    }
    if (PUBLIC_API_PREFIXES.some(p => u === p || u.startsWith(p + '/'))) {
      return next();
    }
    if (!req.scope) return res.status(401).json({ error: 'login_required' });
    next();
  };

  return [resolveAuth, scopeStorage, gateApi];
}

export { PUBLIC_API_PREFIXES };

```

### `server/middleware/csrf.js` (36 of 36 lines)

```js
/**
 * middleware/csrf.js
 *
 * CSRF protection using the double-submit cookie pattern.
 *
 * State-changing methods (POST, PUT, PATCH, DELETE) require the
 * `X-XSRF-TOKEN` header to match the `XSRF-TOKEN` cookie. Safe methods
 * (GET, HEAD, OPTIONS) are exempt. The auth endpoints (/api/auth/*)
 * are exempt because they issue the CSRF cookie in the first place.
 *
 * Usage:
 *   import { csrfProtection } from './middleware/csrf.js';
 *   app.use('/api', csrfProtection());
 */
import { getCookie } from '../lib/auth.js';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const PUBLIC_API_PREFIXES = ['/api/auth'];

export function csrfProtection() {
  return (req, res, next) => {
    const u = req.originalUrl || req.url;
    if (PUBLIC_API_PREFIXES.some(p => u === p || u.startsWith(p + '/'))) {
      return next();
    }
    if (!STATE_CHANGING_METHODS.has(req.method)) return next();

    const cookieToken = getCookie(req, 'XSRF-TOKEN');
    const headerToken = req.headers['x-xsrf-token'] || '';
    if (!cookieToken || !headerToken || cookieToken !== headerToken) {
      return res.status(403).json({ error: 'csrf_token_missing_or_mismatch' });
    }
    next();
  };
}

```

### `server/middleware/rateLimit.js` (63 of 63 lines)

```js
/**
 * middleware/rateLimit.js
 *
 * Two token-bucket rate limiters:
 *   1. authRateLimit  - strict limiter for /api/auth/* POST (5/min per IP)
 *   2. generalRateLimit - general API limiter (600/min per IP)
 */
export function authRateLimit() {
  const WINDOW_MS = 60000;
  const MAX_HITS = 5;
  const buckets = new Map();

  return (req, res, next) => {
    const u = req.originalUrl || req.url;
    if (!u.startsWith('/api/auth/')) return next();
    if (req.method !== 'POST') return next();

    const ip = req.ip || req.connection?.remoteAddress || 'unknown';
    const now = Date.now();
    let b = buckets.get(ip);
    if (!b || now - b.resetAt > WINDOW_MS) {
      b = { hits: 0, resetAt: now };
      buckets.set(ip, b);
    }
    b.hits += 1;
    if (b.hits > MAX_HITS) {
      return res.status(429).json({
        error: 'Too many authentication attempts. Please slow down.',
      });
    }
    next();
  };
}

export function generalRateLimit() {
  const WINDOW_MS = 60000;
  const MAX_HITS = 600; // 600 req/min per IP cap
  const buckets = new Map();

  return (req, res, next) => {
    const ip = req.ip || req.connection?.remoteAddress || 'unknown';
    const now = Date.now();
    let b = buckets.get(ip);
    if (!b || now - b.resetAt > WINDOW_MS) {
      b = { hits: 0, resetAt: now };
      buckets.set(ip, b);
    }
    b.hits += 1;
    if (b.hits > MAX_HITS) {
      return res.status(429).json({ error: 'Too many requests. Please slow down.' });
    }

    // Opportunistic eviction of stale buckets so the map can't grow unbounded.
    if (buckets.size > 1000 && Math.random() < 0.01) {
      const cutoff = now - WINDOW_MS;
      for (const [k, v] of buckets) {
        if (now - v.resetAt > cutoff) buckets.delete(k);
      }
    }
    next();
  };
}

```

### `server/middleware/securityHeaders.js` (37 of 37 lines)

```js
/**
 * middleware/securityHeaders.js
 *
 * Content-Security-Policy and related security headers for Windows Harness.
 *
 * Configured to support:
 * - Local resources ('self')
 * - Inline styles and external fonts (Google Fonts)
 * - Inline event handlers and dynamic script/style loaders (CodeMirror, Mermaid via jsDelivr)
 * - Web workers via blob:
 * - Local & remote images, canvas blobs, data URIs
 * - WebSockets (ws:, wss:) and HTTP/HTTPS connections
 * - Embedded preview iframe (about:, blob:, data:, http:, https:)
 */
export function securityHeadersMiddleware() {
  return (req, res, next) => {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: ws: wss: http: https:; " +
        "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: https://cdn.jsdelivr.net https:; " +
        "script-src-elem 'self' 'unsafe-inline' 'unsafe-eval' blob: https://cdn.jsdelivr.net https:; " +
        "worker-src 'self' blob:; " +
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net https:; " +
        "font-src 'self' https://fonts.gstatic.com data: https:; " +
        "img-src 'self' data: blob: http: https:; " +
        "connect-src 'self' ws: wss: http: https:; " +
        "frame-src 'self' * blob: data: about:; " +
        "base-uri 'self'; " +
        "form-action 'self';",
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  };
}

```

### `server/middleware/loopback.js` (26 of 26 lines)

```js
/**
 * middleware/loopback.js
 *
 * Loopback-origin guard: rejects any request carrying a foreign `Origin`
 * header. The browser UI and API are served from the same loopback origin,
 * so a request from a malicious website targeting this local server is
 * blocked on both the read and write sides.
 */
export function loopbackOriginMiddleware() {
  return (req, res, next) => {
    const origin = req.headers.origin;
    if (!origin) return next();
    try {
      const u = new URL(origin);
      const h = u.hostname.toLowerCase().replace(/\[|\]/g, '');
      const isLoopback = h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
      if (!isLoopback) {
        return res.status(403).json({ error: 'Cross-origin request blocked.' });
      }
    } catch {
      return res.status(403).json({ error: 'Cross-origin request blocked.' });
    }
    next();
  };
}

```

### `server/lib/security.js` (160 of 160 lines)

```js
/**
 * security.js â€” Reusable Windows Harness security helpers.
 *
 * Contains:
 *   - assessCommandSafety(): shell command guardrail classification
 *     (blocked/risky patterns) so the agent can refuse or ask before
 *     executing destructive or privileged operations.
 *   - maskSecrets(): mask high-entropy credentials/API keys in live
 *     streams (chat, terminal) so secrets never leak to the UI logs.
 *
 * Used by the ToolRegistry (shell executor), the WebSocket broadcast
 * layer, and the terminal output forwarder.
 */

// Patterns that are almost always destructive or irreversible. When a
// command matches any of these it should be blocked unless the user
// explicitly overrides (e.g. via FULL_ACCESS + manual confirmation).
const BLOCKED_PATTERNS = [
  // Unix / PowerShell recursive destructive delete
  /\brm\s+-[rf]+\b/i,
  /\bRemove-Item\b[^\r\n]*(?:-Recurse|-Force)/i,
  /\bRemove-Item\s+-Path\s+'?\$env:USERPROFILE\b/i,
  /\bdel\s+\/f\s*\/s\s*\/q\b/i,
  // Disk / volume destruction
  /\bformat\s+[a-z]:/i,
  /\bdiskpart\b/i,
  /\bFormat-Volume\b/i,
  /\bClear-Disk\b/i,
  // Fork bomb / DoS
  /:\(\)\s*\{\s*:\|\s*:\&\s*\};/i,
  /\bwhile\s*\(\s*\$?\w+\s*\)\s*\{\s*(?:Start-Process|powershell|cmd|sh)\b/i,
  // Remove whole user profile / home
  /\bRemove-Item\s+.*\$env:USERPROFILE\b/i,
  /\brm\s+-[rf]+\s+(?:~|\.\/?|\.)\b/i,
];

// Patterns that are operationally risky but sometimes legitimate. These
// should trigger a confirmation prompt under CONFIRM_RISKY mode.
const RISKY_PATTERNS = [
  /\bgit\s+push\b/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bgit\s+clean\s+-[fd]x?\b/i,
  /\bgit\s+checkout\s+--\b/i,
  /\brmdir\b/i,
  /\bRemove-Item\b/i,
  /\bshutdown\b/i,
  /\bRestart-Computer\b/i,
  /\breg\s+(add|delete|import)\b/i,
  /\bSet-ItemProperty\s+-Path\s+'HKLM:/i,
  /\bNew-Service\b/i,
  /\bStop-Service\b/i,
  /\bnet\s+user\b/i,
  /\bicacls\b/i,
  /\btakeown\b/i,
  /\bcurl\s+.*\s+\|\s+(sh|powershell|bash)\b/i,
  /\bInvoke-Expression\s*\(.*\)/i,
  /\bSet-ExecutionPolicy\b/i,
  /\bEnable-PSRemoting\b/i,
];

/**
 * Classify a shell command for safety.
 * @param {string} command raw command string
 * @returns {{blocked:boolean, risky:boolean, reasons:string[]}}
 */
export function assessCommandSafety(command) {
  if (!command || typeof command !== 'string') {
    return { blocked: false, risky: false, reasons: [] };
  }

  const blockedReasons = BLOCKED_PATTERNS.filter(p => p.test(command)).map(() => 'destructive');
  const riskyReasons = RISKY_PATTERNS.filter(p => p.test(command)).map(() => 'risky-operational');

  return {
    blocked: blockedReasons.length > 0,
    risky: riskyReasons.length > 0,
    reasons: [...blockedReasons, ...riskyReasons],
  };
}

// Well-known high-entropy credential patterns.
const SECRET_PATTERNS = [
  // OpenAI / Anthropic style keys
  /sk-[a-zA-Z0-9T3BlbkFJ]{20,}/g,
  // AWS access key ids
  /AKIA[0-9A-Z]{16}/g,
  // GitHub tokens (ghp_/gho_/ghu_/ghs_/ghr_)
  /gh[pousr]_[0-9a-zA-Z]{36}/g,
  // Google API keys
  /AIza[0-9A-Za-z-_]{35}/g,
  // Stripe
  /sk_live_[0-9a-zA-Z]{24}/g,
  // Slack
  /xox[baprs]-[0-9a-zA-Z-]{10,}/g,
  // Private key headers
  /-----BEGIN\s+(RSA|EC|DSA|OPENSSH)?\s*PRIVATE KEY-----/g,
];

/**
 * Mask secrets in an incoming string, keeping only a short tail for
 * debugging. Returns the original value if it is not a string.
 * @param {*} input
 * @returns {*}
 */
export function maskSecrets(input) {
  if (typeof input !== 'string' || !input) return input;
  let out = input;
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, m => `â€¢â€¢â€¢â€¦${m.slice(-4)}`);
  }
  return out;
}

/**
 * Mask secrets inside a data object, recursively traversing string
 * values. Leaves all other types untouched.
 * @param {*} obj
 * @returns {*}
 */
export function maskSecretsInObject(obj) {
  if (typeof obj === 'string') return maskSecrets(obj);
  if (Array.isArray(obj)) return obj.map(v => maskSecretsInObject(v));
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = maskSecretsInObject(v);
    }
    return out;
  }
  return obj;
}

/**
 * Return true when `hostname` is in a private/reserved range that should be
 * blocked as an SSRF target, EXCEPT loopback, which is allowed (e.g. for the
 * browser proxy that previews local dev servers). Use `isPrivateHost` when
 * loopback must also be blocked.
 */
export function isBlockedProxyHost(hostname) {
  if (!hostname) return true;
  const h = hostname.toLowerCase().replace(/\[|\]/g, '');
  if (h === 'localhost' || h === '::1' || h === '127.0.0.1') return false; // loopback allowed
  if (h.startsWith('fe80:')) return true; // link-local
  if (/^f[cd][0-9a-f]{2}:/i.test(h)) return true; // IPv6 ULA
  const v4 = h.split('.');
  if (v4.length === 4 && v4.every(p => /^\d{1,3}$/.test(p))) {
    const n = v4.map(Number);
    if (n.some(x => x > 255)) return false;
    const [a, b] = n;
    if (a === 10) return true; // 10/8
    if (a === 127) return true; // 127/8
    if (a === 169 && b === 254) return true; // 169.254/16 (incl. cloud metadata)
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16/12
    if (a === 192 && b === 168) return true; // 192.168/16
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    return false;
  }
  return false;
}

```

### `server/lib/contextBudget.js` (120 of 248 lines)

```js
/**
 * ContextBudget
 *
 * A deterministic token/context budget manager for the agent loop.
 *
 * Modern agents must reason about their own context window: long tool-result
 * histories silently overflow context, inflate cost, and degrade quality.
 * This module estimates token counts, measures per-turn usage, and can
 * auto-compact history (dropping oldest non-essential turns) when a soft
 * threshold is exceeded.
 *
 * Estimation is heuristic (chars/4, ~1 token â‰ˆ 4 chars) and dependency-free,
 * which keeps it testable and fast. No external tokenizer is required.
 */

const CHARS_PER_TOKEN = 4;

/** @typedef {Object} ChatMessage
 * @property {string} role - message role (system, user, assistant, tool)
 * @property {string} [content] - message text content
 * @property {string} [thinking] - model thinking/reasoning text
 * @property {Array<{name:string, arguments:object|string}>} [toolCalls] - tool invocations
 */

/** Rough token estimate for a single text string (~1 token per 4 chars).
 * @param {string|null|undefined} text
 * @returns {number}
 */
export function estimateTokens(text) {
  if (text === null || text === undefined) return 0;
  return Math.ceil(String(text).length / CHARS_PER_TOKEN);
}

/** Rough token estimate for an array of chat messages.
 * @param {Array<ChatMessage>} messages
 * @returns {number}
 */
export function estimateMessagesTokens(messages) {
  if (!Array.isArray(messages)) return 0;
  let total = 0;
  for (const m of messages) {
    if (m && typeof m === 'object') {
      if (typeof m.content === 'string') total += estimateTokens(m.content);
      if (typeof m.thinking === 'string') total += estimateTokens(m.thinking);
      if (Array.isArray(m.toolCalls)) {
        for (const c of m.toolCalls) {
          if (c && c.name) total += estimateTokens(c.name);
          if (c && c.arguments) {
            total += estimateTokens(typeof c.arguments === 'string' ? c.arguments : JSON.stringify(c.arguments));
          }
        }
      }
    }
  }
  return total;
}

/** @typedef {Object} PerMessageToken
 * @property {number} index
 * @property {string} role
 * @property {number} tokens
 */

/**
 * Measure context usage breakdown per message.
 * @returns {Array<PerMessageToken>}
 */
export function perMessageTokens(messages) {
  return (messages || []).map((m, i) => ({
    index: i,
    role: m && m.role ? m.role : 'unknown',
    tokens: estimateMessagesTokens([m]),
  }));
}

/** @typedef {Object} CompactOptions
 * @property {number} [softLimit=120000] - target max estimated tokens
 * @property {number} [keepRecent=6] - messages to always retain at the tail
 * @property {number} [hardLimit=180000] - absolute never-exceed ceiling
 */

/** @typedef {Object} CompactResult
 * @property {Array<ChatMessage>} messages - compacted message list
 * @property {number} originalTokens - estimated tokens before compaction
 * @property {number} compactedTokens - estimated tokens after compaction
 * @property {number} dropped - count of messages removed
 */

/**
 * Compact a message list so its estimated total stays under `softLimit`.
 *
 * Strategy:
 *  - The system prompt is a separate string, so it is not in `messages`.
 *  - We always preserve the first turn (the first user instruction) and the
 *    most recent `keepRecent` messages (the active working set).
 *  - Old turns in the middle are compacted away first, oldest-first, but we
 *    never drop messages that are the latest user message for a continuation.
 *
 * @param {Array<ChatMessage>} messages - chat messages (role/content)
 * @param {CompactOptions} [opts]
 * @returns {CompactResult}
 */
export function compactMessages(messages, opts = {}) {
  const softLimit = opts.softLimit ?? 120000;
  const hardLimit = opts.hardLimit ?? 180000;
  const keepRecent = opts.keepRecent ?? 6;

  if (!Array.isArray(messages) || messages.length === 0) {
    return { messages: messages || [], originalTokens: 0, compactedTokens: 0, dropped: 0 };
  }

  const originalTokens = estimateMessagesTokens(messages);
  let dropped = 0;
  let working = [...messages];

  // First pass: enforce the hard ceiling by dropping oldest removable turns.
  if (originalTokens > hardLimit) {
    while (estimateMessagesTokens(working) > hardLimit && working.length > keepRecent + 1) {
      // Remove the oldest message that is NOT the first (index 0).
      const removableIdx = working.findIndex((_, i) => i > 0 && i < working.length - keepRecent);
```

### `server/index.js` (180 of 4213 lines)

```js
/* eslint-disable no-console */
import express from 'express';
import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import path from 'path';
import fs from 'fs';
import cors from 'cors';
import { spawn, exec } from 'child_process';
import util from 'util';
import { fileURLToPath } from 'url';

const execPromise = util.promisify(exec);

import { configManager, REDACTED_SECRET } from './config.js';
import { repoUpdater } from './updater.js';
import { maskSecrets } from './lib/security.js';
import { costLedger } from './lib/costLedger.js';
import { activityTracker } from './lib/activity.js';
import { filterSessions, paginateSessions, bulkDeleteSessions } from './lib/sessionsUtil.js';
import { AutomationsScheduler } from './lib/automations.js';
import { ToolRegistry } from './tools/index.js';
import { AgentEngine } from './agentEngine.js';
import { TerminalSession } from './terminal.js';
import { checkpointManager } from './checkpoint.js';
import { fileHistory } from './lib/fileHistory.js';
import { exportChats, importChats, exportSettingsEncrypted, importSettingsEncrypted } from './lib/backup.js';
import { browserController } from './browser/browserController.js';
import * as cookieImporter from './browser/cookieImport.js';
import { generateRepoMap } from './repomap.js';
import { mcpManager } from './mcpManager.js';
import { parsePaste } from './lib/mcpConfigParser.js';
import { skillsManager } from './skills/index.js';
import { getUserDataDir, getIdentity } from './lib/userIdentity.js';
import {
  registerAccount,
  authenticatePassword,
  createSession,
  getUserByToken,
  destroySession,
  setAuthCookie,
  clearAuthCookie,
  getCookie,
  AUTH_COOKIE,
} from './lib/auth.js';
import { chatbridgeRouter } from '../chatbridge/src/harness-router.js';
import { getProviderInstance, HarnessKeylessProvider } from './llm/providers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

// Per-OS-user namespace so multiple accounts on one machine never share chat
// state. All persistent per-session data lives under this directory.
const USER_DATA_DIR = getUserDataDir(ROOT_DIR);
try {
  fs.mkdirSync(USER_DATA_DIR, { recursive: true });
} catch {
  /* ignore */
}

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));

// Auth: resolve the logged-in account from the HTTP-only session cookie.
app.use((req, res, next) => {
  req.auth = null;
  const token = getCookie(req, AUTH_COOKIE);
  if (token) {
    const acc = getUserByToken(ROOT_DIR, token);
    if (acc) req.auth = { user: acc, token };
  }
  next();
});

// Chat storage is scoped to the authenticated account.
app.use((req, res, next) => {
  if (req.auth && req.auth.user) {
    req.scope = { dataDir: req.auth.user.dataDir, userId: req.auth.user.username, isOwner: true };
  } else {
    req.scope = null;
  }
  next();
});

// Gate all chat/history endpoints behind login.
const requireAuth = (req, res, next) => {
  if (!req.scope) return res.status(401).json({ error: 'login_required' });
  next();
};
app.use('/api/sessions', requireAuth);
app.use('/api/history', requireAuth);

// Permissive Content-Security-Policy supporting local developer tools, agent viewports, and eval
app.use((req, res, next) => {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: ws: wss: http: https:; " +
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: https://cdn.jsdelivr.net https:; " +
      "script-src-elem 'self' 'unsafe-inline' 'unsafe-eval' blob: https://cdn.jsdelivr.net https:; " +
      "worker-src 'self' blob:; " +
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https:; " +
      "font-src 'self' https://fonts.gstatic.com data: https:; " +
      "img-src 'self' data: blob: http: https:; " +
      "connect-src 'self' ws: wss: http: https:; " +
      "frame-src 'self' * blob: data:;",
  );
  next();
});

// --- Health / liveness endpoint (excluded from rate limiting) ---
app.get('/healthz', (req, res) => {
  res.json({ ok: true, uptime: process.uptime(), version: '1.1.0', time: new Date().toISOString() });
});

// --- Simple per-IP REST rate limiter (token bucket) ---
const RATE_LIMIT_WINDOW_MS = 60000;
const RATE_LIMIT_MAX_HITS = 600; // 600 req/min per IP cap
const rateBuckets = new Map();
app.use((req, res, next) => {
  const ip = req.ip || req.connection?.remoteAddress || 'unknown';
  const now = Date.now();
  let b = rateBuckets.get(ip);
  if (!b || now - b.resetAt > RATE_LIMIT_WINDOW_MS) {
    b = { hits: 0, resetAt: now };
    rateBuckets.set(ip, b);
  }
  b.hits += 1;
  if (b.hits > RATE_LIMIT_MAX_HITS) {
    return res.status(429).json({ error: 'Too many requests. Please slow down.' });
  }
  next();
});

// Initial settings
const settings = configManager.getSettings();
const activeWorkspace =
  settings.currentWorkspace && fs.existsSync(settings.currentWorkspace) ? settings.currentWorkspace : ROOT_DIR;
const toolRegistry = new ToolRegistry(activeWorkspace);
skillsManager.setWorkspace(activeWorkspace);
const agentEngine = new AgentEngine(toolRegistry, configManager);
let terminalSession = new TerminalSession(activeWorkspace);

// Apply persisted browser headless preference (default headless). Visible /
// non-headless mode is required to pass AWS WAF bot challenges on sites like
// DeepSeek; without it those sites fail to load chunks.
browserController.isHeadless = settings.browserHeadless !== false;

// Use a persistent browser profile so logins (cookies / localStorage) survive
// server restarts and headlessâ†”visible toggles. Without this, every browser
// relaunch starts from a clean slate and the user has to re-authenticate.
browserController.setProfileDir(path.join(USER_DATA_DIR, 'browser-profile'));

// --- ChatBridge (hosted-LLM continuity layer) â€” mounted for the internal browser ---
app.use('/chatbridge', chatbridgeRouter({
  dataDir: USER_DATA_DIR,
  workspace: activeWorkspace,
}));

// Activity observability: record agent tool runs as they happen.
agentEngine.on('tool_started', e => {
  activityTracker.record({ source: 'agent', tool: e.tool || e.name || 'run', ok: true });
});
agentEngine.on('tool_finished', e => {
  activityTracker.record({
    source: 'agent',
    tool: e.tool || e.name || 'run',
    ok: !e.error,
    error: e.error || null,
  });
});

// Automation scheduler: mirror of Manus "Automations" (schedule/event-triggered runs).
const automationsScheduler = new AutomationsScheduler(path.join(USER_DATA_DIR, 'automations.json'));
automationsScheduler.setHandler(async item => {
  const sessionId = item.sessionId || `session_auto_${Date.now()}`;
  await agentEngine.run({
    sessionId,
    prompt: item.prompt,
    history: [],
```

### `server/tools/index.js` (120 of 4048 lines)

```js
import fs from 'fs';
import path from 'path';
import os from 'os';
import { exec, spawn } from 'child_process';
import util from 'util';
import { checkpointManager } from '../checkpoint.js';
import { browserController } from '../browser/browserController.js';
import { generateRepoMap } from '../repomap.js';
import { skillsManager } from '../skills/index.js';
import { assessCommandSafety } from '../lib/security.js';
import { mcpManager } from '../mcpManager.js';
import { agentMemory } from '../memory.js';
import * as githubLib from '../lib/github.js';
import { bookmarkStore } from '../lib/bookmarks.js';
import { autoVerify as verifyWorkspaceChecks } from '../lib/verify.js';
import { codeGraphQuery } from '../lib/codegraph.js';
import { loadHarnessConfig } from '../lib/harnessConfig.js';
import { readVisualGuide } from '../lib/visualGuide.js';
import { toolOutputStore } from '../lib/toolOutputStore.js';
import { executeWebSearch } from '../lib/searchPool.js';
import { configManager } from '../config.js';
import { fileHistory } from '../lib/fileHistory.js';

const execPromise = util.promisify(exec);

/**
 * Read PNG/JPEG/GIF/WebP/BMP pixel dimensions by parsing the binary header.
 * Returns { width, height, format } (or default 0s / unknown format).
 */
function readImageDimensions(filePath) {
  const out = { width: null, height: null, format: null };
  let buf;
  try {
    buf = fs.readFileSync(filePath);
  } catch {
    return out;
  }
  if (buf.length < 24) return out;

  // PNG (8-byte signature, then IHDR chunk: W(4) H(4))
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    out.format = 'png';
    out.width = buf.readUInt32BE(16);
    out.height = buf.readUInt32BE(20);
    return out;
  }

  // JPEG (scan markers: SOF0-SOF15, excluding SOF1 used in JPEG 2000)
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    out.format = 'jpeg';
    let i = 2;
    while (i < buf.length - 9) {
      if (buf[i] !== 0xff) { i += 1; continue; }
      const marker = buf[i + 1];
      if (marker === 0xd8 || marker === 0xd9) { i += 2; continue; }
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc && marker !== 0xc6 && marker !== 0xca && marker !== 0xce) {
        out.height = buf.readUInt16BE(i + 5);
        out.width = buf.readUInt16BE(i + 7);
        return out;
      }
      i += 2 + len;
    }
    return out;
  }

  // GIF ("GIF87a"/"GIF89a")
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) {
    out.format = 'gif';
    out.width = buf.readUInt16LE(6);
    out.height = buf.readUInt16LE(8);
    return out;
  }

  // BMP ("BM")
  if (buf[0] === 0x42 && buf[1] === 0x4d) {
    out.format = 'bmp';
    out.width = buf.readInt32LE(18);
    out.height = Math.abs(buf.readInt32LE(22));
    return out;
  }

  // WebP (RIFF....WEBP)
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    out.format = 'webp';
    const vp8x = buf.indexOf(Buffer.from('VP8X'));
    if (vp8x > 0) {
      out.width = 1 + buf.readUIntLE(vp8x + 4, 3);
      out.height = 1 + buf.readUIntLE(vp8x + 7, 3);
    } else {
      const vp8 = buf.indexOf(Buffer.from('VP8 '));
      if (vp8 > 0) {
        out.width = buf.readUInt16LE(vp8 + 26) & 0x3fff;
        out.height = buf.readUInt16LE(vp8 + 28) & 0x3fff;
      }
    }
    return out;
  }

  return out;
}

/**
 * Run a command with an argument array (never shell string interpolation), so
 * user-controlled values cannot break out into the shell. Returns
 * { code, stdout, stderr } or { error } on spawn failure.
 */
function runCommand(cmd, args, { cwd, timeout, signal } = {}) {
  return new Promise(resolve => {
    let child;
    try {
      child = spawn(cmd, args, { cwd, windowsHide: true, shell: false, signal });
    } catch (e) {
      return resolve({ error: e.message });
    }
    let stdout = '';
    let stderr = '';
    let killer = null;
    if (timeout) {
      killer = setTimeout(() => {
```

### `server/llm/providers.js` (120 of 1174 lines)

```js
/* eslint-disable no-console */
import fs from 'node:fs';
import path from 'node:path';

export function isImageModel(modelName) {
  if (!modelName || typeof modelName !== 'string') return false;
  return /image|flux|sdxl|diffusion|dreamshaper|leonardo|kolors|playground|stable-diffusion|dall-e|imagen|midjourney|ideogram|aurora|recraft|klein|schnell|agnes-image/i.test(
    modelName,
  );
}

export function isVideoModel(modelName) {
  if (!modelName || typeof modelName !== 'string') return false;
  return /video|veo|ltx|sora|cogvideo|runway|kling|minimax-video/i.test(modelName);
}

export function isMediaModel(modelName) {
  return isImageModel(modelName) || isVideoModel(modelName);
}

export class LlmProvider {
  /**
   * @param {Object} params
   * @param {Object} params.config
   * @param {string} params.systemPrompt
   * @param {Array} params.messages
   * @param {Array} params.tools
   * @param {Object} params.options
   * @param {Function} onEvent - callback for stream events
   */
  async streamChat(/* params, onEvent */) {
    throw new Error('Not implemented');
  }

  async handleImageGeneration(params, onEvent) {
    const { config, messages, options, signal } = params;

    let imageGen = {};
    try {
      const { configManager } = await import('../config.js');
      imageGen = configManager.getSettings().imageGen || {};
    } catch {}

    const model = options?.model || imageGen?.model || config?.defaultModel || 'agnes-image-2.5-flash';

    // Extract latest user message prompt
    const userMsgs = (messages || []).filter(m => m.role === 'user');
    const lastMsg = userMsgs[userMsgs.length - 1];
    let prompt = '';
    if (typeof lastMsg?.content === 'string') {
      prompt = lastMsg.content;
    } else if (Array.isArray(lastMsg?.content)) {
      prompt = lastMsg.content.map(p => (typeof p === 'string' ? p : p.text || '')).join(' ');
    } else if (options?.prompt) {
      prompt = String(options.prompt);
    }
    prompt = prompt.trim() || 'A beautiful digital artwork';

    onEvent({
      type: 'thinking',
      delta: `ðŸŽ¨ [Image Studio] Routing request to image generator for model "${model}"...\nPrompt: "${prompt}"\n`,
    });

    let baseUrl = imageGen?.apiBase || config?.baseUrl || process.env.IMAGE_API_BASE || 'https://api.openai.com/v1';
    let apiKey = imageGen?.apiKey || config?.apiKey || config?.apiToken || process.env.IMAGE_API_KEY || '';
    let success = false;
    let fileRelative = '';

    const isLocal = baseUrl.includes('localhost') || baseUrl.includes('127.0.0.1');
    if (baseUrl && (apiKey || isLocal || imageGen?.provider === 'custom')) {
      let endpoint = baseUrl.replace(/\/+$/, '');
      if (endpoint.endsWith('/chat/completions')) endpoint = endpoint.replace(/\/chat\/completions$/, '');
      if (!endpoint.endsWith('/images/generations')) {
        endpoint = endpoint.endsWith('/v1') ? `${endpoint}/images/generations` : `${endpoint}/v1/images/generations`;
      }

      try {
        const headers = {
          'Content-Type': 'application/json',
          'User-Agent': 'WindowsHarness/1.0',
        };
        if (apiKey) headers['Authorization'] = apiKey.startsWith('Bearer ') ? apiKey : `Bearer ${apiKey}`;
        const rawHeaders = imageGen?.customHeaders || config?.customHeaders;
        if (rawHeaders) {
          try {
            const extra = typeof rawHeaders === 'string' ? JSON.parse(rawHeaders) : rawHeaders;
            if (extra && typeof extra === 'object') Object.assign(headers, extra);
          } catch {}
        }

        const size = imageGen?.aspectRatio === '16:9' ? '1792x1024'
          : imageGen?.aspectRatio === '9:16' ? '1024x1792'
          : imageGen?.aspectRatio === '4:3' ? '1152x864'
          : imageGen?.aspectRatio === '3:4' ? '864x1152'
          : '1024x1024';

        const payload = {
          model,
          prompt,
          n: 1,
          size,
          response_format: 'b64_json',
        };
        if (imageGen?.steps) payload.steps = imageGen.steps;
        if (imageGen?.cfgScale) payload.guidance_scale = imageGen.cfgScale;
        if (imageGen?.negativePrompt) payload.negative_prompt = imageGen.negativePrompt;
        if (imageGen?.seed !== undefined && imageGen?.seed !== -1) payload.seed = imageGen.seed;
        if (imageGen?.sampler && imageGen.sampler !== 'auto') payload.sampler_name = imageGen.sampler;

        let imgRes = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal,
        });

        if (!imgRes.ok && imgRes.status === 400) {
          delete payload.response_format;
          imgRes = await fetch(endpoint, {
            method: 'POST',
```

### `server/mcpManager.js` (120 of 834 lines)

```js
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { McpClient } from './lib/mcpClient.js';
import { McpAuthRequiredError } from './lib/httpMcpClient.js';
import * as oauth from './lib/mcpOAuth.js';
import { McpReconnectPolicy, defaultStatusPath } from './lib/mcpReconnectPolicy.js';
import { sanitizeComponent, toolName, resolveRawToolName } from './lib/mcpNames.js';
import { parse } from './lib/mcpConfigParser.js';
import { secureStore, secureLoad } from './lib/dpapi.js';

export { sanitizeComponent, toolName, resolveRawToolName };

/**
 * Model Context Protocol (MCP) Server Hub Manager.
 *
 * Extends the config-only hub with a real MCP client: enabled stdio
 * servers can be connected, their tools discovered and called. Inspired
 * by Cline and OpenHands MCP server integration, and hardened to match
 * upstream AndroidHarness's `McpManager.kt`:
 *
 *   - 15s handshake timeout + process-liveness (in `McpClient`)
 *   - startup auto-reconnect for previously-connected servers
 *   - per-server mutex so a reconnect and a manual connect never double-spawn
 *   - one automatic retry on cold-start failure
 *   - tool namespace `mcp__<server>__<tool>` (sanitized)
 *   - config integrity HMAC sidecar (anti-tamper)
 *   - OAuth 2.1 flow for remote servers (401 -> discovery -> PKCE -> tokens)
 *
 * @class
 */
const DATA_DIR = path.join(process.cwd(), '.harness-data');
const MCP_FILE = path.join(DATA_DIR, 'mcp_servers.json');
const HMAC_KEY_FILE = path.join(DATA_DIR, 'mcp-hmac.key');
const OAUTH_FILE = path.join(DATA_DIR, 'mcp-oauth.json');
const APPROVALS_FILE = path.join(DATA_DIR, 'mcp-approvals.json');
const WORKSPACE_CONFIG_REL = path.join('.harness', 'mcp.json');

const DEFAULT_MCP_SERVERS = [
  {
    id: 'windows-powershell',
    name: 'Windows PowerShell Native',
    type: 'builtin',
    command: 'powershell.exe',
    args: ['-NoProfile', '-ExecutionPolicy', 'Bypass'],
    env: {},
    enabled: true,
    description: 'Native Windows execution, background jobs, process manager, and build toolchains.',
    status: 'connected',
    toolsCount: 4,
  },
  {
    id: 'edge-browser-automation',
    name: 'Microsoft Edge Browser',
    type: 'builtin',
    command: 'msedge.exe',
    args: ['--remote-debugging-port=9222'],
    env: {},
    enabled: true,
    description: '12 dedicated browser tools: DOM inspection, click, type, screenshot, network, and live view.',
    status: 'connected',
    toolsCount: 12,
  },
  {
    id: 'github-mcp',
    name: 'GitHub Server',
    type: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-github'],
    env: { GITHUB_PERSONAL_ACCESS_TOKEN: '' },
    enabled: false,
    description: 'Model Context Protocol server for GitHub issues, pull requests, branches, and code search.',
    status: 'disabled',
    toolsCount: 0,
  },
  {
    id: 'sqlite-mcp',
    name: 'SQLite Database Hub',
    type: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-sqlite', '--db-path', './workspace.db'],
    env: {},
    enabled: false,
    description: 'Query, analyze, and introspect local SQLite relational databases.',
    status: 'disabled',
    toolsCount: 0,
  },
  {
    id: 'fetch-mcp',
    name: 'Web Fetch & Scraper',
    type: 'stdio',
    command: 'uvx',
    args: ['mcp-server-fetch'],
    env: {},
    enabled: false,
    description: 'HTML extraction, documentation scraping, and HTTP fetching for agent context.',
    status: 'disabled',
    toolsCount: 0,
  },
];

/** Sanitize a component for tool names: mcp__<server>__<tool>. */
// (see ./lib/mcpNames.js â€” re-exported above)

function sha256(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex');
}

export class McpManager {
  constructor({ autoReconnect = true } = {}) {
    this.ensureDataDir();
    // Live client instances: id -> { client: McpClient, tools: [], connected, error }
    this.liveClients = new Map();
    // Per-server connect lock to prevent duplicate spawns.
    this.connectLocks = new Map();
    // OAuth challenges from last 401 (serverId -> resource_metadata url)
    this.authChallenges = new Map();
    // Pending OAuth handshake (serverName, state, verifier, context)
    this.pendingAuth = null;
    this.reconnect = new McpReconnectPolicy({ statusFile: defaultStatusPath(DATA_DIR) });
```

### `chatbridge/src/server.js` (37 of 37 lines)

```js
import express from "express";
import { chatbridgeRouter } from "./harness-router.js";

/**
 * Start the ChatBridge dashboard on localhost.
 * The dashboard is where the "Internal â‡„ Interactive" activation toggle lives.
 *
 * Now uses Express (same as the main harness server) instead of a separate
 * native http implementation. All route logic lives in chatbridgeRouter()
 * and is shared between the standalone dashboard and the /chatbridge mount.
 */
export async function startServer({ port = 4173, dataDir, workspace, passphrase } = {}) {
  if (!passphrase) throw new Error("passphrase required for dashboard");

  const app = express();

  // Mount the shared ChatBridge router (serves dashboard, bridge.js, and /api/*)
  app.use(
    chatbridgeRouter({
      dataDir,
      workspace,
      passphrase,
    }),
  );

  await new Promise((resolve) => app.listen(port, "127.0.0.1", resolve));
  console.log(`\n  ChatBridge dashboard â†’ http://127.0.0.1:${port}`);
  console.log(`  workspace: ${workspace}`);
  console.log("  Press Ctrl+C to stop.\n");

  const shutdown = () => app.close(() => process.exit(0));
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  return app;
}

```

### `chatbridge/src/config.js` (33 of 33 lines)

```js
import os from "node:os";
import path from "node:path";

/**
 * Default per-user data directory. All ChatBridge state lives here so the
 * tool is self-contained and removable.
 */
export function defaultDataDir() {
  return path.join(os.homedir(), ".chatbridge");
}

/**
 * Resolve the workspace root. Priority:
 *   1. explicit --workspace flag
 *   2. CHATBRIDGE_WORKSPACE env
 *   3. current working directory
 */
export function resolveWorkspace(flagValue) {
  return flagValue || process.env.CHATBRIDGE_WORKSPACE || process.cwd();
}

export function conversationDir(dataDir) {
  return path.join(dataDir, "conversations");
}

export function vaultFile(dataDir) {
  return path.join(dataDir, "profiles.vault.json");
}

export function metaFile(dataDir) {
  return path.join(dataDir, "meta.json");
}

```

### `chatbridge/src/api.js` (196 of 196 lines)

```js
import path from "node:path";
import { ProfileVault } from "./profiles.js";
import { defaultDataDir, conversationDir, resolveWorkspace } from "./config.js";
import * as store from "./store.js";
import { buildContinueContext } from "./context-manager.js";
import * as ws from "./workspace-reader.js";
import { MockProvider } from "./providers/mock.js";
import { WebProvider, ClaudeWebProvider, ChatGPTWebProvider, GeminiWebProvider } from "./providers/web.js";
import { parseEdits, applyEdits } from "./edits.js";
import { randomUUID } from "node:crypto";

export const DATA_DIR = defaultDataDir();

export function resolveProvider(profile, { headless } = {}) {
  const p = profile.provider;
  if (p === "mock" || !p) return new MockProvider(profile);
  const userDataDir = profile.userDataDir;
  if (p === "claude") return new ClaudeWebProvider(profile, { headless, userDataDir });
  if (p === "chatgpt") return new ChatGPTWebProvider(profile, { headless, userDataDir });
  if (p === "gemini") return new GeminiWebProvider(profile, { headless, userDataDir });
  if (p === "qwen" || p === "deepseek") return new WebProvider(profile, { headless, userDataDir });
  throw new Error(`Unknown provider: ${p}`);
}

const EDIT_DIRECTIVE = `You may edit files in the user's working workspace when needed.
To write or modify a file, emit EXACTLY:
[[EDIT file:<relative-path-inside-workspace>]]
<entire new file content>
[[END EDIT]]
Rules: only paths inside the workspace; no absolute paths; include the full file content.`;

/**
 * Execute one full turn: build continuity context + workspace grounding,
 * call the provider, append to the canonical transcript, and (optionally)
 * apply file edits the model requested.
 */
export async function askTurn({
  convId,
  query,
  profileId,
  allowEdits = false,
  windowTokens = 200000,
  workspace = resolveWorkspace(),
  dataDir = DATA_DIR,
  noFiles = false,
  attachPaths = [],
  vault,
} = {}) {
  const dir = conversationDir(dataDir);
  const convo = await store.getConversation(dir, convId);
  convo.meta ??= {};
  convo.meta.edits ??= [];

  // --- resolve profile ---
  const explicitProfile = Boolean(profileId);
  let activeId = profileId || convo.activeProfileId;
  let profile;
  if (activeId && activeId !== "mock@builtin") {
    if (!vault) {
      if (explicitProfile) throw new Error("Profile vault is unavailable.");
    } else {
      try {
        profile = await vault.get(activeId);
      } catch {
        if (explicitProfile) throw new Error(`Unknown profile: ${activeId}`);
        profile = null; // only auto-fallback when not explicitly requested
      }
    }
  }
  if (!profile) {
    const av = vault ? await vault.list() : [];
    if (av.length) {
      profile = await vault.get(av[0].id);
      activeId = av[0].id;
    } else {
      profile = { id: "mock@builtin", provider: "mock", label: "builtin" };
      activeId = profile.id;
    }
  }
  convo.activeProfileId = activeId;

  // --- continuity context (the no-loss handoff) ---
  const history = convo.transcript.map((t) => ({ role: t.role, content: t.content }));
  const ctx = await buildContinueContext({
    history,
    windowTokens,
    existingSummary: convo.summary,
  });

  // --- workspace grounding (read) ---
  let fileContext = "";
  if (!noFiles) {
    try {
      const allFiles = await ws.scanWorkspace(workspace);
      const picked = await ws.selectFilesForPrompt(workspace, query, allFiles, { topK: 3 });
      fileContext = ws.formatFileContext(picked);
    } catch {
      /* not fatal */
    }
  }
  if (attachPaths.length) {
    const attached = [];
    for (const p of attachPaths) {
      try {
        const content = await ws.readFile(workspace, p);
        attached.push({ rel: p, content });
      } catch {
        /* skip */
      }
    }
    if (attached.length) fileContext = ws.formatFileContext(attached);
  }

  // --- compose prompt ---
  const instructions = allowEdits ? `\n${EDIT_DIRECTIVE}` : "";
  const prompt = [
    ctx.resumeBlock,
    fileContext ? `\n${fileContext}` : "",
    instructions,
    `\n[New user message]\n${query}`,
  ].join("");

  // --- call provider (dispose guaranteed via finally) ---
  const provider = resolveProvider(profile);
  let reply = "";
  let appliedEdits = [];
  try {
    const resp = await provider.send(prompt);
    reply = resp.content;

    // --- append canonical transcript ---
    await store.appendMessage(dir, convo, {
      role: "user", content: query, provider: profile.provider, profileId: activeId,
    });
    await store.appendMessage(dir, convo, {
      role: "assistant", content: reply, provider: profile.provider, profileId: activeId,
    });

    // --- optional: apply file edits ---
    if (allowEdits) {
      const edits = parseEdits(reply);
      if (edits.length) {
        const safeConv = String(convId).replace(/[^a-zA-Z0-9_-]/g, "_");
        const backupDir = path.join(dataDir, "backups", safeConv, randomUUID());
        appliedEdits = await applyEdits(workspace, edits, { backupDir });
        if (appliedEdits.length) {
          convo.meta.edits.push(...appliedEdits);
        }
      }
    }

    convo.summary = ctx.summaryText;
    convo.meta.lastDraft = {
      at: new Date().toISOString(),
      profileId: activeId,
      usedTokens: ctx.usedTokens,
      files: fileContext ? fileContext.split("### File:").length - 1 : 0,
    };
    await store.updateMeta(dir, convo);
  } finally {
    await Promise.resolve(provider.dispose?.()).catch(() => {});
  }
  return { convo, reply, appliedEdits, ctx };
}

/**
 * Low-level "ask & return" â€” send a bare prompt to a provider and get the
 * plain answer back, without creating a conversation. This is what lets the
 * harness agent interact with the hosted models programmatically.
 */
export async function queryModel({
  provider,
  prompt,
  profileId,
  vault,
  dataDir = DATA_DIR,
  headless,
} = {}) {
  if (!prompt) throw new Error("query requires a prompt");
  let profile;
  if (profileId && vault) profile = await vault.get(profileId);
  if (!profile) {
    const weby = ["claude", "chatgpt", "gemini", "qwen", "deepseek"].includes(provider);
    profile = weby
      ? { id: `${provider}@builtin`, provider, label: "builtin", secret: {} }
      : { id: "mock@builtin", provider: "mock", label: "builtin" };
  }
  const prov = resolveProvider(profile, { headless });
  try {
    const resp = await prov.send(prompt);
    return { content: resp.content, profileId: profile.id };
  } finally {
    await Promise.resolve(prov.dispose?.()).catch(() => {});
  }
}

```

### `chatbridge/src/providers/web.js` (209 of 209 lines)

```js
import { BaseProvider } from "./base.js";
import { normalizeCookies } from "../cookies.js";

/**
 * Web adapter â€” drives the real chat web app (claude.ai / chatgpt.com) using
 * puppeteer-core against an installed browser (Edge/Chrome). Each profile gets
 * its own browser profile directory, so account "A" and account "B" are fully
 * isolated â€” that isolation is what makes clean handoffs possible.
 *
 * IMPORTANT â€” login is intentionally MANUAL: you sign in once per profile in
 * the opened window. We do NOT automate credential entry, solve CAPTCHAs, or
 * rotate accounts to evade limits. This keeps the tool within platform ToS.
 *
 * Selectors are per-provider and may need updating as the sites change.
 */
const PROVIDER_SPECS = {
  claude: {
    url: "https://claude.ai/new",
    composer: 'div[contenteditable="true"], textarea, .ProseMirror',
    send: "text=Send",
    response: '[data-testid="user-message"], .font-claude-message, [class*="message"]',
    note: "Claude",
  },
  chatgpt: {
    url: "https://chatgpt.com/",
    composer: '#prompt-textarea, textarea[data-id="root"], textarea',
    send: "button[data-testid='send-button'], button[aria-label='Send prompt']",
    response: '[data-message-author-role="assistant"], [class*="markdown"], .agent-turn',
    note: "ChatGPT",
  },
  gemini: {
    url: "https://gemini.google.com/app",
    composer: 'rich-textarea div[contenteditable="true"], .ql-editor, textarea',
    send: "button[aria-label*='Send'], button[aria-label*='send']",
    response: ".model-response-text, .query-text, [class*='response']",
    note: "Gemini",
  },
  qwen: {
    url: "https://chat.qwen.ai/",
    composer: "textarea, div[contenteditable='true']",
    send: "button[aria-label*='Send'], button[type='submit']",
    response: '[class*="markdown"], [class*="message"]',
    note: "Qwen Chat",
  },
  deepseek: {
    url: "https://chat.deepseek.com/",
    composer: "textarea, div[contenteditable='true']",
    send: "button[aria-label*='Send'], button[type='submit']",
    response: '[class*="markdown"], [class*="message"]',
    note: "DeepSeek Chat",
  },
};

export class WebProvider extends BaseProvider {
  static key = "web";

  constructor(profile, { channel, executablePath, headless = false } = {}) {
    super(profile);
    this.spec = PROVIDER_SPECS[this.constructor.providerKey] || PROVIDER_SPECS[profile.provider];
    if (!this.spec) throw new Error(`No web spec for provider ${profile.provider}`);
    this.channel = channel || process.env.CHATBRIDGE_BROWSER_CHANNEL || "msedge";
    this.executablePath = executablePath || process.env.CHATBRIDGE_BROWSER_EXECUTABLE || null;
    this.headless = headless;
    this._browser = null;
    this._page = null;
    const jar = profile.secret?.cookieJar;
    this._cookieJar = Array.isArray(jar) ? normalizeCookies(jar) : [];
  }

  async _loadPuppeteer() {
    try {
      const mod = await import("puppeteer-core");
      return mod.default;
    } catch {
      throw new Error(
        "puppeteer-core is not installed. Run: npm install puppeteer-core --no-save",
      );
    }
  }

  async _launch() {
    if (this._browser) return;
    const puppeteer = await this._loadPuppeteer();
    const launcherOpts = {
      headless: this.headless,
      userDataDir: this.profile.userDataDir,
      // Reduce automation signals so Google's sign-in doesn't immediately flag
      // the session as a bot.
      ignoreDefaultArgs: ["--enable-automation"],
      args: [
        "--disable-blink-features=AutomationControlled",
        "--no-first-run",
        "--password-store=basic",
        "--window-size=1280,900",
      ],
    };
    if (this.executablePath) launcherOpts.executablePath = this.executablePath;
    else launcherOpts.channel = this.channel;

    this._browser = await puppeteer.launch(launcherOpts);

    // Track OAuth popups (accounts.google.com) opened during "Continue with
    // Google" and bring them to the front so login can complete.
    this._browser.on("targetcreated", async (target) => {
      if (target.type() === "page" && !this._authTarget) {
        this._authTarget = target;
        try {
          const pg = await target.page();
          await pg?.bringToFront();
        } catch {
          /* best effort */
        }
      }
    });

    this._page = await this._browser.newPage();
    this._page.setDefaultTimeout(60000);
    // Mask navigator.webdriver for the page context.
    await this._page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator, "webdriver", { get: () => undefined });
    });
    // Re-apply an imported session cookie jar so this profile starts logged in.
    if (this._cookieJar.length) {
      try {
        await this._page.setCookie(...this._cookieJar);
      } catch (e) {
        console.warn("  ! cookie apply failed (continuing):", e.message);
      }
    }
    await this._page.goto(this.spec.url, { waitUntil: "domcontentloaded" });
  }

  /**
   * Capture the session cookies currently held by this profile's browser,
   * filtered to the provider domain (+ google.com SSO cookies). Call this after
   * a manual sign-in so the session can be persisted in the encrypted vault.
   */
  async captureSessionCookies() {
    if (!this._page) return [];
    const all = await this._page.cookies().catch(() => []);
    const host = new URL(this.spec.url).hostname.toLowerCase().replace(/^www\./, "");
    return all.filter((c) => {
      const d = String(c.domain || "").toLowerCase().replace(/^\./, "");
      return d === host || d.endsWith("." + host) || d === "google.com" || d.endsWith(".google.com");
    });
  }

  async healthCheck() {
    try {
      await this._launch();
      return { ok: true, note: `${this.spec.note} browser session ready (log in manually if prompted).` };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  async send(prompt) {
    await this._launch();
    const page = this._page;
    const { spec } = this;
    // Focus and type the prompt
    const composer = await page.waitForSelector(spec.composer, { timeout: 45000 });
    await composer.click();
    await page.keyboard.type(prompt, { delay: 2 });
    // Send
    try {
      const sendBtn = await page.$(spec.send);
      if (sendBtn) await sendBtn.click();
      else await page.keyboard.press("Enter");
    } catch {
      await page.keyboard.press("Enter");
    }
    // Wait for the newest assistant turn (naive: wait for a stable period)
    await new Promise((r) => setTimeout(r, 3000));
    const text = await page.evaluate(() => {
      const els = Array.from(document.querySelectorAll("div, span, p"));
      const last = els.filter((e) => {
        const t = (e.innerText || "").trim();
        return t.length > 60 && !e.querySelector("textarea");
      }).pop();
      return last ? last.innerText.trim() : "";
    });
    return { content: text || "(empty response â€” page may need attention)" };
  }

  async dispose() {
    if (this._browser) {
      await this._browser.close();
      this._browser = null;
      this._page = null;
    }
  }
}

export class ClaudeWebProvider extends WebProvider {
  static key = "claude";
  static providerKey = "claude";
}

export class ChatGPTWebProvider extends WebProvider {
  static key = "chatgpt";
  static providerKey = "chatgpt";
}

export class GeminiWebProvider extends WebProvider {
  static key = "gemini";
  static providerKey = "gemini";
}

```

### `public/js/bootstrap.js` (55 of 55 lines)

```js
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

```

### `public/js/core.js` (265 of 265 lines)

```js
// Windows Harness Frontend Application Logic

let ws = null;
let currentSettings = {};
let chatHistory = [];
let isAgentRunning = false;

// Per-OS-user identity (filled by loadIdentity()). All localStorage keys are
// scoped with this so two users on one machine never share a session.
let identityUserId = 'default';
let currentSessionId = sessionStorage.getItem('harness_tab_session_id') || null;

/** Build a user-scoped storage key to prevent cross-user collisions. */
function hsScopeKey(base) {
  return `harness_${identityUserId}_${base}`;
}

function mintSessionId() {
  return `session_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Resolve the current user and (re)scope the active session.
 * - Prefers the per-tab sessionStorage id (unique per window).
 * - Falls back to the user-scoped localStorage "last active" id.
 * - Never reads an unscoped legacy id, so a second user can't inherit the
 *   previous user's conversation.
 */
async function loadIdentity() {
  try {
    const r = await fetch('/api/identity');
    const d = await r.json();
    if (d && d.userId) identityUserId = String(d.userId);
  } catch (e) {
    /* default identity */
  }
  const scopedActive = localStorage.getItem(hsScopeKey('active_session_id'));
  if (scopedActive) {
    currentSessionId = scopedActive;
  } else if (!currentSessionId) {
    currentSessionId = mintSessionId();
  }
  sessionStorage.setItem('harness_tab_session_id', currentSessionId);
  localStorage.setItem(hsScopeKey('active_session_id'), currentSessionId);
}

const runningSessionIds = new Set();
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

// ==========================================================================
// IN-APP NOTIFICATION & DIALOG SYSTEM (Replaces alert, confirm, prompt)
// ==========================================================================
function showToast(message, type = 'info', duration = 4000) {
  const container = document.getElementById('toastContainer');
  if (!container) {
    console.log(`[Toast ${type}]`, message);
    return null;
  }

  const iconMap = {
    success: 'âœ…',
    error: 'âŒ',
    warning: 'âš ï¸',
    info: 'â„¹ï¸',
  };

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.setAttribute('role', 'alert');
  toast.innerHTML = `
    <span class="toast-icon">${iconMap[type] || 'â„¹ï¸'}</span>
    <div class="toast-body">
      <div class="toast-message">${escapeHtml(message)}</div>
    </div>
    <button class="toast-close" aria-label="Close notification">&times;</button>
  `;

  toast.querySelector('.toast-close').addEventListener('click', () => dismissToast(toast));
  container.appendChild(toast);

  if (duration > 0) {
    setTimeout(() => dismissToast(toast), duration);
  }
  return toast;
}

function dismissToast(toast) {
  if (!toast || toast.classList.contains('removing')) return;
  toast.classList.add('removing');
  toast.addEventListener('animationend', () => toast.remove(), { once: true });
  setTimeout(() => {
    if (toast.parentNode) toast.remove();
  }, 300);
}

// Keep Tab/Shift+Tab trapped inside an open dialog (a11y).
function focusTrapKeydown(e, container) {
  if (e.key !== 'Tab') return;
  const focusables = Array.from(
    container.querySelectorAll('button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])'),
  ).filter(el => !el.disabled && el.offsetParent !== null);
  if (!focusables.length) {
    e.preventDefault();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

function showConfirm(
  message,
  { title = 'Confirm Action', okText = 'Confirm', cancelText = 'Cancel', danger = false } = {},
) {
  return new Promise(resolve => {
    const prevFocused = document.activeElement;
    const overlay = document.createElement('div');
    overlay.className = 'confirm-overlay';
    overlay.innerHTML = `
      <div class="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirmTitle">
        <h3 id="confirmTitle">${escapeHtml(title)}</h3>
        <p>${escapeHtml(message)}</p>
        <div class="confirm-actions">
          <button class="btn-confirm-cancel">${escapeHtml(cancelText)}</button>
          <button class="btn-confirm-ok ${danger ? 'danger' : ''}">${escapeHtml(okText)}</button>
        </div>
      </div>
    `;

    const keyHandler = e => {
      if (e.key === 'Escape') {
        cleanup(false);
      } else {
        focusTrapKeydown(e, overlay);
      }
    };

    const cleanup = val => {
      document.removeEventListener('keydown', keyHandler);
      overlay.remove();
      if (prevFocused && prevFocused.focus) prevFocused.focus();
      resolve(val);
    };

    overlay.querySelector('.btn-confirm-cancel').addEventListener('click', () => cleanup(false));
    overlay.querySelector('.btn-confirm-ok').addEventListener('click', () => cleanup(true));
    overlay.addEventListener('click', e => {
      if (e.target === overlay) cleanup(false);
    });
    document.addEventListener('keydown', keyHandler);

    document.body.appendChild(overlay);
    overlay.querySelector('.btn-confirm-ok').focus();
  });
}

function showPrompt(message, { title = 'Input Required', placeholder = '', defaultValue = '' } = {}) {
  return new Promise(resolve => {
    const prevFocused = document.activeElement;
    const overlay = document.createElement('div');
    overlay.className = 'confirm-overlay';
    overlay.innerHTML = `
      <div class="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="promptTitle">
        <h3 id="promptTitle">${escapeHtml(title)}</h3>
        <p>${escapeHtml(message)}</p>
        <input type="text" id="customPromptInput" value="${escapeHtml(defaultValue)}" placeholder="${escapeHtml(placeholder)}"
          style="width:100%;box-sizing:border-box;padding:8px 12px;border-radius:var(--radius-xs);border:1px solid var(--border-strong);background:var(--bg-input);color:var(--text-1);font-size:13px;margin-bottom:16px;outline:none;">
        <div class="confirm-actions">
          <button class="btn-confirm-cancel">Cancel</button>
          <button class="btn-confirm-ok">OK</button>
        </div>
      </div>
    `;

    const input = overlay.querySelector('#customPromptInput');

    const keyHandler = e => {
      if (e.key === 'Escape') {
        cleanup(null);
      } else {
        focusTrapKeydown(e, overlay);
      }
    };

    const cleanup = val => {
      document.removeEventListener('keydown', keyHandler);
      overlay.remove();
      if (prevFocused && prevFocused.focus) prevFocused.focus();
      resolve(val);
    };

    overlay.querySelector('.btn-confirm-cancel').addEventListener('click', () => cleanup(null));
    overlay.querySelector('.btn-confirm-ok').addEventListener('click', () => cleanup(input.value));
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') cleanup(input.value);
    });
    overlay.addEventListener('click', e => {
      if (e.target === overlay) cleanup(null);
    });
    document.addEventListener('keydown', keyHandler);

    document.body.appendChild(overlay);
    input.focus();
    input.select();
  });
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â• THEME SWITCHER (Dark / Light / High Contrast) â•â•â•â•â•â•â•â•â•â•â•â•â•â•
const THEME_ORDER = ['dark-theme', 'light-theme', 'high-contrast-theme'];
const THEME_LABEL = {
  'dark-theme': 'Dark',
  'light-theme': 'Light',
  'high-contrast-theme': 'High Contrast',
};
const THEME_ICON_MOON = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
const THEME_ICON_SUN =
  '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>';

function applyTheme(theme) {
  if (!THEME_ORDER.includes(theme)) theme = 'dark-theme';
  document.body.classList.remove(...THEME_ORDER);
  document.body.classList.add(theme);
  try {
    localStorage.setItem('harness_theme', theme);
  } catch {}
  const btn = document.getElementById('themeToggleBtn');
  if (btn) btn.title = `Switch theme (currently ${THEME_LABEL[theme]})`;
  const icon = document.getElementById('themeIcon');
  if (icon) icon.innerHTML = theme === 'dark-theme' ? THEME_ICON_MOON : THEME_ICON_SUN;
}

function setupThemeToggle() {
  let saved = null;
  try {
    saved = localStorage.getItem('harness_theme');
  } catch {}
  applyTheme(saved || 'dark-theme');
  const btn = document.getElementById('themeToggleBtn');
  if (!btn) return;
  btn.addEventListener('click', () => {
    const cur = THEME_ORDER.find(c => document.body.classList.contains(c)) || 'dark-theme';
    const next = THEME_ORDER[(THEME_ORDER.indexOf(cur) + 1) % THEME_ORDER.length];
    applyTheme(next);
    showToast(`Theme set to ${THEME_LABEL[next]}`, 'info', 2000);
  });
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â• IMAGE GENERATION (Generative) â•â•â•â•â•â•â•â•â•â•â•â•â•â•

```

### `public/js/connection.js` (147 of 147 lines)

```js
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
  // Keep the status-bar engine indicator in sync.
  const barText = document.getElementById('statusbarEngineText');
  const barDot = document.getElementById('statusbarEngineDot');
  if (barText && barDot) {
    barText.textContent = online ? 'Engine Online' : 'Engine Connectingâ€¦';
    barDot.classList.toggle('online', !!online);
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
        if (typeof refreshTabs === 'function') refreshTabs();
        if (typeof refreshBrowserState === 'function') refreshBrowserState();
        if (typeof startBrowserScreencast === 'function') startBrowserScreencast();
        const previewImg = document.getElementById('browserLiveScreenshot');
        if (previewImg) previewImg.src = `/api/browser/preview?t=${Date.now()}`;
      } else if (!isSplitModeActive) {
        if (typeof stopBrowserScreencast === 'function') stopBrowserScreencast();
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

```

### `public/js/settings.js` (100 of 1911 lines)

```js
let modalDraftSettings = null;
let currentModalProviderId = null;

// The server redacts stored secrets to this placeholder; it is never a real key.
const REDACTED_SECRET = 'â€¢â€¢â€¢setâ€¢â€¢â€¢';
// Track which secret fields the user actually edited, so saving preserves the
// stored value when the user leaves a field untouched (instead of clobbering it
// with the redaction filler or an empty string).
const editedApiKeys = new Set(); // providerIds whose API key/token field was edited
const editedSearchKeys = new Set(); // 'brave' | 'tavily' whose key list was edited
let editedImageApiKey = false;
let editedVideoApiKey = false;
let editedAudioApiKey = false;
let editedSttApiKey = false;

function isCustomProvider(provId) {
  if (!provId) return false;
  if (provId === 'custom' || provId.startsWith('custom_') || provId.startsWith('custom-')) return true;
  const prov = (modalDraftSettings?.providers || currentSettings.providers)?.[provId];
  if (prov) {
    if (prov.isCustom) return true;
    const builtinIds = [
      'harness',
      'kilo',
      'openrouter',
      'pollinations',
      'ollama',
      'lmstudio',
      'groq',
      'deepseek',
      'openai',
      'anthropic',
      'gemini',
      'cloudflare',
    ];
    if (prov.type === 'OPENAI_COMPAT' && !builtinIds.includes(provId)) return true;
  }
  return false;
}

function getCatalogButtonText(provId) {
  if (provId === 'harness' || provId === 'kilo') {
    return 'âš¡ Fetch Live Catalog';
  }
  return 'âš¡ Refresh Models';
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
    const displayName = p.name ? `âš™ï¸ ${p.name}` : `âš™ï¸ Custom Provider (${id})`;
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

  // Custom model parameters
  const contextWindow = parseInt(document.getElementById('settingContextWindowInput')?.value, 10) || 128000;
  const maxTokens = parseInt(document.getElementById('settingMaxTokensInput')?.value, 10) || 4096;
  const temperature = parseFloat(document.getElementById('settingTemperatureInput')?.value) || 0.2;
  const topP = parseFloat(document.getElementById('settingTopPInput')?.value) || 0.95;
  const supportsTools = document.getElementById('settingSupportsToolsCheck')?.checked !== false;
  const stream = document.getElementById('settingStreamCheck')?.checked !== false;
```

### `public/js/history.js` (100 of 1406 lines)

```js
// Full Dedicated Chat History Tab Implementation
let currentHistoryWorkspaceFilter = 'all';

// â”€â”€ Sign-in-required helpers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Protected endpoints return `401 { error: 'login_required' }` when the
// browser has no session cookie. Detect it and render a friendly prompt
// instead of a raw error / empty panel.
async function isLoginRequiredResponse(res) {
  if (!res || res.status !== 401) return false;
  try {
    const body = await res.clone().json();
    return body && body.error === 'login_required';
  } catch (e) {
    return false;
  }
}

function renderSignInRequired(container, { inline = false } = {}) {
  if (!container) return;
  if (inline) {
    container.classList.add('auth-required-inline');
  }
  container.innerHTML = `
    <div class="auth-required-card">
      <div class="auth-required-icon">ðŸ”’</div>
      <p class="auth-required-title">Sign in required</p>
      <p class="auth-required-sub">Your conversations are stored per account. Sign in (or create the first account) to view and resume them.</p>
      <button type="button" class="btn-primary" id="authRequiredSignInBtn">Sign In / Create Account</button>
    </div>
  `;
  const btn = document.getElementById('authRequiredSignInBtn');
  if (btn)
    btn.addEventListener('click', () => {
      if (typeof openAuthModal === 'function') openAuthModal();
    });
}

async function updateHistoryCountBadge() {
  try {
    const res = await fetch('/api/sessions');
    if (await isLoginRequiredResponse(res)) {
      allCachedSessions = [];
      const badge = document.getElementById('historySessionsCountBadge');
      if (badge) badge.textContent = '0';
      return;
    }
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
  if (container)
    container.innerHTML = '<p class="empty-hint loading-hint-centered">Loading conversation history...</p>';
  try {
    const res = await fetch('/api/sessions');
    if (await isLoginRequiredResponse(res)) {
      renderSignInRequired(container, { inline: true });
      updateHistoryCountBadge();
      return;
    }
    allCachedSessions = (await res.json()) || [];
    updateHistoryCountBadge();
    const searchInput = document.getElementById('historyTabSearchInput');
    const query = searchInput ? searchInput.value.trim().toLowerCase() : '';
    renderHistoryTabSessions(query, currentHistoryWorkspaceFilter);
  } catch (err) {
    if (container)
      container.innerHTML = `<p class="empty-hint loading-hint-centered error-hint">Error loading history: ${escapeHtml(err.message)}</p>`;
  }
}

function historyBucketLabel(date) {
  const now = new Date();
  const d = new Date(date);
  const startOfDay = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const dayMs = 86400000;
  const diffDays = Math.round((startOfDay(now) - startOfDay(d)) / dayMs);
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays <= 7) return 'This Week';
  return 'Earlier';
}

const HISTORY_PAGE_SIZE = 40;
let historyRenderLimit = HISTORY_PAGE_SIZE;
let historySelectedIds = new Set();
let historyLastShown = [];

function renderHistoryTabSessions(query = '', wsFilter = 'all') {
  const container = document.getElementById('historyTabListContainer');
```

### `public/css/chat.css` (120 of 1812 lines)

```js
/* â”€â”€ 8. Chat Panel â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

/*
 * FIX: The `.chat-container` is a flex-column. The `.chat-messages`
 * element (which also carries `.chat-virtual-scroll`) must take
 * `flex: 1` and `min-height: 0` so it fills available space and
 * scrolls. The `.composer-container` sits at the bottom as a
 * flex-shrink: 0 sibling. The old code had conflicting `flex: 1`
 * and `contain: content` from `.chat-virtual-scroll` that collapsed
 * the scroll container to 0 height.
 */
.chat-container {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  position: relative;
  width: 100%;
  overflow: hidden; /* prevent anything leaking */
}

.chat-messages {
  flex: 1 1 0%; /* grow to fill, allow shrink, 0 basis */
  min-height: 0; /* CRITICAL: let flex item shrink below content */
  overflow-y: auto;
  overflow-x: hidden;
  padding: var(--content-padding-y) var(--content-padding-x) 16px;
  display: flex;
  flex-direction: column;
  gap: 18px;
  width: 100%;
  position: relative;
  scroll-behavior: smooth;
}

.chat-messages > .message-row,
.chat-messages > .welcome-card {
  width: 100%;
  max-width: 100%;
}

/* â”€â”€ Virtual Scroll Container â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
/*
 * FIX: `.chat-virtual-scroll` is on the SAME element as
 * `.chat-messages`. The old rule set `contain: content` which
 * collapsed intrinsic sizing. We override it properly here.
 * `contain: layout style` keeps perf gains without breaking size.
 */
.chat-virtual-scroll {
  flex: 1 1 0%;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  width: 100%;
  position: relative;
  contain: layout style; /* FIX: was `contain: content` which broke sizing */
}

.chat-virtual-content {
  display: flex;
  flex-direction: column;
  gap: 18px;
  width: 100%;
  padding-bottom: 48px; /* room for auto-scroll hint */
  min-height: min-content; /* ensure content drives height */
}

/* â”€â”€ Auto-Scroll Hint â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
.auto-scroll-hint {
  position: absolute;
  bottom: 80px; /* raised above composer */
  right: 16px;
  z-index: 10;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: var(--bg-elevated);
  border: 1px solid var(--border-strong);
  color: var(--text-1);
  display: grid;
  place-items: center;
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
  transition:
    opacity 0.2s,
    transform 0.2s,
    background-color 0.2s,
    box-shadow 0.2s;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
}
.auto-scroll-hint.visible {
  opacity: 1;
  pointer-events: auto;
}
.auto-scroll-hint:hover {
  background: var(--accent);
  color: #fff;
  transform: translateY(-3px);
  box-shadow: 0 6px 20px rgba(99, 102, 241, 0.4);
}
.auto-scroll-hint:active {
  transform: translateY(0);
}

/* â”€â”€ Welcome Hero Card â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
.welcome-card {
  background:
    radial-gradient(ellipse 100% 80% at 50% -20%, rgba(99, 102, 241, 0.18), transparent 65%),
    radial-gradient(ellipse 60% 60% at 100% 100%, rgba(139, 92, 246, 0.08), transparent 60%), var(--bg-elevated);
  border: 1px solid rgba(99, 102, 241, 0.2);
  border-radius: 20px;
  padding: 32px 34px;
  box-shadow:
    0 8px 32px rgba(0, 0, 0, 0.35),
    0 0 0 1px rgba(255, 255, 255, 0.03) inset,
```


