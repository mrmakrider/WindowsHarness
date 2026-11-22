import { chromium } from 'playwright-core';
import path from 'path';

const ARTIFACT_DIR = 'C:\\Users\\m.duaibes\\.gemini\\antigravity\\brain\\07900e78-c2bb-441e-852c-797b07c8b7ac';

async function verifyBrowserRedesign() {
  console.log('Launching Edge for browser redesign verification...');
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

  // 1. Switch to Web Preview / Browser view
  console.log('Navigating to Web Preview / Browser tab...');
  const browserNavTab = await page.$('.nav-tab[data-tab="preview"]');
  if (browserNavTab) {
    await browserNavTab.click();
  }
  await page.waitForTimeout(1000);

  // 2. Verify Tab Strip
  const tabStrip = await page.$('#browserTabStrip');
  const roleTablist = await tabStrip.getAttribute('role');
  console.log(`Tab strip role: ${roleTablist}`);
  if (roleTablist !== 'tablist') {
    throw new Error('Tab strip does not have role="tablist"');
  }

  const initialTabs = await page.$$('#browserTabStrip .browser-tab');
  console.log(`Initial tabs count: ${initialTabs.length}`);
  if (initialTabs.length === 0) {
    throw new Error('Expected at least one tab in the tab strip');
  }

  const firstTabRole = await initialTabs[0].getAttribute('role');
  const firstTabSelected = await initialTabs[0].getAttribute('aria-selected');
  console.log(`First tab role: ${firstTabRole}, aria-selected: ${firstTabSelected}`);

  // 3. Verify Omnibox and Protocol Badge
  const protocolBadge = await page.$eval('#browserProtocolBadge', el => el.textContent.trim());
  const urlInputVal = await page.$eval('#browserUrlInput', el => el.value);
  console.log(`Protocol badge: "${protocolBadge}", Omnibox URL: "${urlInputVal}"`);

  // 4. Test Collapsible HUD
  console.log('Testing Collapsible HUD toggle...');
  const hudToggle = await page.$('#btnToggleControlsHud');
  const hud = await page.$('#browserControlsHud');

  let hudVisible = await hud.isVisible();
  console.log(`HUD initially visible: ${hudVisible}`);

  await hudToggle.click();
  await page.waitForTimeout(400);

  hudVisible = await hud.isVisible();
  console.log(`HUD visible after toggle: ${hudVisible}`);
  if (!hudVisible) {
    throw new Error('Expected HUD to be visible after clicking toggle');
  }

  // Screenshot 12: HUD Expanded
  const hudScreenshot = path.join(ARTIFACT_DIR, '12-browser-controls-hud-expanded.png');
  await page.screenshot({ path: hudScreenshot });
  console.log(`Captured screenshot: ${hudScreenshot}`);

  // Collapse HUD back for cleaner view
  await hudToggle.click();
  await page.waitForTimeout(400);

  // 5. Test Multi-tab Creation
  console.log('Testing New Tab creation...');
  const newTabBtn = await page.$('#browserNewTabBtn');
  await newTabBtn.click();
  await page.waitForTimeout(500);

  let tabs = await page.$$('#browserTabStrip .browser-tab');
  console.log(`Tabs count after new tab: ${tabs.length}`);
  if (tabs.length < 2) {
    throw new Error('Expected at least 2 tabs after clicking new tab');
  }

  // Screenshot 13: Multi Tabs
  const multiTabsScreenshot = path.join(ARTIFACT_DIR, '13-browser-multi-tabs.png');
  await page.screenshot({ path: multiTabsScreenshot });
  console.log(`Captured screenshot: ${multiTabsScreenshot}`);

  // 6. Test Tab Close
  console.log('Testing tab closing...');
  const closeBtn = await tabs[tabs.length - 1].$('.browser-tab-close');
  if (closeBtn) {
    await closeBtn.click();
    await page.waitForTimeout(500);
    tabs = await page.$$('#browserTabStrip .browser-tab');
    console.log(`Tabs count after closing new tab: ${tabs.length}`);
  }

  // 7. Test URL Resolution in Omnibox
  console.log('Testing URL typing in Omnibox...');
  await page.fill('#browserUrlInput', '3000');
  // Dispatch change
  await page.$eval('#browserUrlInput', el => el.dispatchEvent(new Event('change')));
  await page.waitForTimeout(300);

  const resolvedUrl = await page.$eval('#browserUrlInput', el => el.value);
  console.log(`Resolved URL from '3000': "${resolvedUrl}"`);

  // Reset URL back to server
  await page.fill('#browserUrlInput', 'http://127.0.0.1:38888');
  await page.$eval('#browserUrlInput', el => el.dispatchEvent(new Event('change')));
  await page.waitForTimeout(300);

  // Screenshot 11: Overview
  const overviewScreenshot = path.join(ARTIFACT_DIR, '11-browser-redesign-overview.png');
  await page.screenshot({ path: overviewScreenshot });
  console.log(`Captured screenshot: ${overviewScreenshot}`);

  console.log('All browser redesign verifications passed successfully!');
  await browser.close();
}

verifyBrowserRedesign().catch(err => {
  console.error('Browser redesign verification failed:', err);
  process.exit(1);
});
