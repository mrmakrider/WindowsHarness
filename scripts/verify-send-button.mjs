import { chromium } from 'playwright-core';

async function test() {
  console.log('--- Launching Edge Browser ---');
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
    console.error('[PAGE ERROR]:', err.message);
    pageErrors.push(err.message);
  });

  page.on('response', res => {
    if (res.status() >= 400) {
      console.log(`[HTTP ERROR ${res.status()}]:`, res.url());
    }
  });

  page.on('console', msg => {
    const text = msg.text();
    if (msg.type() === 'error' && !text.includes('Content Security Policy')) {
      console.error('[BROWSER ERROR]:', text);
    } else if (text.includes('Windows Harness Engine') || text.includes('Connected') || text.includes('agent_')) {
      console.log('[BROWSER LOG]:', text);
    }
  });

  console.log('Navigating to http://127.0.0.1:38888 ...');
  const response = await page.goto('http://127.0.0.1:38888', { waitUntil: 'networkidle' });
  console.log('HTTP Status:', response.status());

  // Wait for WebSocket connection
  await page.waitForFunction(() => typeof ws !== 'undefined' && ws && ws.readyState === WebSocket.OPEN, {
    timeout: 5000,
  });
  console.log('WebSocket connection confirmed: OPEN');

  // Fill in composer input
  const testPrompt = 'Respond with exactly: SEND_BUTTON_VERIFIED';
  console.log(`Typing prompt: "${testPrompt}"`);
  await page.fill('#composerInput', testPrompt);

  console.log('Clicking #sendBtn ...');
  await page.click('#sendBtn');

  // Verify user message appeared immediately
  await page.waitForSelector('.message-row.message-user', { timeout: 3000 });
  console.log('User message bubble confirmed in chatMessages!');

  // Wait for assistant response to start streaming
  console.log('Waiting for assistant response...');
  await page.waitForSelector('.message-row.message-assistant', { timeout: 15000 });
  console.log('Assistant message bubble appeared!');

  // Wait until run finishes (stopAgentBtn hidden)
  await page.waitForFunction(
    () => {
      const stopBtn = document.getElementById('stopAgentBtn');
      return stopBtn && stopBtn.classList.contains('hidden');
    },
    { timeout: 25000 },
  );
  console.log('Agent run finished cleanly!');

  // Inspect the assistant text
  const assistantText = await page.evaluate(() => {
    const bubbles = document.querySelectorAll('.message-row.message-assistant .bubble-body');
    const last = bubbles[bubbles.length - 1];
    return last ? last.textContent.trim() : '';
  });
  console.log('Assistant Response text:\n', assistantText);

  // Take screenshot for artifact preview
  const screenshotPath = 'd:\\D\\Windows Harness\\scripts\\send-test-result.png';
  await page.screenshot({ path: screenshotPath });
  console.log('Screenshot saved to:', screenshotPath);

  await browser.close();

  if (pageErrors.length > 0) {
    console.error('Test completed with page errors:', pageErrors);
    process.exit(1);
  } else {
    console.log('--- ALL CHECKS PASSED: Send button successfully activated model response! ---');
    process.exit(0);
  }
}

test().catch(err => {
  console.error('Test failed with error:', err);
  process.exit(1);
});
