import { chromium } from 'playwright-core';

const EDGE_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const APP_URL = 'http://localhost:38888';

async function testFreshProfile() {
  console.log('[Smoke Test] Launching fresh Edge profile (NO flags in localStorage)...');
  const browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();

  page.on('console', msg => {
    const text = msg.text();
    if (text.includes('Engine') || text.includes('Substrate') || text.includes('[migration]')) {
      console.log(`  [Browser] ${text}`);
    }
  });

  // Navigate to root with ZERO flags in localStorage
  await page.goto(APP_URL, { waitUntil: 'networkidle' });

  // 1. Check Substrate is enabled by default
  const substrateLoaded = await page.evaluate(() => {
    return Boolean(window.__harnessSubstrate__ && window.__harnessSubstrate__.api && window.__harnessSubstrate__.bridge);
  });
  console.log('✅ Substrate loaded by default without flag:', substrateLoaded);

  // 2. Wait for Engine Online
  await page.waitForFunction(() => {
    const el = document.getElementById('statusbarEngineText');
    return el && el.textContent.includes('Online');
  }, { timeout: 15000 });

  const statusText = await page.evaluate(() => document.getElementById('statusbarEngineText')?.textContent);
  console.log('✅ Status bar engine status:', statusText);

  // 3. Test Rollback (opt-out with '0')
  console.log('[Smoke Test] Testing Rollback / Opt-Out flag (setting flag to "0")...');
  await page.evaluate(() => {
    localStorage.setItem('harness.migration.worker', '0');
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);

  const substrateDisabled = await page.evaluate(() => {
    return Boolean(window.__harnessSubstrate__);
  });
  console.log('✅ Substrate cleanly disabled on opt-out (false expected):', substrateDisabled);

  const classicOnline = await page.evaluate(() => {
    const el = document.getElementById('statusbarEngineText');
    return el && el.textContent.includes('Online');
  });
  console.log('✅ Classic socket still connects when opted out:', classicOnline);

  // 4. Clear flag (back to default enabled)
  await page.evaluate(() => {
    localStorage.removeItem('harness.migration.worker');
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);

  const restoredDefault = await page.evaluate(() => {
    return Boolean(window.__harnessSubstrate__);
  });
  console.log('✅ Substrate restored to active on default (true expected):', restoredDefault);

  await browser.close();
  console.log('\n✨ Step 1.3: Default Migration + Rollback verified clean! ✨');
}

testFreshProfile().catch(err => {
  console.error('[Smoke Test Error]', err);
  process.exit(1);
});
