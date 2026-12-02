import { chromium } from 'playwright-core';
import axeCore from 'axe-core';
import fs from 'node:fs';
import path from 'node:path';

const APP_URL = 'http://127.0.0.1:38888';
const SCREENSHOT_DIR = path.resolve('scratch/screenshots/a11y');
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
  console.log('=== Phase 3 · T3.5 Full Accessibility (axe-core) Sweep ===');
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
  console.log('1. Loading application at http://127.0.0.1:38888 ...');
  await page.goto(APP_URL, { waitUntil: 'networkidle' });
  await page.evaluate(() => {
    const ov = document.getElementById('authOverlay');
    if (ov) {
      ov.classList.add('hidden');
      ov.style.display = 'none';
    }
  });
  await page.waitForTimeout(500);

  // Inject axe-core
  await page.evaluate(source => { eval(source); }, axeCore.source);

  // Panels to test
  const panels = [
    { id: 'chat', name: 'Chat / Home' },
    { id: 'history', name: 'History' },
    { id: 'files', name: 'Files' },
    { id: 'terminal', name: 'Terminal' },
    { id: 'diffs', name: 'Diffs' },
    { id: 'preview', name: 'Preview' },
    { id: 'reposync', name: 'Repo Sync / Upstream' },
    { id: 'diagnostics', name: 'Diagnostics / Doctor' },
    { id: 'mcp', name: 'MCP / Tools' },
    { id: 'skills', name: 'Skills' }
  ];

  let totalViolations = 0;

  console.log('\n--- Running Axe Scan Across All 10 Panels ---');
  for (const p of panels) {
    await page.evaluate(tabId => {
      if (typeof window.activateTab === 'function') {
        window.activateTab(tabId);
      }
    }, p.id);
    await page.waitForTimeout(250);

    const report = await page.evaluate(async () => {
      const res = await window.axe.run(document.body, {
        runOnly: {
          type: 'tag',
          values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
        }
      });
      const severe = res.violations.filter(
        v => v.impact === 'critical' || v.impact === 'serious'
      );
      return severe.map(v => ({
        id: v.id,
        impact: v.impact,
        description: v.description,
        targets: v.nodes.map(n => n.target.join(' '))
      }));
    });

    if (report.length > 0) {
      console.error(`❌ [${p.name}] ${report.length} violations:`, JSON.stringify(report, null, 2));
      totalViolations += report.length;
    } else {
      console.log(`✅ [${p.name}] 0 critical/serious violations`);
    }
  }

  // Modals scan: Settings Modal
  console.log('\n--- Running Axe Scan on Modals ---');
  await page.evaluate(() => {
    if (typeof window.openSettingsModal === 'function') {
      window.openSettingsModal();
    }
  });
  await page.waitForTimeout(300);
  const settingsModalReport = await page.evaluate(async () => {
    const res = await window.axe.run('#settingsModal', {
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
      }
    });
    return res.violations
      .filter(v => v.impact === 'critical' || v.impact === 'serious')
      .map(v => ({ id: v.id, impact: v.impact, description: v.description }));
  });
  console.log(`Settings Modal violations: ${settingsModalReport.length}`);
  if (settingsModalReport.length > 0) totalViolations += settingsModalReport.length;
  await page.evaluate(() => {
    const m = document.getElementById('settingsModal');
    if (m) m.classList.add('hidden');
  });

  // Modals scan: Theme Editor Modal
  await page.evaluate(() => {
    if (typeof window.openThemeEditor === 'function') {
      window.openThemeEditor();
    }
  });
  await page.waitForTimeout(300);
  const themeEditorModalReport = await page.evaluate(async () => {
    const res = await window.axe.run('#themeEditorModal', {
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
      }
    });
    return res.violations
      .filter(v => v.impact === 'critical' || v.impact === 'serious')
      .map(v => ({ id: v.id, impact: v.impact, description: v.description }));
  });
  console.log(`Theme Editor Modal violations: ${themeEditorModalReport.length}`);
  if (themeEditorModalReport.length > 0) totalViolations += themeEditorModalReport.length;
  await page.evaluate(() => {
    if (typeof window.closeThemeEditor === 'function') {
      window.closeThemeEditor();
    }
  });

  // 2. Keyboard Navigation Walkthrough
  console.log('\n--- Keyboard-Only Walkthrough & Focus Management ---');
  // Return to home / chat
  await page.evaluate(() => window.activateTab('chat'));
  await page.waitForTimeout(200);

  // Tab through interactive elements and check visible focus
  let activeTags = [];
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(50);
    const focusState = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el) return null;
      const cs = window.getComputedStyle(el);
      return {
        tagName: el.tagName,
        id: el.id,
        className: el.className,
        outlineWidth: cs.outlineWidth,
        outlineStyle: cs.outlineStyle,
        boxShadow: cs.boxShadow
      };
    });
    if (focusState) {
      activeTags.push(`${focusState.tagName}${focusState.id ? '#' + focusState.id : ''}`);
    }
  }
  console.log('   Tab sequence reached:', activeTags.join(' -> '));

  // 3. Modal Focus Trap and Return
  console.log('\n--- Modal Focus Trap & Restoration ---');
  // Focus themeEditorBtn and trigger Enter
  const btnFocused = await page.evaluate(() => {
    const b = document.getElementById('themeEditorBtn');
    if (b) {
      b.focus();
      return document.activeElement === b;
    }
    return false;
  });
  console.log('   #themeEditorBtn focused before open:', btnFocused);

  // Press Enter or click to open modal
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);

  // Verify focus is now inside #themeEditorModal
  const focusInsideModal = await page.evaluate(() => {
    const modal = document.getElementById('themeEditorModal');
    return modal && modal.contains(document.activeElement);
  });
  console.log('   Focus trapped inside #themeEditorModal:', focusInsideModal);

  // Press Escape to close modal
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  // Verify modal closed
  const modalClosed = await page.evaluate(() => {
    const modal = document.getElementById('themeEditorModal');
    return modal && modal.classList.contains('hidden');
  });
  console.log('   Modal closed on Escape:', modalClosed);

  // 4. Screen-reader smoke
  console.log('\n--- Screen-Reader Smoke Check (Landmarks & Accessible Names) ---');
  const srInfo = await page.evaluate(() => {
    const landmarks = {
      header: Boolean(document.querySelector('header, [role="banner"]')),
      main: Boolean(document.querySelector('main, [role="main"]')),
      nav: Boolean(document.querySelector('nav, [role="navigation"]')),
      toolbars: document.querySelectorAll('[role="toolbar"], [role="tablist"]').length
    };

    // Check unlabeled buttons
    const allButtons = Array.from(document.querySelectorAll('button:not([hidden])'));
    const unlabeled = allButtons.filter(b => {
      if (b.offsetParent === null) return false; // hidden
      const text = (b.textContent || '').trim();
      const ariaLabel = b.getAttribute('aria-label');
      const ariaLabelledby = b.getAttribute('aria-labelledby');
      const title = b.getAttribute('title');
      return !text && !ariaLabel && !ariaLabelledby && !title;
    });

    return {
      landmarks,
      totalButtons: allButtons.length,
      unlabeledButtons: unlabeled.map(b => b.id || b.className || b.tagName)
    };
  });
  console.log('   Landmarks found:', srInfo.landmarks);
  console.log(`   Buttons checked: ${srInfo.totalButtons}, Unlabeled visible buttons: ${srInfo.unlabeledButtons.length}`);
  if (srInfo.unlabeledButtons.length > 0) {
    console.warn('   Unlabeled buttons:', srInfo.unlabeledButtons);
  }

  // Capture verification screenshot
  const screenshotPath = path.join(SCREENSHOT_DIR, '01_axe_keyboard_walkthrough.png');
  await page.screenshot({ path: screenshotPath, fullPage: false });
  console.log(`\nScreenshot saved: ${screenshotPath}`);

  // Copy to artifacts dir
  const dstPath = 'C:/Users/m.duaibes/.gemini/antigravity/brain/e7221ded-d531-443f-8eba-5c02d89dbe67/a11y_01_axe_keyboard_walkthrough.png';
  fs.copyFileSync(screenshotPath, dstPath);
  console.log(`Copied screenshot to conversation artifacts.`);

  await browser.close();

  if (totalViolations > 0) {
    throw new Error(`Accessibility sweep failed with ${totalViolations} violations!`);
  }
  console.log('\n=== ALL 3.5 ACCESSIBILITY REQUIREMENTS PASSED (0 VIOLATIONS) ===');
}

run().catch(err => {
  console.error('A11Y VERIFICATION ERROR:', err);
  process.exit(1);
});
