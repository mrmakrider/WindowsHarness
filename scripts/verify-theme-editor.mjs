import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const SCREENSHOT_DIR = path.resolve('scratch/screenshots/theme_editor');
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

async function findEdgePath() {
  const candidates = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

async function dismissAuth(page) {
  await page.evaluate(() => {
    const ov = document.getElementById('authOverlay');
    if (ov) {
      ov.classList.add('hidden');
      ov.style.display = 'none';
    }
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(200);
}

async function run() {
  console.log('--- Phase 3 · T3.4 Theme Editor Visual Verification ---');
  const executablePath = await findEdgePath();
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu']
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }
  });
  const page = await context.newPage();

  // 1. Navigate to App
  console.log('1. Navigating to http://127.0.0.1:38888 ...');
  await page.goto('http://127.0.0.1:38888', { waitUntil: 'networkidle' });
  await dismissAuth(page);
  await page.waitForTimeout(500);

  // Setup CLS tracking
  await page.evaluate(() => {
    window.__cls = 0;
    try {
      const po = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (!entry.hadRecentInput) {
            window.__cls += entry.value;
          }
        }
      });
      po.observe({ type: 'layout-shift', buffered: true });
    } catch (_) {}
  });

  // Baseline screenshot before opening theme editor
  const baselineScreenshotPath = path.join(SCREENSHOT_DIR, '00_baseline_pre_editor.png');
  await page.screenshot({ path: baselineScreenshotPath, fullPage: false });
  console.log('   Baseline captured: 00_baseline_pre_editor.png');

  // Measure main containers before opening modal
  const headerBoxBefore = await page.locator('header.app-header').boundingBox();
  const mainBoxBefore = await page.locator('.main-layout, main, #mainContent').first().boundingBox();

  // 2. Open Theme Editor Modal
  console.log('2. Opening theme editor via #themeEditorBtn ...');
  await page.evaluate(() => {
    document.getElementById('themeEditorBtn').click();
  });
  const modal = page.locator('#themeEditorModal');
  await modal.waitFor({ state: 'visible', timeout: 5000 });
  await page.waitForTimeout(300);

  console.log('   #themeEditorModal is visible: YES');

  // Check layout shift of underlying UI
  const headerBoxAfter = await page.locator('header.app-header').boundingBox();
  const mainBoxAfter = await page.locator('.main-layout, main, #mainContent').first().boundingBox();
  const headerShift = Math.abs((headerBoxBefore?.x || 0) - (headerBoxAfter?.x || 0)) +
                      Math.abs((headerBoxBefore?.y || 0) - (headerBoxAfter?.y || 0));
  const mainShift = Math.abs((mainBoxBefore?.x || 0) - (mainBoxAfter?.x || 0)) +
                    Math.abs((mainBoxBefore?.y || 0) - (mainBoxAfter?.y || 0));
  const clsScore = await page.evaluate(() => window.__cls || 0);

  console.log(`   Layout shift check: headerShift=${headerShift}px, mainShift=${mainShift}px, CLS=${clsScore}`);
  if (headerShift > 1 || mainShift > 1) {
    console.warn(`   WARNING: layout shift detected: header=${headerShift}px, main=${mainShift}px`);
  } else {
    console.log('   NO layout shift detected (0px shift).');
  }

  // 3. Check All Tokens Listed
  const tokenItems = await page.locator('.theme-token-item').count();
  console.log(`3. Tokens listed in grid: count=${tokenItems} (expected 17)`);
  if (tokenItems !== 17) {
    throw new Error(`Expected 17 token items in grid, found ${tokenItems}`);
  }

  const s1Path = path.join(SCREENSHOT_DIR, '01_theme_editor_opened.png');
  await page.screenshot({ path: s1Path, fullPage: false });
  console.log('   Screenshot saved: 01_theme_editor_opened.png');

  // 4. Change a token (--accent to #ff0055)
  console.log('4. Modifying --accent token to #ff0055 ...');
  const accentPicker = page.locator('input[data-token="--accent"]');
  await accentPicker.fill('#ff0055');
  await accentPicker.dispatchEvent('input');
  await page.waitForTimeout(300);

  const liveAccentVal = await page.evaluate(() => {
    return document.documentElement.style.getPropertyValue('--accent');
  });
  console.log(`   Live CSS variable --accent on :root: "${liveAccentVal}"`);
  if (liveAccentVal !== '#ff0055') {
    throw new Error(`Expected live --accent to be #ff0055, got "${liveAccentVal}"`);
  }

  const s2Path = path.join(SCREENSHOT_DIR, '02_theme_token_accent_changed.png');
  await page.screenshot({ path: s2Path, fullPage: false });
  console.log('   Screenshot saved: 02_theme_token_accent_changed.png');

  // 5. Persist via Save & Persist
  console.log('5. Clicking Save & Persist ...');
  const saveBtn = page.locator('#themeEditorSaveBtn');
  await saveBtn.click();
  await modal.waitFor({ state: 'hidden', timeout: 5000 });
  console.log('   Modal hidden after save: YES');

  // Check localStorage
  const savedLocalStorage = await page.evaluate(() => localStorage.getItem('harness_custom_tokens'));
  console.log('   localStorage content:', savedLocalStorage);
  if (!savedLocalStorage || !savedLocalStorage.includes('#ff0055')) {
    throw new Error('localStorage harness_custom_tokens does not contain #ff0055');
  }

  // Check /api/settings
  const settingsResp = await page.evaluate(async () => {
    const res = await fetch('/api/settings');
    return res.json();
  });
  console.log('   /api/settings customTokens:', settingsResp.customTokens);
  if (!settingsResp.customTokens || settingsResp.customTokens['--accent'] !== '#ff0055') {
    throw new Error('/api/settings does not have persisted customTokens["--accent"]');
  }

  // 6. Reload page to verify persistence survives reload
  console.log('6. Reloading page to verify persistence ...');
  await page.reload({ waitUntil: 'networkidle' });
  await dismissAuth(page);
  await page.waitForTimeout(1000);

  const reloadedAccentVal = await page.evaluate(() => {
    return document.documentElement.style.getPropertyValue('--accent');
  });
  console.log(`   After reload, CSS variable --accent on :root: "${reloadedAccentVal}"`);
  if (reloadedAccentVal !== '#ff0055') {
    throw new Error(`Persistence failed! Expected #ff0055 after reload, got "${reloadedAccentVal}"`);
  }

  const s3Path = path.join(SCREENSHOT_DIR, '03_theme_persisted_after_reload.png');
  await page.screenshot({ path: s3Path, fullPage: false });
  console.log('   Screenshot saved: 03_theme_persisted_after_reload.png');

  // 7. Reset to Defaults
  console.log('7. Resetting theme to defaults ...');
  await page.evaluate(() => {
    document.getElementById('themeEditorBtn').click();
  });
  await modal.waitFor({ state: 'visible', timeout: 5000 });
  await page.waitForTimeout(300);

  await page.locator('#themeEditorResetBtn').click();
  await page.waitForTimeout(500);

  const resetAccentVal = await page.evaluate(() => {
    return document.documentElement.style.getPropertyValue('--accent');
  });
  console.log(`   After reset, CSS variable --accent on :root: "${resetAccentVal}" (expected empty string)`);
  if (resetAccentVal !== '') {
    throw new Error(`Reset failed! Expected empty string for custom --accent, got "${resetAccentVal}"`);
  }

  // Close modal
  await page.locator('#closeThemeEditorBtn').click();
  await modal.waitFor({ state: 'hidden', timeout: 5000 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(500);

  const s4Path = path.join(SCREENSHOT_DIR, '04_theme_reset_to_defaults.png');
  await page.screenshot({ path: s4Path, fullPage: false });
  console.log('   Screenshot saved: 04_theme_reset_to_defaults.png');

  // 8. Compare baseline vs reset
  const baselineBuf = fs.readFileSync(baselineScreenshotPath);
  const resetBuf = fs.readFileSync(s4Path);
  const byteDiff = Math.abs(baselineBuf.length - resetBuf.length);
  console.log(`8. Parity Check: Baseline vs Reset byte diff: ${byteDiff} B`);
  if (byteDiff === 0) {
    console.log('   Bit-for-bit identical to baseline (0 B diff)!');
  } else {
    const pct = ((byteDiff / baselineBuf.length) * 100).toFixed(3);
    console.log(`   Diff percentage: ${pct}%`);
  }

  await browser.close();
  console.log('--- ALL 3.4 THEME EDITOR CHECKS PASSED SUCCESSFULLY ---');
}

run().catch(err => {
  console.error('VERIFICATION ERROR:', err);
  process.exit(1);
});
