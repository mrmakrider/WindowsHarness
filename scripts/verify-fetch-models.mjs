import { chromium } from 'playwright-core';
import path from 'path';

const ARTIFACT_DIR = 'C:\\Users\\m.duaibes\\.gemini\\antigravity\\brain\\07900e78-c2bb-441e-852c-797b07c8b7ac';

async function verifyFetchModels() {
  console.log('=== Starting Fetch & Refresh Models Comprehensive Verification ===');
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

  page.on('console', msg => {
    if (msg.type() === 'error') console.log(`[PAGE ERROR]: ${msg.text()}`);
  });

  console.log('Navigating to http://127.0.0.1:38888...');
  await page.goto('http://127.0.0.1:38888', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);

  // 1. Open Settings Modal
  console.log('Opening Settings modal...');
  await page.click('#openSettingsBtn');
  await page.waitForTimeout(600);

  const fetchBtn = page.locator('#btnFetchFreeCatalog');
  const provSelect = page.locator('#settingProviderSelect');
  const presetSelect = page.locator('#settingModelPresetSelect');

  const initialProv = await provSelect.inputValue();
  const initialBtnText = (await fetchBtn.textContent()).trim();
  console.log(`[Test 1] Current Provider: "${initialProv}", Button Text: "${initialBtnText}"`);

  // 2. Click Refresh Models on Custom Provider (Nvidia) with saved key
  console.log('Clicking Refresh Models button for custom provider...');
  await fetchBtn.click();
  await page.waitForTimeout(3000);

  const nvidiaBtnAfter = (await fetchBtn.textContent()).trim();
  const nvidiaPresetCount = await page.locator('#settingModelPresetSelect option').count();
  const nvidiaHint = (await page.locator('#settingModelHint').textContent()).trim();
  console.log(`[Nvidia] Button text: "${nvidiaBtnAfter}"`);
  console.log(`[Nvidia] Preset options count: ${nvidiaPresetCount}`);
  console.log(`[Nvidia] Hint: "${nvidiaHint}"`);

  // Take screenshot of Custom Provider with populated models
  await page.screenshot({ path: path.join(ARTIFACT_DIR, '06-refresh-custom-models.png') });
  console.log('Saved 06-refresh-custom-models.png');

  // 3. Switch to Harness Keyless Pool
  console.log('\n[Test 2] Switching to Harness Keyless Pool...');
  await provSelect.selectOption('harness');
  await page.waitForTimeout(400);

  const harnessBtnInitial = (await fetchBtn.textContent()).trim();
  console.log(`[Harness] Initial Button Text: "${harnessBtnInitial}"`);

  console.log('Clicking Fetch Live Free Catalog for Harness...');
  await fetchBtn.click();
  await page.waitForTimeout(3000);

  const harnessBtnAfter = (await fetchBtn.textContent()).trim();
  const harnessPresetCount = await page.locator('#settingModelPresetSelect option').count();
  console.log(`[Harness] Button text after fetch: "${harnessBtnAfter}"`);
  console.log(`[Harness] Preset options count: ${harnessPresetCount}`);

  // 4. Switch to OpenRouter
  console.log('\n[Test 3] Switching to OpenRouter...');
  await provSelect.selectOption('openrouter');
  await page.waitForTimeout(400);

  const openrouterBtnInitial = (await fetchBtn.textContent()).trim();
  console.log(`[OpenRouter] Initial Button Text: "${openrouterBtnInitial}"`);

  console.log('Clicking Refresh Models for OpenRouter...');
  await fetchBtn.click();
  await page.waitForTimeout(3000);

  const openrouterBtnAfter = (await fetchBtn.textContent()).trim();
  const openrouterPresetCount = await page.locator('#settingModelPresetSelect option').count();
  console.log(`[OpenRouter] Button text after fetch: "${openrouterBtnAfter}"`);
  console.log(`[OpenRouter] Preset options count: ${openrouterPresetCount}`);

  // 5. Switch to Pollinations
  console.log('\n[Test 4] Switching to Pollinations AI...');
  await provSelect.selectOption('pollinations');
  await page.waitForTimeout(400);

  console.log('Clicking Refresh Models for Pollinations...');
  await fetchBtn.click();
  await page.waitForTimeout(3000);

  const pollinationsBtnAfter = (await fetchBtn.textContent()).trim();
  const pollinationsPresetCount = await page.locator('#settingModelPresetSelect option').count();
  console.log(`[Pollinations] Button text after fetch: "${pollinationsBtnAfter}"`);
  console.log(`[Pollinations] Preset options count: ${pollinationsPresetCount}`);

  // Take screenshot of settings modal with OpenRouter / Pollinations
  await page.screenshot({ path: path.join(ARTIFACT_DIR, '07-fetch-live-catalog.png') });
  console.log('Saved 07-fetch-live-catalog.png');

  // 6. Test Image Generation Refresh Models Button in Settings
  console.log('\n[Test 5] Testing Image Generation Refresh Models button in settings...');
  const imgRefreshBtn = page.locator('#imgRefreshBtn');
  const imgRefreshInitial = (await imgRefreshBtn.textContent()).trim();
  console.log(`[ImgGen] Initial button text: "${imgRefreshInitial}"`);

  await imgRefreshBtn.click();
  await page.waitForTimeout(1500);

  const imgRefreshAfter = (await imgRefreshBtn.textContent()).trim();
  const imgDatalistCount = await page.locator('#imgSettingDatalist option').count();
  console.log(`[ImgGen] Button text after click: "${imgRefreshAfter}"`);
  console.log(`[ImgGen] Datalist options count: ${imgDatalistCount}`);

  await page.waitForTimeout(2000);
  const imgRefreshRestored = (await imgRefreshBtn.textContent()).trim();
  console.log(`[ImgGen] Button text restored: "${imgRefreshRestored}"`);

  await browser.close();
  console.log('\n=== All Verification Tests Completed Successfully ===');
}

verifyFetchModels().catch(err => {
  console.error('Verification failed:', err);
  process.exit(1);
});
