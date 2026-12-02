import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const EDGE_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const APP_URL = process.env.HARNESS_E2E_URL || 'http://127.0.0.1:38888';

let browser = null;

before(async () => {
  browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });
});

after(async () => {
  if (browser) await browser.close();
});

test('E2E: Cold boot, engine online & substrate presence', async () => {
  const context = await browser.newContext();
  const page = await context.newPage();

  await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => {
    const el = document.getElementById('statusbarEngineText');
    return el && el.textContent.includes('Online');
  }, null, { timeout: 15000 });

  const statusText = await page.evaluate(() => document.getElementById('statusbarEngineText')?.textContent);
  assert.ok(statusText.includes('Online'), `Expected status bar to be Online, got: ${statusText}`);

  await page.waitForFunction(() => Boolean(window.__harnessSubstrate__), null, { timeout: 15000 });
  const hasSubstrate = await page.evaluate(() => Boolean(window.__harnessSubstrate__));
  assert.equal(hasSubstrate, true, 'Substrate should be loaded by default');

  await context.close();
});

test('E2E: Tab navigation & panel visibility', async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });

  // Dismiss auth overlay to enable workspace interaction
  await page.evaluate(() => {
    const ov = document.getElementById('authOverlay');
    if (ov) {
      ov.classList.add('hidden');
      ov.style.display = 'none';
    }
  });
  await page.waitForTimeout(300);

  // Navigate to Files tab
  const filesTab = page.locator('.nav-tab[data-tab="files"]');
  if (await filesTab.count() > 0) {
    await filesTab.click();
    await page.waitForSelector('#panel-files.active', { timeout: 5000 });
    const isFilesActive = await page.evaluate(() => document.getElementById('panel-files')?.classList.contains('active'));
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

  await context.close();
});

test('E2E: Modern Markdown rendering & copy button in live DOM', async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });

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

  await context.close();
});

test('E2E: IndexedDB Event Log persistence across reload', async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__harnessSubstrate__), null, { timeout: 10000 });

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

  await context.close();
});

test('E2E: Command Palette (Ctrl+K) fuzzy search and action execution', async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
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

  await context.close();
});

test('E2E: Client-side router deep-linking and browser history (back/forward)', async () => {
  const context = await browser.newContext();
  const page = await context.newPage();

  // 1. Cold boot with deep link #/diffs
  await page.goto(`${APP_URL}/#/diffs`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.getElementById('panel-diffs')?.classList.contains('active'), null, { timeout: 10000 });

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

  await context.close();
});

test('E2E: Tool card custom element rendering and copy-output event', async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });

  // Ensure tool-card custom element is ready
  await page.waitForFunction(() => Boolean(customElements.get('tool-card')), null, { timeout: 10000 });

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

  await context.close();
});

test('E2E: Keyboard navigation & ARIA smoke on navigation tabs', async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.nav-tab[data-tab]', { state: 'attached', timeout: 10000 });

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

  await context.close();
});

test('E2E: Cockpit enhancements (Sidebar Rail, Execution Inspector, Zen Mode, Macros & Library tab)', async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#inspectorToggleBtn', { state: 'attached', timeout: 10000 });
  await page.evaluate(() => {
    const ov = document.getElementById('authOverlay');
    if (ov) {
      ov.classList.add('hidden');
      ov.style.display = 'none';
    }
  });

  // 1. Sidebar Collapse Rail
  await page.click('#sidebarCollapseBtn');
  assert.equal(
    await page.evaluate(() => document.body.classList.contains('sidebar-collapsed')),
    true,
    'Clicking #sidebarCollapseBtn should collapse sidebar rail',
  );
  await page.click('#sidebarCollapseBtn');

  // 2. Execution Inspector Drawer + tabs
  await page.click('#inspectorToggleBtn');
  await page.waitForTimeout(300);
  const inspectorOpen = await page.evaluate(() => {
    const d = document.getElementById('studioInspectorDrawer');
    return Boolean(d && !d.classList.contains('hidden'));
  });
  assert.equal(inspectorOpen, true, 'Execution Inspector drawer should open');

  await page.click('#studioInspectorDrawer [data-inspector-tab="xray"]');
  await page.waitForTimeout(250);
  const xrayHasBar = await page.evaluate(() => Boolean(document.querySelector('#studioInspectorBody .xray-bar')));
  assert.equal(xrayHasBar, true, 'Context X-Ray tab should render stacked segment bar');

  // 3. Prompt Macros Popover + draft counter
  await page.click('#composerMacrosBtn');
  await page.waitForTimeout(150);
  const macroCount = await page.evaluate(() => document.querySelectorAll('#promptTemplatesGrid .composer-macro-chip').length);
  assert.ok(macroCount >= 4, 'Prompt Macros popover should render built-in engineering macros');
  await page.click('#promptTemplatesGrid .composer-macro-chip');
  const draftText = await page.evaluate(() => document.getElementById('composerDraftMetric')?.textContent || '');
  assert.ok(draftText.includes('ch') && draftText.includes('tok'), 'Draft metric should update after inserting macro');

  // 4. Zen / Focus Mode
  await page.click('#zenModeBtn');
  assert.equal(
    await page.evaluate(() => document.body.classList.contains('zen-mode')),
    true,
    'Focus/Zen mode should activate',
  );
  await page.click('#zenExitPill');
  assert.equal(
    await page.evaluate(() => document.body.classList.contains('zen-mode')),
    false,
    'Exit Focus pill should leave Zen mode',
  );

  // 5. Phase 5 Macros WidgetRegistry tag filter + feature flags + Sandbox iframe preview
  await page.click('#studioInspectorDrawer [data-inspector-tab="macros"]');
  await page.waitForTimeout(250);
  await page.click('#studioInspectorDrawer [data-macro-tag="git"]');
  await page.waitForTimeout(150);
  const gitMacroCount = await page.evaluate(() => document.querySelectorAll('#studioInspectorBody .macro-item').length);
  assert.equal(gitMacroCount, 1, 'WidgetRegistry tag filter ("git") should narrow macros to 1 item');

  const phase5Flags = await page.evaluate(() => ({
    cockpit: window.__harnessFeatures?.enabled('cockpit'),
    agentStates: window.__harnessFeatures?.enabled('agentStates'),
    sandboxBridge: Boolean(window.__harnessSandboxBridge),
  }));
  assert.equal(phase5Flags.cockpit, true);
  assert.equal(phase5Flags.agentStates, true);
  assert.equal(phase5Flags.sandboxBridge, true);

  // Verify HTML code fence mounts sandboxed iframe cleanly via sandboxBridge
  await page.evaluate(() => {
    const html = window.renderMarkdown('```html\n<div id="sb-ok">Hello Sandbox</div>\n```');
    const host = document.createElement('div');
    host.id = 'e2e-sb-host';
    host.innerHTML = html;
    document.body.appendChild(host);
  });
  await page.click('#e2e-sb-host [data-action="preview-sandbox-code"]');
  const hasSandboxFrame = await page.evaluate(() => {
    const f = document.querySelector('#e2e-sb-host iframe.sandbox-preview-frame');
    const ok = Boolean(f && f.getAttribute('sandbox') === 'allow-scripts');
    document.getElementById('e2e-sb-host')?.remove();
    return ok;
  });
  assert.equal(hasSandboxFrame, true, 'Clicking Preview on HTML fence should mount sandboxed iframe');

  // 6. Media Library promoted tab (#panel-library) & Lightbox Next/Prev navigation
  await page.click('#tab-library');
  await page.waitForTimeout(200);
  assert.equal(
    await page.evaluate(() => document.getElementById('panel-library')?.classList.contains('active')),
    true,
    'Media Library should render as an active tab panel (#panel-library)',
  );

  // Verify Media Library image navigation (Next/Prev buttons + ArrowRight/ArrowLeft keys)
  const navCheck = await page.evaluate(() => {
    const svg1 = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"></svg>';
    const svg2 = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30"></svg>';
    const svg3 = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"></svg>';
    const items = [
      { src: svg1, fileName: 'photo-1.svg', alt: 'photo-1.svg' },
      { src: svg2, fileName: 'photo-2.svg', alt: 'photo-2.svg' },
      { src: svg3, fileName: 'photo-3.svg', alt: 'photo-3.svg' },
    ];
    window.openImageLightbox(svg1, 'photo-1.svg', { items, index: 0 });
    const initialTitle = document.getElementById('lightboxTitle')?.textContent;
    const initialCounter = document.getElementById('lightboxCounter')?.textContent;
    document.getElementById('lightboxNextBtn')?.click();
    const afterNextTitle = document.getElementById('lightboxTitle')?.textContent;
    const afterNextCounter = document.getElementById('lightboxCounter')?.textContent;
    document.getElementById('lightboxPrevBtn')?.click();
    const afterPrevTitle = document.getElementById('lightboxTitle')?.textContent;
    window.closeImageLightbox();
    return { initialTitle, initialCounter, afterNextTitle, afterNextCounter, afterPrevTitle };
  });
  assert.equal(navCheck.initialTitle, 'photo-1.svg');
  assert.equal(navCheck.initialCounter, '1 / 3');
  assert.equal(navCheck.afterNextTitle, 'photo-2.svg');
  assert.equal(navCheck.afterNextCounter, '2 / 3');
  assert.equal(navCheck.afterPrevTitle, 'photo-1.svg');

  await context.close();
});
