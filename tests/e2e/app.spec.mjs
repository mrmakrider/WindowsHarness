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

test('E2E: Command Palette (Ctrl+K) fuzzy search and action execution', async () => {
  const browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });
  const page = await browser.newPage();
  await page.goto(APP_URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);

  // 1. Open with Ctrl+k
  await page.keyboard.press('Control+k');
  await page.waitForTimeout(400);

  const isOpen = await page.evaluate(() => {
    const modal = document.getElementById('commandPaletteModal');
    return modal && !modal.classList.contains('hidden');
  });
  assert.equal(isOpen, true, 'Command palette modal should be visible after Ctrl+K');

  // 2. Type search query 'diff'
  await page.keyboard.type('diff');
  await page.waitForTimeout(300);

  const searchResults = await page.evaluate(() => {
    const items = Array.from(document.querySelectorAll('#cmdPaletteList .cmd-palette-item'));
    return items.map(el => el.querySelector('.cmd-item-title')?.textContent?.trim() || '');
  });
  assert.ok(searchResults.length > 0, 'Search should return results');
  assert.ok(searchResults.some(t => t.includes('Diffs')), 'Results should include Diffs');

  // 3. Press Enter to execute
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);

  const postState = await page.evaluate(() => {
    const modal = document.getElementById('commandPaletteModal');
    const diffPanel = document.getElementById('panel-diffs');
    return {
      modalClosed: modal && modal.classList.contains('hidden'),
      diffActive: diffPanel && diffPanel.classList.contains('active'),
      hash: window.location.hash,
    };
  });

  assert.equal(postState.modalClosed, true, 'Modal should close after executing command');
  assert.equal(postState.diffActive, true, 'Diffs panel should be active');
  assert.equal(postState.hash, '#/diffs', 'Hash should update to #/diffs');

  await browser.close();
});

test('E2E: Client-side router deep-linking and browser history (back/forward)', async () => {
  const browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });
  const page = await browser.newPage();

  // 1. Cold boot with deep link #/diffs
  await page.goto(`${APP_URL}/#/diffs`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);

  const diffState = await page.evaluate(() => ({
    panelActive: document.getElementById('panel-diffs')?.classList.contains('active'),
    hash: window.location.hash,
  }));
  assert.equal(diffState.panelActive, true, 'Diffs panel should be active on cold boot to #/diffs');
  assert.equal(diffState.hash, '#/diffs');

  // 2. Activate terminal tab
  await page.evaluate(() => window.activateTab('terminal'));
  await page.waitForTimeout(400);

  const termState = await page.evaluate(() => ({
    panelActive: document.getElementById('panel-terminal')?.classList.contains('active'),
    hash: window.location.hash,
  }));
  assert.equal(termState.panelActive, true, 'Terminal panel should be active');
  assert.equal(termState.hash, '#/terminal');

  // 3. Browser Back button
  await page.goBack();
  await page.waitForTimeout(600);

  const backState = await page.evaluate(() => ({
    panelActive: document.getElementById('panel-diffs')?.classList.contains('active'),
    hash: window.location.hash,
  }));
  assert.equal(backState.panelActive, true, 'Diffs panel should be restored after browser back');
  assert.equal(backState.hash, '#/diffs');

  await browser.close();
});

test('E2E: Tool card custom element rendering and copy-output event', async () => {
  const browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });
  const page = await browser.newPage();
  await page.goto(APP_URL, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(customElements.get('tool-card')), null, { timeout: 25000 });

  const cardBehavior = await page.evaluate(async () => {
    const card = document.createElement('tool-card');
    card.setAttribute('name', 'read_file');
    card.setAttribute('status', 'running');
    card.setAttribute('html', '<code>contents of file</code>');
    document.body.appendChild(card);
    await new Promise(r => setTimeout(r, 60));

    const initialStatus = card.querySelector('.chatgpt-tool-status')?.textContent?.trim() || '';

    // Update status to completed
    card.setAttribute('status', 'completed');
    await new Promise(r => setTimeout(r, 60));

    const updatedStatus = card.querySelector('.chatgpt-tool-status')?.textContent?.trim() || '';

    // Listen for copy-output custom event
    let copyDispatched = false;
    let copiedText = '';
    card.addEventListener('copy-output', e => {
      copyDispatched = true;
      copiedText = e.detail?.text || '';
    });

    const copyBtn = card.querySelector('.tool-copy-output');
    if (copyBtn) copyBtn.click();

    card.remove();
    return {
      initialStatus,
      updatedStatus,
      copyDispatched,
      copiedText,
    };
  });

  assert.ok(cardBehavior.initialStatus.includes('running'), 'Initial status should be running');
  assert.ok(cardBehavior.updatedStatus.includes('completed'), 'Updated status should be completed');
  assert.equal(cardBehavior.copyDispatched, true, 'Clicking copy button should emit copy-output event');
  assert.equal(cardBehavior.copiedText, '<code>contents of file</code>');

  await browser.close();
});

test('E2E: Keyboard navigation & ARIA smoke on navigation tabs', async () => {
  const browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });
  const page = await browser.newPage();
  await page.goto(APP_URL, { waitUntil: 'networkidle' });
  await page.waitForSelector('.nav-tab[data-tab]', { state: 'attached', timeout: 20000 });

  const tablistAria = await page.evaluate(() => {
    const tabs = Array.from(document.querySelectorAll('.nav-tab[data-tab]'));
    return {
      hasTabs: tabs.length >= 10,
      allHaveRole: tabs.every(t => t.getAttribute('role') === 'tab'),
      allHaveControls: tabs.every(t => Boolean(t.getAttribute('aria-controls'))),
      hasSelected: tabs.some(t => t.getAttribute('aria-selected') === 'true' || t.classList.contains('active')),
    };
  });

  assert.equal(tablistAria.hasTabs, true, 'Sidebar should contain panel nav tabs');
  assert.equal(tablistAria.allHaveRole, true, 'All panel nav tabs should have role="tab"');
  assert.equal(tablistAria.allHaveControls, true, 'All panel nav tabs should have aria-controls attribute');
  assert.equal(tablistAria.hasSelected, true, 'An active tab should be selected');

  await browser.close();
});
