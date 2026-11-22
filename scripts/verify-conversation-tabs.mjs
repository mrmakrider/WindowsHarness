import { chromium } from 'playwright-core';
import path from 'path';

const ARTIFACT_DIR = 'C:\\Users\\m.duaibes\\.gemini\\antigravity\\brain\\07900e78-c2bb-441e-852c-797b07c8b7ac';

async function verifyTabs() {
  console.log('=== Starting Comprehensive Conversation Tabs Best-Practice Verification ===');

  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    headless: true,
  });

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addCookies([
    {
      name: 'wh_auth',
      value: '18e635fa736370d57d872635dfc1a7a9acc3d006401b529c895305d06f4b8bec',
      domain: '127.0.0.1',
      path: '/',
    },
  ]);

  const page = await context.newPage();

  page.on('console', msg => {
    if (msg.type() === 'error') console.log(`[PAGE ERROR]: ${msg.text()}`);
  });

  console.log('1. Navigating to http://127.0.0.1:38888...');
  await page.goto('http://127.0.0.1:38888', { waitUntil: 'networkidle' });

  // Wait for tab bar and tabs to initialize
  await page.waitForSelector('#conversationTabs', { timeout: 5000 });
  await page.waitForSelector('.conv-tab', { timeout: 5000 });

  // 1. Verify ARIA tablist and initial tab
  const role = await page.$eval('#conversationTabs', el => el.getAttribute('role'));
  const ariaLabel = await page.$eval('#conversationTabs', el => el.getAttribute('aria-label'));
  console.log(`[CHECK] Tablist role: "${role}", aria-label: "${ariaLabel}"`);
  if (role !== 'tablist') throw new Error('Tab bar missing role="tablist"');

  let tabs = await page.$$('.conv-tab:not(.conv-tab-add)');
  console.log(`[CHECK] Initial open tabs count: ${tabs.length}`);

  // 2. Click + button to create a second conversation tab
  console.log('2. Clicking + button to create second conversation tab...');
  await page.click('#newConversationTabBtn');
  await page.waitForTimeout(300);

  tabs = await page.$$('.conv-tab:not(.conv-tab-add)');
  console.log(`[CHECK] Open tabs after + button: ${tabs.length}`);
  if (tabs.length < 2) throw new Error('Expected at least 2 open tabs after clicking +');

  // Verify second tab is active
  const activeTabTitle = await page.$eval('.conv-tab.active .conv-tab-label', el => el.textContent.trim());
  console.log(`[CHECK] Active tab title: "${activeTabTitle}"`);

  // 3. Click New Chat button in workspace header to create a third tab
  console.log('3. Clicking #newChatBtn in workspace header to create third tab...');
  await page.click('#newChatBtn');
  await page.waitForTimeout(300);

  tabs = await page.$$('.conv-tab:not(.conv-tab-add)');
  console.log(`[CHECK] Open tabs count after #newChatBtn: ${tabs.length}`);
  if (tabs.length < 3) throw new Error('Expected 3 open tabs');

  // 4. Test title derivation from user prompt
  console.log('4. Testing dynamic title derivation from user prompt...');
  const promptText = 'Build a responsive dashboard in Tailwind CSS';
  await page.evaluate(text => {
    const sid = currentSessionId;
    if (window.convTabs) {
      window.convTabs.updateTabTitleFromPrompt(sid, text);
    }
  }, promptText);
  await page.waitForTimeout(200);

  const derivedTitle = await page.$eval('.conv-tab.active .conv-tab-label', el => el.textContent.trim());
  console.log(`[CHECK] Derived tab title: "${derivedTitle}"`);
  if (!derivedTitle.includes('Build a responsive')) {
    throw new Error(`Expected tab title to reflect prompt snippet, got: "${derivedTitle}"`);
  }

  // 5. Test inline double-click renaming
  console.log('5. Testing double-click inline tab renaming on Tab 2...');
  const secondTab = tabs[1];
  const secondTabLabel = await secondTab.$('.conv-tab-label');
  await secondTabLabel.dblclick();
  await page.waitForSelector('.conv-tab-rename-input', { timeout: 3000 });

  // Take screenshot of inline rename in action
  const renameScreenshot = path.join(ARTIFACT_DIR, '09-tab-inline-renaming.png');
  await page.screenshot({ path: renameScreenshot });
  console.log(`[SCREENSHOT] Saved inline rename screenshot: ${renameScreenshot}`);

  await page.fill('.conv-tab-rename-input', 'Data Pipeline Engine');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);

  const tabLabels = await page.$$eval('.conv-tab-label', els => els.map(e => e.textContent.trim()));
  console.log(`[CHECK] Tab titles after rename: ${JSON.stringify(tabLabels)}`);
  if (!tabLabels.includes('Data Pipeline Engine')) {
    throw new Error('Rename to "Data Pipeline Engine" failed');
  }

  // 6. Test tab switching by clicking
  console.log('6. Testing tab switching by clicking...');
  let currentTabs = await page.$$('.conv-tab:not(.conv-tab-add)');
  const firstTab = currentTabs[0];
  await firstTab.click();
  await page.waitForTimeout(300);

  currentTabs = await page.$$('.conv-tab:not(.conv-tab-add)');
  const isFirstActive = await currentTabs[0].evaluate(el => el.classList.contains('active'));
  console.log(`[CHECK] First tab active: ${isFirstActive}`);
  if (!isFirstActive) throw new Error('Switching to first tab failed');

  // Take screenshot of multi-tab overview
  const overviewScreenshot = path.join(ARTIFACT_DIR, '08-conversation-tabs-overview.png');
  await page.screenshot({ path: overviewScreenshot });
  console.log(`[SCREENSHOT] Saved tabs overview screenshot: ${overviewScreenshot}`);

  // 7. Test cycling tabs via keyboard shortcuts (Ctrl+PageDown)
  console.log('7. Testing tab cycle keyboard shortcut (Ctrl+PageDown)...');
  await page.keyboard.press('Control+PageDown');
  await page.waitForTimeout(300);
  const cycleActiveTitle = await page.$eval('.conv-tab.active .conv-tab-label', el => el.textContent.trim());
  console.log(`[CHECK] Active tab after Ctrl+PageDown cycle: "${cycleActiveTitle}"`);

  // 8. Test closing a tab using close button
  console.log('8. Testing closing a tab with .conv-tab-close...');
  const initialCount = (await page.$$('.conv-tab:not(.conv-tab-add)')).length;
  const closeBtn = await page.$('.conv-tab.active .conv-tab-close');
  if (closeBtn) {
    await closeBtn.click();
    await page.waitForTimeout(400);
  }
  const countAfterClose = (await page.$$('.conv-tab:not(.conv-tab-add)')).length;
  console.log(`[CHECK] Tab count after close: ${countAfterClose} (was ${initialCount})`);
  if (countAfterClose !== initialCount - 1) {
    throw new Error('Close button did not decrement tab count');
  }

  // 9. Test active run protection on tab close
  console.log('9. Testing active run protection modal on tab close...');
  await page.evaluate(() => {
    runningSessionIds.add(currentSessionId);
    if (window.convTabs) window.convTabs.renderTabBar();
  });
  await page.waitForTimeout(200);

  const isRunningPulsing = await page.$eval('.conv-tab.active', el => el.classList.contains('is-running'));
  console.log(`[CHECK] Active tab has is-running class & pulse dot: ${isRunningPulsing}`);
  if (!isRunningPulsing) throw new Error('Expected is-running class on active tab');

  // Attempt to close running tab
  const runningCloseBtn = await page.$('.conv-tab.active .conv-tab-close');
  await runningCloseBtn.click();
  await page.waitForSelector('.confirm-overlay', { timeout: 3000 });
  console.log('[CHECK] Confirmation modal appeared for running tab protection!');

  // Take screenshot of protection dialog
  const protectionScreenshot = path.join(ARTIFACT_DIR, '10-running-tab-confirmation.png');
  await page.screenshot({ path: protectionScreenshot });
  console.log(`[SCREENSHOT] Saved running tab confirmation screenshot: ${protectionScreenshot}`);

  // Cancel dialog to preserve tab
  await page.click('.btn-confirm-cancel');
  await page.waitForTimeout(300);

  // Clear running session flag
  await page.evaluate(() => {
    runningSessionIds.clear();
    if (window.convTabs) window.convTabs.renderTabBar();
  });

  // 10. Test session persistence across page reload
  console.log('10. Testing tab persistence across page reload...');
  const preReloadTabs = await page.$$eval('.conv-tab-label', els => els.map(e => e.textContent.trim()));
  console.log(`[CHECK] Tabs before reload: ${JSON.stringify(preReloadTabs)}`);

  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.conv-tab', { timeout: 5000 });

  const postReloadTabs = await page.$$eval('.conv-tab-label', els => els.map(e => e.textContent.trim()));
  console.log(`[CHECK] Tabs after reload: ${JSON.stringify(postReloadTabs)}`);

  if (postReloadTabs.length !== preReloadTabs.length) {
    throw new Error(`Persistence mismatch: expected ${preReloadTabs.length} tabs, got ${postReloadTabs.length}`);
  }

  console.log('\n=== ALL CONVERSATION TAB BEST-PRACTICE VERIFICATIONS PASSED! ===');
  await browser.close();
}

verifyTabs().catch(err => {
  console.error('[FATAL TEST FAILURE]:', err);
  process.exit(1);
});
