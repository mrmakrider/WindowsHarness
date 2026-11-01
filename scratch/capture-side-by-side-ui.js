import puppeteer from 'puppeteer-core';
import fs from 'fs';
import path from 'path';

async function captureSideBySideDemo() {
  console.log('📸 Launching Native Edge to capture Side-by-Side UI...');

  const edgePath = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  const browser = await puppeteer.launch({
    executablePath: edgePath,
    headless: true,
    args: ['--no-sandbox', '--window-size=1440,900'],
    defaultViewport: { width: 1440, height: 900 }
  });

  const page = await browser.newPage();
  await page.goto('http://localhost:38888/', { waitUntil: 'networkidle2', timeout: 15000 });
  await new Promise(r => setTimeout(r, 1000));

  console.log('🖱️ Clicking [Side-by-Side] button in the header...');
  await page.click('#toggleSplitViewBtn');
  await new Promise(r => setTimeout(r, 600));

  // Navigate the agent browser to the Ferrari Showroom so it renders live on the right
  await page.evaluate(async () => {
    await fetch('/api/browser/navigate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'index.html' })
    });
    refreshBrowserState();
  });
  await new Promise(r => setTimeout(r, 1200));

  console.log('✍️ Typing in composer to demonstrate live side-by-side workflow...');
  await page.type('#composerInput', 'Inspect the live Ferrari Virtual Showroom, verify Daytona SP3 specs, and submit Atelier reservation');
  await new Promise(r => setTimeout(r, 600));

  const outDir = path.resolve('MakProject', '.harness', 'screenshots');
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'side_by_side_live_demo.png');

  await page.screenshot({ path: outPath, type: 'png' });
  console.log('✅ Captured Side-by-Side Work Window Screenshot to:', outPath);

  // Also copy to latest.png
  fs.copyFileSync(outPath, path.join(outDir, 'latest.png'));

  await browser.close();
  process.exit(0);
}

captureSideBySideDemo().catch(err => {
  console.error('Error capturing side by side demo:', err);
  process.exit(1);
});
