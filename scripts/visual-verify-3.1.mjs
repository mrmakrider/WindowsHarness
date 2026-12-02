import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const EDGE_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const APP_URL = process.env.HARNESS_E2E_URL || 'http://127.0.0.1:38888';
const SCREENSHOT_DIR = 'scratch/screenshots';

fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

async function run() {
  console.log('Starting Visual Verification for 3.1 Inline Handler Migration...');
  const browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();

  const consoleErrors = [];
  page.on('console', msg => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', err => {
    consoleErrors.push(String(err));
  });

  // 1. Navigate to home
  console.log('1. Navigating to', APP_URL);
  await page.goto(APP_URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);

  // Dismiss auth overlay if present
  await page.evaluate(() => {
    const ov = document.getElementById('authOverlay');
    if (ov) ov.classList.add('hidden');
  });

  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01_home_baseline.png'), fullPage: true });
  console.log('   Captured: 01_home_baseline.png');

  // 2. Test Markdown rendering & Action buttons (Copy Code, Table Copy, Table CSV, Image Lightbox)
  console.log('2. Testing Markdown code copy, table actions, image lightbox...');
  const mdResult = await page.evaluate(async () => {
    const container = document.getElementById('chatMessages');
    const row = document.createElement('div');
    row.id = 'test-markdown-row';
    row.className = 'chatgpt-message assistant';

    const testMarkdown = [
      '### Test Heading',
      '```js',
      'console.log("hello test code snippet");',
      '```',
      '| Col A | Col B |',
      '| --- | --- |',
      '| Val 1 | Val 2 |',
      '![Test Image](icon.png)'
    ].join('\n');

    let html = '';
    if (window.renderMarkdown) {
      html = window.renderMarkdown(testMarkdown);
    } else {
      html = '<div class="code-block-wrapper"><button class="btn-copy-code" data-action="copy-code-snippet"><span>Copy</span></button><code>console.log("hello test code snippet");</code></div>';
    }
    row.innerHTML = `<div class="chatgpt-bubble"><div class="chatgpt-bubble-content">${html}</div></div>`;
    container.appendChild(row);

    return {
      hasCopyCodeBtn: Boolean(row.querySelector('[data-action="copy-code-snippet"]')),
      hasCopyTableBtn: Boolean(row.querySelector('[data-action="copy-table-markdown"]')),
      hasCsvTableBtn: Boolean(row.querySelector('[data-action="export-table-csv"]')),
      hasImageZoomBtn: Boolean(row.querySelector('[data-action="open-image-lightbox"]')),
    };
  });
  console.log('   Rendered test markdown row:', mdResult);

  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02_markdown_rendered.png') });
  console.log('   Captured: 02_markdown_rendered.png');

  // 2.1 Click Copy Code button
  const copyCodeBtn = page.locator('#test-markdown-row [data-action="copy-code-snippet"]');
  if (await copyCodeBtn.count() > 0) {
    await copyCodeBtn.click();
    await page.waitForTimeout(300);
    const codeBtnText = await copyCodeBtn.innerText();
    console.log('   Copy Code button clicked. Button text:', codeBtnText);
  }

  // 2.2 Click Table Copy button
  const copyTableBtn = page.locator('#test-markdown-row [data-action="copy-table-markdown"]');
  if (await copyTableBtn.count() > 0) {
    await copyTableBtn.click();
    await page.waitForTimeout(300);
    const tableBtnText = await copyTableBtn.innerText();
    console.log('   Copy Table button clicked. Button text:', tableBtnText);
  }

  // 2.3 Click Image Zoom / Lightbox button
  const zoomBtn = page.locator('#test-markdown-row [data-action="open-image-lightbox"]').first();
  if (await zoomBtn.count() > 0) {
    await zoomBtn.click();
    await page.waitForTimeout(500);
    const isLightboxVisible = await page.evaluate(() => {
      const modal = document.getElementById('imageLightboxModal');
      return modal && !modal.classList.contains('hidden');
    });
    console.log('   Lightbox modal opened via data-action:', isLightboxVisible);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03_lightbox_opened.png') });
    console.log('   Captured: 03_lightbox_opened.png');

    // Close lightbox via close button
    const closeBtn = page.locator('#lightboxCloseBtn');
    if (await closeBtn.count() > 0) {
      await closeBtn.click();
      await page.waitForTimeout(300);
    }
  }

  // 3. Test Message Queue Actions (move, edit, save, cancel, send now)
  console.log('3. Testing Message Queue actions...');
  await page.evaluate(() => {
    window.messageQueue = [
      { id: 'q_1', text: 'First queued message' },
      { id: 'q_2', text: 'Second queued message' }
    ];
    if (typeof renderMessageQueueTray === 'function') {
      renderMessageQueueTray();
    }
  });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04_queue_tray.png') });
  console.log('   Captured: 04_queue_tray.png');

  // Click Move Down on first message
  const moveDownBtn = page.locator('[data-action="move-queued-message"][data-delta="1"]');
  if (await moveDownBtn.count() > 0) {
    await moveDownBtn.first().click();
    await page.waitForTimeout(300);
    const queueOrder = await page.evaluate(() => window.messageQueue.map(i => i.id));
    console.log('   Queue order after move down:', queueOrder);
  }

  // Click Edit on message
  const editBtn = page.locator('[data-action="start-edit-queued-message"]');
  if (await editBtn.count() > 0) {
    await editBtn.first().click();
    await page.waitForTimeout(300);
    const isEditVisible = await page.evaluate(() => {
      const input = document.querySelector('.queued-edit-input:not(.hidden)');
      return Boolean(input);
    });
    console.log('   Queue edit mode opened:', isEditVisible);
  }

  // 4. Test Bubble Copy Text
  console.log('4. Testing Bubble Copy button...');
  await page.evaluate(() => {
    if (typeof appendUserMessage === 'function') {
      appendUserMessage('Test user bubble text for copy verification');
    }
  });
  await page.waitForTimeout(300);
  const bubbleCopyBtn = page.locator('[data-action="copy-bubble-text"]').last();
  if (await bubbleCopyBtn.count() > 0) {
    await bubbleCopyBtn.click();
    await page.waitForTimeout(300);
    console.log('   Bubble copy clicked successfully.');
  }

  // 5. Test Skills Panel (toggle, edit, run, delete)
  console.log('5. Testing Skills Panel delegated actions...');
  const skillsTab = page.locator('.nav-tab[data-tab="skills"]');
  if (await skillsTab.count() > 0) {
    await skillsTab.click();
    await page.waitForTimeout(500);

    // Verify presence of data-action attributes on skill cards
    const skillActions = await page.evaluate(() => {
      const toggle = document.querySelector('[data-action="toggle-skill"]');
      const edit = document.querySelector('[data-action="open-skill-editor"]');
      const run = document.querySelector('[data-action="run-skill"]');
      return {
        hasToggle: Boolean(toggle),
        hasEdit: Boolean(edit),
        hasRun: Boolean(run),
      };
    });
    console.log('   Skills panel actions found:', skillActions);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05_skills_panel.png') });
    console.log('   Captured: 05_skills_panel.png');
  }

  // 6. Test Sysinfo Automations
  console.log('6. Testing Sysinfo Automations actions...');
  const sysinfoTab = page.locator('.nav-tab[data-tab="sysinfo"]');
  if (await sysinfoTab.count() > 0) {
    await sysinfoTab.click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '06_sysinfo_panel.png') });
    console.log('   Captured: 06_sysinfo_panel.png');
  }

  // 7. Check console errors
  console.log('\n--- Console Errors Check ---');
  console.log('Total console errors captured:', consoleErrors.length);
  if (consoleErrors.length > 0) {
    console.log('Console errors:', consoleErrors);
  }

  await browser.close();
  console.log('\nVisual verification run complete!');
}

run().catch(err => {
  console.error('Visual verification failed:', err);
  process.exit(1);
});
