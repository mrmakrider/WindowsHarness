import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const EDGE_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const APP_URL = process.env.HARNESS_E2E_URL || 'http://localhost:38888';

test('E2E: Cold boot, engine online & substrate presence', async () => {
  const browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();

  await page.goto(APP_URL, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => {
    const el = document.getElementById('statusbarEngineText');
    return el && el.textContent.includes('Online');
  }, { timeout: 15000 });

  const statusText = await page.evaluate(() => document.getElementById('statusbarEngineText')?.textContent);
  assert.ok(statusText.includes('Online'), `Expected status bar to be Online, got: ${statusText}`);

  const hasSubstrate = await page.evaluate(() => Boolean(window.__harnessSubstrate__));
  assert.equal(hasSubstrate, true, 'Substrate should be loaded by default');

  await browser.close();
});

test('E2E: Tab navigation & panel visibility', async () => {
  const browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });
  const page = await browser.newPage();
  await page.goto(APP_URL, { waitUntil: 'networkidle' });

  // Sign in or dismiss auth overlay to enable workspace interaction
  await page.evaluate(async () => {
    const s = window.__harnessSubstrate__;
    if (s && s.api) {
      await s.api.post('/api/auth/register', {
        username: 'e2e_user_' + Date.now(),
        password: 'Password12345!'
      }).catch(() => {});
    }
    const ov = document.getElementById('authOverlay');
    if (ov) ov.classList.add('hidden');
  });
  await page.waitForTimeout(500);

  // Navigate to Files tab
  const filesTab = page.locator('.nav-tab[data-tab="files"]');
  if (await filesTab.count() > 0) {
    await filesTab.click();
    const panelFiles = page.locator('#panel-files');
    const isFilesActive = await panelFiles.evaluate(el => el.classList.contains('active'));
    assert.equal(isFilesActive, true, 'Files panel should be active after clicking files tab');
  }

  // Navigate to Settings tab / modal
  const settingsTab = page.locator('.nav-tab[data-tab="settings"], #settingsBtn');
  if (await settingsTab.count() > 0) {
    await settingsTab.first().click();
    await page.waitForTimeout(500);
    const settingsModal = page.locator('#settingsModal, #settingsOverlay');
    if (await settingsModal.count() > 0) {
      const visible = await settingsModal.first().isVisible();
      assert.ok(visible, 'Settings overlay/modal should open');
      // Press Escape to dismiss
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
    }
  }

  // Return to Chat tab
  const chatTab = page.locator('.nav-tab[data-tab="chat"]');
  if (await chatTab.count() > 0) {
    await chatTab.click();
    const panelChat = page.locator('#panel-chat');
    const isChatActive = await panelChat.evaluate(el => el.classList.contains('active'));
    assert.equal(isChatActive, true, 'Chat panel should be active after clicking chat tab');
  }

  await browser.close();
});

test('E2E: Modern Markdown rendering & copy button in live DOM', async () => {
  const browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });
  const page = await browser.newPage();
  await page.goto(APP_URL, { waitUntil: 'networkidle' });

  const renderResult = await page.evaluate(() => {
    const html = window.renderMarkdown('```js\nconsole.log(42);\n```');
    const container = document.createElement('div');
    container.innerHTML = html;
    const hasCopy = Boolean(container.querySelector('.btn-copy-code'));
    const hasPre = Boolean(container.querySelector('pre code.language-js'));
    return { hasCopy, hasPre };
  });

  assert.equal(renderResult.hasCopy, true, 'Code block should render copy button');
  assert.equal(renderResult.hasPre, true, 'Code block should render pre/code tag');

  await browser.close();
});

test('E2E: IndexedDB Event Log persistence across reload', async () => {
  const browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });
  const page = await browser.newPage();
  await page.goto(APP_URL, { waitUntil: 'networkidle' });

  const testId = 'e2e_event_' + Date.now();
  await page.evaluate(async (id) => {
    await window.__harnessSubstrate__.recordEvent('events', {
      id,
      type: 'e2e_test_event',
      sessionId: 'sess_e2e',
      timestamp: Date.now(),
      payload: { test: true }
    });
  }, testId);

  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);

  const found = await page.evaluate(async (id) => {
    return new Promise(resolve => {
      const req = indexedDB.open('harness_event_log');
      req.onsuccess = e => {
        const db = e.target.result;
        const tx = db.transaction('events', 'readonly');
        const store = tx.objectStore('events');
        const getReq = store.get(id);
        getReq.onsuccess = () => resolve(Boolean(getReq.result));
        getReq.onerror = () => resolve(false);
      };
      req.onerror = () => resolve(false);
    });
  }, testId);

  assert.equal(found, true, 'Recorded event should persist in IndexedDB across full page reload');

  await browser.close();
});
