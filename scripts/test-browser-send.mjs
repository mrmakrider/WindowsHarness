import { chromium } from 'playwright-core';

async function run() {
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    headless: true,
  });
  const page = await browser.newPage();

  page.on('console', msg => {
    console.log(`[PAGE ${msg.type().toUpperCase()}]:`, msg.text());
  });
  page.on('pageerror', err => {
    console.log('[PAGE ERROR]:', err);
  });

  console.log('Navigating to http://127.0.0.1:38888 ...');
  await page.goto('http://127.0.0.1:38888', { waitUntil: 'networkidle' });

  // Evaluate state
  const state = await page.evaluate(() => {
    return {
      hasWs: typeof ws !== 'undefined' && ws !== null,
      wsReadyState: typeof ws !== 'undefined' && ws ? ws.readyState : null,
      isAgentRunning: typeof isAgentRunning !== 'undefined' ? isAgentRunning : null,
      currentSessionId: typeof currentSessionId !== 'undefined' ? currentSessionId : null,
      hasComposerInput: !!document.getElementById('composerInput'),
      hasSendBtn: !!document.getElementById('sendBtn'),
    };
  });
  console.log('Page initial state:', state);

  // Type something in composerInput and click sendBtn
  console.log('Typing into composerInput...');
  await page.fill('#composerInput', 'test message from playwright');

  console.log('Clicking sendBtn...');
  await page.click('#sendBtn');

  await page.waitForTimeout(4000);

  const afterState = await page.evaluate(() => {
    const chat = document.getElementById('chatMessages');
    const bubbles = document.querySelectorAll('.message-bubble');
    return {
      isAgentRunning: typeof isAgentRunning !== 'undefined' ? isAgentRunning : null,
      bubbleCount: bubbles.length,
      bubblesText: Array.from(bubbles).map(b => b.textContent?.slice(0, 100)),
      chatHtmlSnippet: chat ? chat.innerHTML.slice(0, 500) : null,
      wsReadyState: typeof ws !== 'undefined' && ws ? ws.readyState : null,
    };
  });
  console.log('Page state after click:', afterState);

  await browser.close();
}

run().catch(console.error);
