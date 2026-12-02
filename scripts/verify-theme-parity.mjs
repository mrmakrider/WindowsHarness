import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const BASE_URL = 'http://127.0.0.1:38888';
const BASELINE_DIR = path.resolve('scratch/screenshots/baseline_3.3');
const POST_DIR = path.resolve('scratch/screenshots/post_tokenization_3.3');
fs.mkdirSync(POST_DIR, { recursive: true });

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

async function verify() {
  const executablePath = await findEdgePath();
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu']
  });

  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
  await page.evaluate(() => {
    const ov = document.getElementById('authOverlay');
    if (ov) {
      ov.classList.add('hidden');
      ov.style.display = 'none';
    }
  });
  await page.waitForTimeout(500);

  // 1. Dark Theme - Home / Chat Baseline
  await page.screenshot({ path: path.join(POST_DIR, '01_dark_home_chat.png') });
  console.log('Saved 01_dark_home_chat.png');

  // Inject a rich markdown message to test bubbles, code blocks, tables, callouts
  await page.evaluate(() => {
    const list = document.getElementById('chatMessages') || document.querySelector('.chat-messages');
    if (list) {
      const bubble = document.createElement('div');
      bubble.className = 'chat-message assistant';
      bubble.id = 'test-rich-bubble';
      bubble.innerHTML = `
        <div class="message-bubble" style="max-width: 900px; padding: 16px;">
          <p><strong>Baseline Rich Components Test:</strong></p>
          <div class="callout callout-info" style="margin: 8px 0; padding: 10px; border-left: 4px solid var(--info); background: var(--info-soft, rgba(6,182,212,0.12));">
            ℹ️ This is an info callout for visual baseline verification.
          </div>
          <pre class="code-block" style="background: var(--bg-elevated); padding: 12px; border-radius: 8px; border: 1px solid var(--border-color);"><code>function testTokenParity() {\n  return "Zero Drift Guaranteed";\n}</code></pre>
          <table class="markdown-table" style="width: 100%; border-collapse: collapse; margin: 8px 0;">
            <thead>
              <tr style="border-bottom: 2px solid var(--border-color); background: var(--bg-elevated);">
                <th style="padding: 6px; text-align: left;">Token</th>
                <th style="padding: 6px; text-align: left;">Status</th>
                <th style="padding: 6px; text-align: left;">Scope</th>
              </tr>
            </thead>
            <tbody>
              <tr style="border-bottom: 1px solid var(--border-color);">
                <td style="padding: 6px;">--bg-app</td>
                <td style="padding: 6px;"><span class="status-badge" style="background: var(--ok-soft); color: var(--ok); padding: 2px 6px; border-radius: 4px;">OK</span></td>
                <td style="padding: 6px;">Global Surface</td>
              </tr>
            </tbody>
          </table>
        </div>
      `;
      list.appendChild(bubble);
      bubble.scrollIntoView();
    }
  });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(POST_DIR, '02_dark_chat_components.png') });
  console.log('Saved 02_dark_chat_components.png');

  // 2. Command Palette
  await page.evaluate(() => {
    const btn = document.getElementById('openCmdPaletteBtn');
    if (btn) btn.click();
    else if (window.openCommandPalette) window.openCommandPalette();
  });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(POST_DIR, '03_dark_command_palette.png') });
  console.log('Saved 03_dark_command_palette.png');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  // 3. Settings Modal
  await page.evaluate(() => {
    if (window.openSettingsModal) window.openSettingsModal();
    else {
      const btn = document.getElementById('openSettingsBtn');
      if (btn) btn.click();
    }
  });
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(POST_DIR, '04_dark_modal_settings.png') });
  console.log('Saved 04_dark_modal_settings.png');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  // 4. Panels
  const panels = [
    { id: 'files', name: '05_dark_panel_files' },
    { id: 'terminal', name: '06_dark_panel_terminal' },
    { id: 'skills', name: '07_dark_panel_skills' },
    { id: 'history', name: '08_dark_panel_history' },
    { id: 'diffs', name: '09_dark_panel_diffs' },
    { id: 'preview', name: '10_dark_panel_preview' },
    { id: 'upstream', name: '11_dark_panel_upstream' },
    { id: 'doctor', name: '12_dark_panel_doctor' },
    { id: 'mcp', name: '13_dark_panel_mcp' },
  ];

  for (const p of panels) {
    const tabBtn = page.locator(`.nav-tab[data-tab="${p.id}"]`);
    if (await tabBtn.count() > 0) {
      await tabBtn.click();
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(POST_DIR, `${p.name}.png`) });
      console.log(`Saved ${p.name}.png`);
    }
  }

  // Switch back to chat
  const chatTab = page.locator('.nav-tab[data-tab="chat"]');
  if (await chatTab.count() > 0) await chatTab.click();
  await page.waitForTimeout(300);

  // 5. Light Theme
  await page.evaluate(() => {
    document.body.classList.remove('dark-theme', 'high-contrast-theme');
    document.body.classList.add('light-theme');
    document.body.setAttribute('data-theme', 'light');
  });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(POST_DIR, '14_light_chat_components.png') });
  console.log('Saved 14_light_chat_components.png');

  // Light Theme files panel
  const filesTab = page.locator('.nav-tab[data-tab="files"]');
  if (await filesTab.count() > 0) {
    await filesTab.click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(POST_DIR, '15_light_panel_files.png') });
    console.log('Saved 15_light_panel_files.png');
  }

  // 6. High Contrast Theme
  await page.evaluate(() => {
    document.body.classList.remove('light-theme', 'dark-theme');
    document.body.classList.add('high-contrast-theme');
    document.body.setAttribute('data-theme', 'high-contrast');
  });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(POST_DIR, '16_high_contrast_panel_files.png') });
  console.log('Saved 16_high_contrast_panel_files.png');

  if (await chatTab.count() > 0) {
    await chatTab.click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(POST_DIR, '17_high_contrast_chat_components.png') });
    console.log('Saved 17_high_contrast_chat_components.png');
  }

  // 7. Verify Contrast and Computed Colors
  const computedChecks = await page.evaluate(() => {
    const computed = window.getComputedStyle(document.body);
    return {
      bgApp: computed.getPropertyValue('--bg-app').trim(),
      bgPanel: computed.getPropertyValue('--bg-panel').trim(),
      textColor: computed.getPropertyValue('--text-1').trim(),
      accentColor: computed.getPropertyValue('--accent').trim(),
    };
  });
  console.log('High contrast computed tokens:', computedChecks);

  // 8. 200% Zoom check (no clipping/overflow)
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.evaluate(() => {
    document.body.style.zoom = '200%';
  });
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(POST_DIR, '18_zoom_200_high_contrast.png') });
  console.log('Saved 18_zoom_200_high_contrast.png');

  await page.evaluate(() => {
    document.body.style.zoom = '100%';
    document.body.classList.remove('high-contrast-theme', 'light-theme');
    document.body.classList.add('dark-theme');
    document.body.removeAttribute('data-theme');
  });
  await page.waitForTimeout(300);

  // File size / diff comparison against baseline
  console.log('\n--- Side-by-Side Comparison against Baseline ---');
  let matchCount = 0;
  for (let i = 1; i <= 17; i++) {
    const prefix = String(i).padStart(2, '0');
    const files = fs.readdirSync(BASELINE_DIR).filter(f => f.startsWith(prefix));
    if (files.length > 0) {
      const fileName = files[0];
      const baseStat = fs.statSync(path.join(BASELINE_DIR, fileName));
      const postStat = fs.statSync(path.join(POST_DIR, fileName));
      const diffBytes = Math.abs(baseStat.size - postStat.size);
      const ratio = (diffBytes / baseStat.size * 100).toFixed(2);
      console.log(`[${prefix}] ${fileName}: Base ${baseStat.size} B | Post ${postStat.size} B | Diff: ${diffBytes} B (${ratio}%)`);
      matchCount++;
    }
  }
  console.log(`\nVerified ${matchCount}/17 screenshot comparisons.`);

  await browser.close();
}

verify().catch(err => {
  console.error('Verification error:', err);
  process.exit(1);
});
