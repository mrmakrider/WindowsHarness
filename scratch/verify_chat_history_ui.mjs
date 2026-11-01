import puppeteer from 'puppeteer-core';
import fs from 'fs';
import path from 'path';

const EDGE_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

async function main() {
  console.log('Launching headless Edge via puppeteer-core...');
  const browser = await puppeteer.launch({
    executablePath: EDGE_PATH,
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });

  console.log('Navigating to http://127.0.0.1:38888/?t=' + Date.now());
  await page.goto('http://127.0.0.1:38888/?t=' + Date.now(), { waitUntil: 'networkidle2' });

  // 1. Check sidebar Chat History tab and badge count
  const historyTab = await page.$('.nav-tab[data-tab="history"]');
  console.log('Found history nav tab:', !!historyTab);

  const badgeText = await page.$eval('#historySessionsCountBadge', el => el.textContent.trim());
  console.log('Chat History Badge Count:', badgeText);

  // 2. Click Chat History tab
  console.log('Clicking Chat History tab...');
  await page.click('.nav-tab[data-tab="history"]');
  await new Promise(r => setTimeout(r, 1200));

  // 3. Check rendered cards count in historyTabListContainer
  const cardsCount = await page.$$eval('#historyTabListContainer .history-card', els => els.length);
  console.log('Rendered history cards count:', cardsCount);

  // Take screenshot of Chat History tab
  const scratchDir = 'D:\\D\\Windows Harness\\scratch';
  const historyScreenshotPath = path.join(scratchDir, 'chat_history_panel_test.png');
  await page.screenshot({ path: historyScreenshotPath });
  console.log('Saved history panel screenshot to:', historyScreenshotPath);

  // 4. Test Search filter
  console.log('Testing search filter for "corn"...');
  await page.type('#historyTabSearchInput', 'corn');
  await new Promise(r => setTimeout(r, 600));
  const filteredCardsCount = await page.$$eval('#historyTabListContainer .history-card', els => els.length);
  console.log('Filtered history cards count (search "corn"):', filteredCardsCount);

  // 5. Clear search
  await page.click('#clearHistoryTabSearchBtn');
  await new Promise(r => setTimeout(r, 600));

  // 6. Test Resume session
  console.log('Testing Resume button on first conversation...');
  const resumeBtn = await page.$('#historyTabListContainer .history-card .btn-history-action.resume');
  if (resumeBtn) {
    await resumeBtn.click();
    await new Promise(r => setTimeout(r, 1000));

    // Verify it switched back to chat tab
    const isChatActive = await page.$eval('.nav-tab[data-tab="chat"]', el => el.classList.contains('active'));
    console.log('Switched to Agent Chat tab:', isChatActive);

    const messageCount = await page.$$eval('#chatMessages .message-row', els => els.length);
    console.log('Resumed conversation message rows in chat:', messageCount);

    const resumedChatScreenshot = path.join(scratchDir, 'chat_history_resumed_test.png');
    await page.screenshot({ path: resumedChatScreenshot });
    console.log('Saved resumed chat screenshot to:', resumedChatScreenshot);
  }

  await browser.close();
  console.log('Verification finished successfully!');
}

main().catch(err => {
  console.error('Test error:', err);
  process.exit(1);
});
