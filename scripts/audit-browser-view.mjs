import { chromium } from 'playwright-core';
import path from 'path';

const ARTIFACT_DIR = 'C:\\Users\\m.duaibes\\.gemini\\antigravity\\brain\\07900e78-c2bb-441e-852c-797b07c8b7ac';

async function auditBrowser() {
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

  // Click on the Browser tab in navigation
  const browserNavTab = await page.$('.nav-tab[data-tab="preview"]');
  if (browserNavTab) await browserNavTab.click();
  await page.waitForTimeout(1000);

  const screenshotPath = path.join(ARTIFACT_DIR, 'current-browser-audit.png');
  await page.screenshot({ path: screenshotPath });
  console.log(`Saved screenshot to ${screenshotPath}`);
  await browser.close();
}

auditBrowser().catch(err => {
  console.error(err);
  process.exit(1);
});
