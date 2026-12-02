import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import axeCore from 'axe-core';

const APP_URL = 'http://127.0.0.1:38888';

test('E2E Accessibility: Zero axe-core critical or serious violations across all 10 panels', async () => {
  const browser = await chromium.launch({
    channel: 'msedge',
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });

  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });

  // Dismiss auth overlay for audit
  await page.evaluate(() => {
    const ov = document.getElementById('authOverlay');
    if (ov) ov.style.display = 'none';
  });

  const tabs = [
    'chat',
    'history',
    'files',
    'terminal',
    'diffs',
    'preview',
    'reposync',
    'diagnostics',
    'mcp',
    'skills',
    'library',
  ];

  for (const tab of tabs) {
    await page.evaluate(t => window.activateTab(t), tab);
    await page.waitForTimeout(150);

    // Inject axe-core if not present
    await page.evaluate(source => {
      if (!window.axe) {
        eval(source);
      }
    }, axeCore.source);

    const report = await page.evaluate(async () => {
      const res = await window.axe.run(document.body, {
        runOnly: {
          type: 'tag',
          values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
        },
      });

      const severe = res.violations.filter(
        v => v.impact === 'critical' || v.impact === 'serious'
      );

      return severe.map(v => ({
        id: v.id,
        impact: v.impact,
        description: v.description,
        targets: v.nodes.map(n => n.target.join(' ')),
      }));
    });

    assert.equal(
      report.length,
      0,
      `Tab "${tab}" has ${report.length} critical/serious accessibility violations: ${JSON.stringify(report)}`
    );
  }

  await context.close();
  await browser.close();
});
