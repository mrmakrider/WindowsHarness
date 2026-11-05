import { BrowserController } from './server/browser/browserController.js';
import fs from 'fs';
import path from 'path';

const ctrl = new BrowserController();
const out = {};
try {
  const nav = await ctrl.navigate('http://127.0.0.1:38888/');
  out.navigate = { success: nav.success, url: nav.url, title: nav.title, error: nav.error || null };
  out.interactiveCount = ctrl.latestState.interactiveElements.length;
  out.textHead = ctrl.latestState.textSummary.slice(0, 120);

  // Take a screenshot to confirm rendering pipeline.
  const shot = await ctrl.screenshot();
  out.screenshot = { success: shot.success, exists: fs.existsSync(shot.path), bytes: fs.existsSync(shot.path) ? fs.statSync(shot.path).size : 0 };

  // Try clicking the "Browser" tab if present.
  const tab = ctrl.latestState.interactiveElements.find((e) => /browser/i.test((e.text || '') + (e.ariaLabel || '')));
  if (tab) {
    const clickRes = await ctrl.click({ id: tab.id });
    out.tabClick = { success: clickRes.success, url: clickRes.url, clicked: tab.text };
  } else {
    out.tabClick = { success: false, note: 'browser tab not found in interactive elements' };
  }
} catch (e) {
  out.error = e.stack || e.message;
} finally {
  try {
    await ctrl.close();
  } catch { /* ignore */ }
}
console.log(JSON.stringify(out, null, 2));
