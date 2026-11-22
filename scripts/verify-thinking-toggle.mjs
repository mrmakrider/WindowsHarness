import { chromium } from 'playwright-core';

async function test() {
  console.log('--- Launching Edge Browser for Thinking Toggle Verification ---');
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    headless: true,
  });

  const context = await browser.newContext();
  await context.addCookies([
    {
      name: 'wh_auth',
      value: '18e635fa736370d57d872635dfc1a7a9acc3d006401b529c895305d06f4b8bec',
      domain: '127.0.0.1',
      path: '/',
    },
  ]);

  const page = await context.newPage();

  const pageErrors = [];
  page.on('pageerror', err => {
    console.error('[PAGE ERROR STACK]:', err.stack || err.message);
    pageErrors.push(err.message);
  });

  console.log('Navigating to http://127.0.0.1:38888 ...');
  await page.goto('http://127.0.0.1:38888', { waitUntil: 'networkidle' });

  // Wait for WebSocket connection
  await page.waitForFunction(() => typeof ws !== 'undefined' && ws && ws.readyState === WebSocket.OPEN, {
    timeout: 5000,
  });

  console.log('Sending prompt to test thought process expansion...');
  await page.fill('#composerInput', 'Reason step by step: what is 7 + 5? Answer concisely.');
  await page.click('#sendBtn');

  // Wait for run to finish
  console.log('Waiting for agent run to finish...');
  await page.waitForFunction(
    () => {
      const stopBtn = document.getElementById('stopAgentBtn');
      return stopBtn && stopBtn.classList.contains('hidden');
    },
    { timeout: 25000 },
  );
  console.log('Run finished!');

  // Find the last assistant message row
  const lastRow = page.locator('.message-row.message-assistant').last();
  const thinkingBox = lastRow.locator('.thinking-box');

  const hasThinkingBox = (await thinkingBox.count()) > 0;
  console.log('Has thinking box in last message:', hasThinkingBox);

  if (!hasThinkingBox) {
    throw new Error('No thinking box found in the last assistant response');
  }

  // 1. Initial State Check (should be collapsed)
  const isCollapsedInitial = await thinkingBox.evaluate(el => el.classList.contains('collapsed'));
  const isContentVisibleInitial = await thinkingBox.locator('.thinking-content').isVisible();
  const toggleBtnTextInitial = (await thinkingBox.locator('.toggle-text').textContent()).trim();

  console.log('--- Initial Collapsed State ---');
  console.log('isCollapsed:', isCollapsedInitial);
  console.log('isContentVisible:', isContentVisibleInitial);
  console.log('toggleButtonText:', toggleBtnTextInitial);

  if (!isCollapsedInitial || isContentVisibleInitial || toggleBtnTextInitial !== 'Show') {
    throw new Error('Initial state expected to be collapsed with toggle text "Show"');
  }

  // 2. Click "Show" Button to Expand
  console.log('Clicking the "Show" button...');
  await thinkingBox.locator('.toggle-text').click();
  await page.waitForTimeout(400);

  const isCollapsedAfterShow = await thinkingBox.evaluate(el => el.classList.contains('collapsed'));
  const isContentVisibleAfterShow = await thinkingBox.locator('.thinking-content').isVisible();
  const toggleBtnTextAfterShow = (await thinkingBox.locator('.toggle-text').textContent()).trim();
  const thinkingContentSnippet = (await thinkingBox.locator('.thinking-content').textContent()).trim().slice(0, 150);

  console.log('--- State After Clicking "Show" ---');
  console.log('isCollapsed:', isCollapsedAfterShow);
  console.log('isContentVisible:', isContentVisibleAfterShow);
  console.log('toggleButtonText:', toggleBtnTextAfterShow);
  console.log('Thinking Content Snippet:', thinkingContentSnippet);

  if (isCollapsedAfterShow || !isContentVisibleAfterShow || toggleBtnTextAfterShow !== 'Hide') {
    throw new Error('Thinking box failed to expand or content is not visible after clicking Show!');
  }

  // Save screenshot of expanded state
  const expandedScreenshot = 'd:\\D\\Windows Harness\\scripts\\thinking-expanded.png';
  await page.screenshot({ path: expandedScreenshot });
  console.log('Screenshot of expanded thought process saved to:', expandedScreenshot);

  // 3. Click "Hide" Button to Collapse
  console.log('Clicking the "Hide" button to re-collapse...');
  await thinkingBox.locator('.toggle-text').click();
  await page.waitForTimeout(400);

  const isCollapsedAfterHide = await thinkingBox.evaluate(el => el.classList.contains('collapsed'));
  const isContentVisibleAfterHide = await thinkingBox.locator('.thinking-content').isVisible();
  const toggleBtnTextAfterHide = (await thinkingBox.locator('.toggle-text').textContent()).trim();

  console.log('--- State After Clicking "Hide" ---');
  console.log('isCollapsed:', isCollapsedAfterHide);
  console.log('isContentVisible:', isContentVisibleAfterHide);
  console.log('toggleButtonText:', toggleBtnTextAfterHide);

  if (!isCollapsedAfterHide || isContentVisibleAfterHide || toggleBtnTextAfterHide !== 'Show') {
    throw new Error('Thinking box failed to collapse after clicking Hide!');
  }

  await browser.close();

  if (pageErrors.length > 0) {
    console.error('Test completed with page errors:', pageErrors);
    process.exit(1);
  }

  console.log('🎉 ALL CHECKS PASSED: Thought process successfully displays and toggles!');
  process.exit(0);
}

test().catch(err => {
  console.error('Test failed with error:', err);
  process.exit(1);
});
