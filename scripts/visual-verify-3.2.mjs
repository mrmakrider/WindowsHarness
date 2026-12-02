import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const EDGE_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const APP_URL = process.env.HARNESS_E2E_URL || 'http://127.0.0.1:38888';
const SCREENSHOT_DIR = 'scratch/screenshots/3.2';

fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

async function run() {
  console.log('Starting Visual Verification for 3.2 CSP Strict Flip...');
  const browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();

  const consoleLogs = [];
  const cspViolations = [];

  page.on('console', msg => {
    const text = msg.text();
    if (msg.type() === 'error' || text.toLowerCase().includes('content security policy') || text.toLowerCase().includes('violates')) {
      consoleLogs.push({ type: msg.type(), text });
    }
  });

  // Track CSP violation events in DOM
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', e => {
      window.__cspViolations.push({
        blockedURI: e.blockedURI,
        violatedDirective: e.violatedDirective,
        originalPolicy: e.originalPolicy,
        sample: e.sample,
      });
    });
  });

  console.log('1. Navigating to', APP_URL);
  const response = await page.goto(APP_URL, { waitUntil: 'networkidle' });
  const cspHeader = response.headers()['content-security-policy'];
  console.log('   Response Content-Security-Policy header:', cspHeader);

  // Dismiss auth overlay if present
  await page.evaluate(() => {
    const ov = document.getElementById('authOverlay');
    if (ov) ov.classList.add('hidden');
  });

  // 2. Load every main panel and capture screenshots
  const panels = [
    { id: 'chat', label: 'Chat' },
    { id: 'files', label: 'Files' },
    { id: 'terminal', label: 'Terminal' },
    { id: 'skills', label: 'Skills' },
    { id: 'history', label: 'History' },
    { id: 'diffs', label: 'Diff' },
    { id: 'preview', label: 'Preview/Browser' },
    { id: 'upstream', label: 'Upstream/Media' },
    { id: 'doctor', label: 'Doctor/Sysinfo' },
    { id: 'mcp', label: 'MCP Manager' },
  ];

  console.log('\n2. Testing navigation and rendering across all 10 panels:');
  for (const p of panels) {
    const tabBtn = page.locator(`.nav-tab[data-tab="${p.id}"]`);
    if (await tabBtn.count() > 0) {
      await tabBtn.click();
      await page.waitForTimeout(400);

      const shotPath = path.join(SCREENSHOT_DIR, `panel_${p.id}.png`);
      await page.screenshot({ path: shotPath });
      console.log(`   ✓ Panel [${p.label}]: rendered, captured: ${shotPath}`);
    } else {
      console.log(`   ⚠ Panel [${p.label}]: nav tab not found directly by selector`);
    }
  }

  // Also test Settings Modal
  const settingsBtn = page.locator('#settingsBtn, .btn-settings, button[title*="Settings"]').first();
  if (await settingsBtn.count() > 0) {
    await settingsBtn.click();
    await page.waitForTimeout(400);
    const shotPath = path.join(SCREENSHOT_DIR, 'panel_settings.png');
    await page.screenshot({ path: shotPath });
    console.log(`   ✓ Panel [Settings Modal]: rendered, captured: ${shotPath}`);
    const closeSettings = page.locator('#settingsCloseBtn, .modal-close').first();
    if (await closeSettings.count() > 0) await closeSettings.click();
  }

  // 3. Test CodeMirror Editor under strict CSP
  console.log('\n3. Testing CodeMirror initialization and editing under strict CSP...');
  const cmResult = await page.evaluate(async () => {
    try {
      if (typeof window.ensureCodeMirrorLoaded === 'function') {
        const loaded = await window.ensureCodeMirrorLoaded();
        if (!loaded) return { ok: false, error: 'ensureCodeMirrorLoaded returned false' };
      }

      if (!window.CodeMirror) {
        return { ok: false, error: 'window.CodeMirror not defined after ensureCodeMirrorLoaded' };
      }

      const container = document.getElementById('filesTab') || document.body;
      const ta = document.createElement('textarea');
      ta.id = 'test-cm-textarea';
      ta.value = 'function verifyStrictCsp() {\n  return "CodeMirror eval works!";\n}';
      container.appendChild(ta);

      const cmInstance = window.CodeMirror.fromTextArea(ta, {
        lineNumbers: true,
        mode: 'javascript',
        theme: 'default'
      });

      cmInstance.setValue('const cspStrictTest = true;\nfunction run() { return 123; }');
      const val = cmInstance.getValue();
      const editorEl = container.querySelector('.CodeMirror');

      return {
        ok: true,
        editorCreated: Boolean(editorEl),
        valueMatches: val.includes('cspStrictTest'),
        value: val
      };
    } catch (e) {
      return { ok: false, error: e.message, stack: e.stack };
    }
  });
  console.log('   CodeMirror test result:', cmResult);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'codemirror_verified.png') });

  // 4. Test Mermaid Diagram rendering under strict CSP
  console.log('\n4. Testing Mermaid rendering under strict CSP...');
  const mermaidResult = await page.evaluate(async () => {
    try {
      if (typeof window.ensureMermaidLoaded === 'function') {
        const loaded = await window.ensureMermaidLoaded();
        if (!loaded) return { ok: false, error: 'ensureMermaidLoaded returned false' };
      }

      if (!window.mermaid) {
        return { ok: false, error: 'window.mermaid not defined after ensureMermaidLoaded' };
      }

      const container = document.getElementById('chatMessages') || document.body;
      const testCard = document.createElement('div');
      testCard.className = 'mermaid-card';
      testCard.innerHTML = `
        <div class="mermaid-card-header"><span class="chart-card-title">Test Diagram</span></div>
        <div class="mermaid-diagram-body">
          <div class="mermaid" id="test-mermaid-block">graph TD\n  A[Strict CSP] --> B[Eval Allowed]\n  B --> C[Mermaid Renders]</div>
        </div>
      `;
      container.appendChild(testCard);

      window.mermaid.initialize({ startOnLoad: false, theme: 'dark', securityLevel: 'loose' });
      await window.mermaid.run({ querySelector: '#test-mermaid-block' });
      const svg = testCard.querySelector('svg');

      return {
        ok: true,
        mermaidAvailable: true,
        renderedSvg: Boolean(svg),
        svgId: svg ? svg.id : null
      };
    } catch (e) {
      return { ok: false, error: e.message, stack: e.stack };
    }
  });
  console.log('   Mermaid test result:', mermaidResult);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'mermaid_verified.png') });

  // 5. Check inline-styled elements
  console.log('\n5. Checking inline-styled elements...');
  const inlineStyleCheck = await page.evaluate(() => {
    const styledEl = document.createElement('div');
    styledEl.id = 'test-inline-styled';
    styledEl.style.color = 'rgb(123, 234, 12)';
    styledEl.style.fontSize = '22px';
    styledEl.innerText = 'Inline style probe';
    document.body.appendChild(styledEl);

    const computed = window.getComputedStyle(styledEl);
    const colorApplied = computed.color === 'rgb(123, 234, 12)';
    const sizeApplied = computed.fontSize === '22px';
    styledEl.remove();

    return { colorApplied, sizeApplied };
  });
  console.log('   Inline style computation result:', inlineStyleCheck);

  // 6. Inspect CSP Violations
  console.log('\n6. Inspecting CSP violations recorded in DOM and console:');
  const violations = await page.evaluate(() => window.__cspViolations || []);
  console.log('   DOM securitypolicyviolation count:', violations.length);
  if (violations.length > 0) {
    console.log('   Violations details:', JSON.stringify(violations, null, 2));
  }

  // Filter console logs for actual inline script violations
  const inlineViolations = consoleLogs.filter(l =>
    l.text.includes('inline script') || l.text.includes('script-src') || l.text.includes('refused to execute')
  );
  console.log('   Inline script/handler console violations:', inlineViolations.length);

  await browser.close();
  console.log('\nVisual verification for 3.2 CSP strict flip complete!');
}

run().catch(err => {
  console.error('3.2 Visual verification failed:', err);
  process.exit(1);
});
