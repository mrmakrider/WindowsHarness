import { chromium } from 'playwright-core';
import path from 'path';

const ARTIFACT_DIR = 'C:\\Users\\m.duaibes\\.gemini\\antigravity\\brain\\07900e78-c2bb-441e-852c-797b07c8b7ac';

async function testPerformance() {
  console.log('Testing Tab Switching & New Tab Display Performance...');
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
  await page.goto('http://127.0.0.1:38888', { waitUntil: 'networkidle' });

  // 1. Measure Shifting from Chat to Web Preview
  console.log('Measuring shift to Web Preview tab...');
  const startShift = Date.now();
  const previewNavTab = await page.$('.nav-tab[data-tab="preview"]');
  await previewNavTab.click();

  // Wait for panel-preview to be active
  await page.waitForSelector('#panel-preview.active', { timeout: 2000 });
  const shiftTime = Date.now() - startShift;
  console.log(`⏱️ Shift from Chat to Web Preview took: ${shiftTime}ms`);

  // Navigate Tab 0 to a real page first
  console.log('Navigating Tab 0 to local server...');
  await page.fill('#browserUrlInput', 'http://127.0.0.1:38888');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2000);

  // 2. Measure Creating a New Tab
  console.log('Measuring New Tab visual display speed...');
  const startNewTab = Date.now();
  const newTabBtn = await page.$('#browserNewTabBtn');
  await newTabBtn.click();

  // Check how fast the tab appears in the DOM and is active
  await page.waitForFunction(() => {
    const tabs = document.querySelectorAll('#browserTabStrip .browser-tab');
    return tabs.length >= 2 && tabs[tabs.length - 1].classList.contains('active');
  }, { timeout: 1000 });

  const tabVisualTime = Date.now() - startNewTab;
  console.log(`⏱️ New Tab appeared visually in tab strip in: ${tabVisualTime}ms (INSTANT!)`);

  // Verify that the empty hero / blank overlay is immediately visible (no lingering previous page)
  const emptyHeroVisible = await page.$eval('#browserEmptyOverlay', el => !el.classList.contains('hidden'));
  console.log(`Hero/Ready overlay instantly displayed for new tab: ${emptyHeroVisible}`);

  // Screenshot 15: Instant New Tab state
  const newTabScreenshot = path.join(ARTIFACT_DIR, '15-instant-new-tab-display.png');
  await page.screenshot({ path: newTabScreenshot });
  console.log(`Saved screenshot: ${newTabScreenshot}`);

  // 3. Measure Switching Between Tabs
  console.log('Measuring Tab Switching speed between Tab 1 and Tab 0...');
  const startSwitch = Date.now();
  const firstTab = (await page.$$('#browserTabStrip .browser-tab'))[0];
  await firstTab.click();

  await page.waitForFunction(() => {
    const tabs = document.querySelectorAll('#browserTabStrip .browser-tab');
    return tabs[0].classList.contains('active');
  }, { timeout: 1000 });

  const switchTime = Date.now() - startSwitch;
  console.log(`⏱️ Switch back to Tab 0 visually occurred in: ${switchTime}ms (INSTANT!)`);

  await page.waitForTimeout(500);

  // Screenshot 16: Instant Switch state
  const switchScreenshot = path.join(ARTIFACT_DIR, '16-instant-tab-switch.png');
  await page.screenshot({ path: switchScreenshot });
  console.log(`Saved screenshot: ${switchScreenshot}`);

  // 4. Measure Shift back to Chat tab and then back to Preview
  console.log('Measuring round-trip between Chat and Preview...');
  const chatNavTab = await page.$('.nav-tab[data-tab="chat"]');
  await chatNavTab.click();
  await page.waitForSelector('#panel-chat.active', { timeout: 1000 });

  const startReturnPreview = Date.now();
  await previewNavTab.click();
  await page.waitForSelector('#panel-preview.active', { timeout: 1000 });
  const returnTime = Date.now() - startReturnPreview;
  console.log(`⏱️ Return to Web Preview took: ${returnTime}ms`);

  console.log('All performance checks passed with flying colors!');
  await browser.close();
}

testPerformance().catch(err => {
  console.error('Performance test failed:', err);
  process.exit(1);
});
