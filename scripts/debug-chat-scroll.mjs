import { chromium } from 'playwright-core';

async function check() {
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    headless: true
  });
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.goto('http://127.0.0.1:38888/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);

  const scrollInfo = await page.evaluate(() => {
    const container = document.getElementById('chatMessages');
    container.innerHTML = '<div class="chat-virtual-content" id="virtualContent"></div>';
    const vc = document.getElementById('virtualContent');
    for (let i = 0; i < 50; i++) {
      const msg = document.createElement('div');
      msg.className = 'chatgpt-message user';
      msg.innerHTML = `<div class="chatgpt-bubble"><div class="chatgpt-bubble-content">Message #${i + 1} with standard test payload.</div></div>`;
      vc.appendChild(msg);
    }
    window.scrollChatToBottom(true);
    return {
      immediateScrollTop: container.scrollTop,
      scrollHeight: container.scrollHeight,
      clientHeight: container.clientHeight
    };
  });
  console.log('Scroll info:', scrollInfo);
  await browser.close();
}

check();
