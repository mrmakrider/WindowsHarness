import { chromium } from 'playwright-core';

async function testFetchModels() {
  console.log('--- Launching Edge Browser for Fetch/Refresh Models Test ---');
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    headless: true,
  });

  const context = await browser.newContext();
  await context.addCookies([
    {
      name: 'wh_auth',
      value: '18e635fa736370d57d872635dfc1a7a9acc3d006401b529c895305d06f4b8bec',
      domain: '127.0.0.1',
      path: '/',
    },
  ]);

  const page = await context.newPage();

  page.on('console', msg => console.log(`[CONSOLE ${msg.type()}]:`, msg.text()));
  page.on('pageerror', err => console.error('[PAGE ERROR]:', err));

  page.on('request', req => {
    if (req.url().includes('/api/providers/catalog')) {
      console.log(`[NETWORK REQ]: ${req.method()} ${req.url()}`);
      if (req.postData()) console.log(`[POST DATA]:`, req.postData());
    }
  });

  page.on('response', async res => {
    if (res.url().includes('/api/providers/catalog')) {
      console.log(`[NETWORK RES]: ${res.status()} ${res.url()}`);
      try {
        const json = await res.json();
        console.log(`[RESPONSE BODY]:`, JSON.stringify(json).slice(0, 300));
      } catch (e) {
        console.log(`[RESPONSE BODY NOT JSON]:`, e.message);
      }
    }
  });

  await page.goto('http://127.0.0.1:38888', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);

  // Open Settings modal
  console.log('Opening Settings modal...');
  await page.click('#openSettingsBtn');
  await page.waitForTimeout(500);

  const fetchBtn = page.locator('#btnFetchFreeCatalog');
  const fetchBtnText = (await fetchBtn.textContent()).trim();
  const providerSelect = page.locator('#settingProviderSelect');
  const currentProv = await providerSelect.inputValue();
  console.log(`Current Provider: "${currentProv}", Button Text: "${fetchBtnText}"`);

  // Click Fetch / Refresh Models button
  console.log('Clicking the Fetch / Refresh Models button...');
  await fetchBtn.click();
  await page.waitForTimeout(4000);

  const buttonTextAfter = (await fetchBtn.textContent()).trim();
  const hintText = (await page.locator('#settingModelHint').textContent()).trim();
  const presetOptionsCount = await page.locator('#settingModelPresetSelect option').count();

  console.log(`Button Text After Click: "${buttonTextAfter}"`);
  console.log(`Hint Text: "${hintText}"`);
  console.log(`Preset Options Count: ${presetOptionsCount}`);

  // Test other providers in the dropdown
  console.log('\n--- Testing with Kilo/Harness provider ---');
  await providerSelect.selectOption('harness');
  await page.waitForTimeout(300);
  console.log('Clicking Fetch Live Free Catalog for harness...');
  await fetchBtn.click();
  await page.waitForTimeout(3000);
  console.log(`Harness Button After: "${(await fetchBtn.textContent()).trim()}"`);
  console.log(`Harness Presets Count: ${await page.locator('#settingModelPresetSelect option').count()}`);

  console.log('\n--- Testing with OpenRouter provider ---');
  await providerSelect.selectOption('openrouter');
  await page.waitForTimeout(300);
  console.log('Clicking Fetch Live Free Catalog for openrouter...');
  await fetchBtn.click();
  await page.waitForTimeout(3000);
  console.log(`OpenRouter Button After: "${(await fetchBtn.textContent()).trim()}"`);
  console.log(`OpenRouter Presets Count: ${await page.locator('#settingModelPresetSelect option').count()}`);

  await browser.close();
}

testFetchModels().catch(console.error);
