import { chromium } from 'playwright-core';
import fs from 'node:fs';

const candidates = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];
let executablePath = candidates.find(p => fs.existsSync(p));

async function run() {
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.goto('http://127.0.0.1:38888/', { waitUntil: 'networkidle' });
  await page.evaluate(() => {
    const ov = document.getElementById('authOverlay');
    if (ov) { ov.classList.add('hidden'); ov.style.display = 'none'; }
  });

  // Open command palette
  await page.evaluate(() => {
    const btn = document.getElementById('openCmdPaletteBtn');
    if (btn) btn.click();
    else if (window.openCommandPalette) window.openCommandPalette();
  });
  await page.waitForTimeout(500);
  const palState = await page.evaluate(() => {
    const m = document.getElementById('commandPaletteModal');
    return m ? { id: m.id, classes: [...m.classList], display: window.getComputedStyle(m).display } : null;
  });
  console.log('Command palette modal state:', palState);
  await page.screenshot({ path: 'scratch/screenshots/debug_command_palette.png' });

  // Close command palette
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  // Open settings modal
  await page.evaluate(() => {
    if (window.openSettingsModal) window.openSettingsModal();
    else {
      const btn = document.getElementById('openSettingsBtn') || document.querySelector('[data-action="open-settings"]');
      if (btn) btn.click();
    }
  });
  await page.waitForTimeout(500);
  const settingsState = await page.evaluate(() => {
    const m = document.getElementById('settingsModal');
    return m ? { id: m.id, classes: [...m.classList], display: window.getComputedStyle(m).display } : null;
  });
  console.log('Settings modal state:', settingsState);
  await page.screenshot({ path: 'scratch/screenshots/debug_settings_modal.png' });

  await browser.close();
}
run();
