import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';

async function audit() {
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    headless: true,
  });

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }
  });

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
  await page.waitForTimeout(1000);

  const outDir = 'd:\\D\\Windows Harness\\scripts\\ui-audit';
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

  // 1. Full main dashboard
  await page.screenshot({ path: path.join(outDir, '01-main-dashboard.png') });
  console.log('Saved 01-main-dashboard.png');

  // 2. Open Settings modal
  await page.click('#openSettingsBtn');
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(outDir, '02-settings-modal.png') });
  console.log('Saved 02-settings-modal.png');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  // 3. Switch to Files & Editor tab
  const filesTab = page.locator('.nav-tab[data-tab="files"]');
  if (await filesTab.count() > 0) {
    await filesTab.click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(outDir, '03-files-editor.png') });
    console.log('Saved 03-files-editor.png');
  }

  // 4. Switch to Terminal tab
  const termTab = page.locator('.nav-tab[data-tab="terminal"]');
  if (await termTab.count() > 0) {
    await termTab.click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(outDir, '04-terminal.png') });
    console.log('Saved 04-terminal.png');
  }

  // 5. Back to chat tab & toggle split view
  const chatTab = page.locator('.nav-tab[data-tab="chat"]');
  if (await chatTab.count() > 0) {
    await chatTab.click();
    await page.waitForTimeout(300);
    await page.click('#toggleSplitViewBtn');
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(outDir, '05-split-view.png') });
    console.log('Saved 05-split-view.png');
  }

  await browser.close();
  console.log('UI visual audit capture complete!');
}

audit().catch(console.error);
