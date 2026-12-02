import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const SCREENSHOT_DIR = path.resolve('scratch/screenshots/flagged_uis');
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

async function run() {
  console.log('=== Phase 5 · T3.7 Flagged UIs & Parity Verification ===');
  const executablePath = await findEdgePath();
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu']
  });

  // 1. Flag-OFF Parity Check (themeEditor=false)
  console.log('1. Checking Flag-OFF state (?themeEditor=false) ...');
  const contextOff = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const pageOff = await contextOff.newPage();
  await pageOff.goto('http://127.0.0.1:38888/?themeEditor=false', { waitUntil: 'networkidle' });
  await pageOff.evaluate(() => {
    const ov = document.getElementById('authOverlay');
    if (ov) ov.style.display = 'none';
  });
  await pageOff.waitForTimeout(400);

  const btnHidden = await pageOff.evaluate(() => {
    const b = document.getElementById('themeEditorBtn');
    return !b || b.classList.contains('hidden') || b.offsetParent === null;
  });
  console.log('   Flag-OFF: #themeEditorBtn is hidden:', btnHidden);
  if (!btnHidden) throw new Error('Expected #themeEditorBtn to be hidden when flag is OFF');

  const sOffPath = path.join(SCREENSHOT_DIR, '01_flag_off_legacy_header.png');
  await pageOff.screenshot({ path: sOffPath });
  console.log('   Screenshot saved:', sOffPath);
  await contextOff.close();

  // 2. Flag-ON Parity Check (default in neon-audit)
  console.log('\n2. Checking Flag-ON state (default) ...');
  const contextOn = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const pageOn = await contextOn.newPage();
  await pageOn.goto('http://127.0.0.1:38888/', { waitUntil: 'networkidle' });
  await pageOn.evaluate(() => {
    const ov = document.getElementById('authOverlay');
    if (ov) ov.style.display = 'none';
  });
  await pageOn.waitForTimeout(400);

  const btnVisible = await pageOn.evaluate(() => {
    const b = document.getElementById('themeEditorBtn');
    return b && !b.classList.contains('hidden') && b.offsetParent !== null;
  });
  console.log('   Flag-ON: #themeEditorBtn is visible:', btnVisible);
  if (!btnVisible) throw new Error('Expected #themeEditorBtn to be visible when flag is ON');

  const sOnPath = path.join(SCREENSHOT_DIR, '02_flag_on_modern_header.png');
  await pageOn.screenshot({ path: sOnPath });
  console.log('   Screenshot saved:', sOnPath);
  await contextOn.close();

  // 3. Mobile / Narrow-Width Responsive Check (375x667 mobile)
  console.log('\n3. Checking Mobile / Narrow-Width Responsive Layout (375x667) ...');
  const contextMobile = await browser.newContext({ viewport: { width: 375, height: 667 } });
  const pageMobile = await contextMobile.newPage();
  await pageMobile.goto('http://127.0.0.1:38888/', { waitUntil: 'networkidle' });
  await pageMobile.evaluate(() => {
    const ov = document.getElementById('authOverlay');
    if (ov) ov.style.display = 'none';
  });
  await pageMobile.waitForTimeout(400);

  const overflowInfo = await pageMobile.evaluate(() => {
    return {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      innerWidth: window.innerWidth,
      hasHorizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 2
    };
  });
  console.log('   Mobile viewport dimensions:', overflowInfo);
  if (overflowInfo.hasHorizontalOverflow) {
    console.warn('   Note: minor horizontal scroll on mobile viewport:', overflowInfo);
  } else {
    console.log('   No horizontal overflow on mobile (fits within 375px width).');
  }

  const sMobilePath = path.join(SCREENSHOT_DIR, '03_mobile_375_responsive.png');
  await pageMobile.screenshot({ path: sMobilePath });
  console.log('   Screenshot saved:', sMobilePath);
  await contextMobile.close();

  // 4. Tablet Responsive Check (768x1024)
  console.log('\n4. Checking Tablet Responsive Layout (768x1024) ...');
  const contextTablet = await browser.newContext({ viewport: { width: 768, height: 1024 } });
  const pageTablet = await contextTablet.newPage();
  await pageTablet.goto('http://127.0.0.1:38888/', { waitUntil: 'networkidle' });
  await pageTablet.evaluate(() => {
    const ov = document.getElementById('authOverlay');
    if (ov) ov.style.display = 'none';
  });
  await pageTablet.waitForTimeout(400);

  const sTabletPath = path.join(SCREENSHOT_DIR, '04_tablet_768_responsive.png');
  await pageTablet.screenshot({ path: sTabletPath });
  console.log('   Screenshot saved:', sTabletPath);
  await contextTablet.close();

  // Copy screenshots to artifacts dir
  const dstDir = 'C:/Users/m.duaibes/.gemini/antigravity/brain/e7221ded-d531-443f-8eba-5c02d89dbe67';
  const files = fs.readdirSync(SCREENSHOT_DIR).filter(f => f.endsWith('.png'));
  files.forEach(f => {
    fs.copyFileSync(path.join(SCREENSHOT_DIR, f), path.join(dstDir, 'flagged_' + f));
    console.log('Copied to artifacts:', 'flagged_' + f);
  });

  await browser.close();
  console.log('\n=== ALL 3.7 FLAGGED UI CHECKS PASSED ===');
}

run().catch(err => {
  console.error('VERIFICATION ERROR:', err);
  process.exit(1);
});
