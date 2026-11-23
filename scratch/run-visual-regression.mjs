import { chromium } from 'playwright-core';

const EDGE_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const TEST_URL = 'http://localhost:38888/visual-regression.html';

async function main() {
  console.log('[Visual-Regression] Launching Edge to execute Phase 2 test suite...');
  const browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });
  const page = await browser.newPage();

  page.on('console', msg => {
    console.log(`  [Console ${msg.type()}]`, msg.text());
  });
  page.on('pageerror', err => {
    console.error('  [PageError]', err.message);
  });

  await page.goto(TEST_URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);

  // Retrieve verification report
  const report = await page.evaluate(() => window.__visualVerificationReport);
  console.log('Visual Regression Report:', report);

  // Check 2a status text
  const text2a = await page.evaluate(() => document.getElementById('matchStatus2a')?.textContent);
  const text2b = await page.evaluate(() => document.getElementById('matchStatus2b')?.textContent);
  const text2c = await page.evaluate(() => document.getElementById('matchStatus2c')?.textContent);
  const text2d = await page.evaluate(() => document.getElementById('matchStatus2d')?.textContent);
  const text2e = await page.evaluate(() => document.getElementById('matchStatus2e')?.textContent);

  console.log('\n--- Status Details ---');
  console.log('Swap 2a (Markdown Parity):', text2a);
  console.log('Swap 2b (Component Rendering):', text2b);
  console.log('Swap 2c (Panel Shell Contracts):', text2c);
  console.log('Swap 2d (Sanitizer Sweep):', text2d);
  console.log('Swap 2e (escapeHtml Match):', text2e);

  await browser.close();

  const allPass = Object.values(report).every(Boolean);
  if (!allPass) {
    console.error('❌ Some visual regression checks failed!');
    process.exit(1);
  }
  console.log('\n🎉 ALL 5 PHASE 2 VISUAL REGRESSION CHECKS PASSED 100%! 🎉');
}

main().catch(err => {
  console.error('[Error]', err);
  process.exit(1);
});
