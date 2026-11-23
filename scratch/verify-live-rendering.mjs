import { chromium } from 'playwright-core';

const EDGE_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

async function main() {
  const browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });
  const page = await browser.newPage();
  await page.goto('http://localhost:38888', { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);

  const res = await page.evaluate(() => {
    return {
      hasMarkdownRenderer: Boolean(window.__harnessMarkdownRenderer__),
      hasEscapeHtml: Boolean(window.__harnessEscapeHtml),
      renderedMarkdown: window.renderMarkdown('# Modern Heading\n\n**bold**'),
      escapedText: window.escapeHtml('<script>alert("xss")</script>'),
    };
  });
  console.log('LIVE APP VERIFICATION:', res);
  await browser.close();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
