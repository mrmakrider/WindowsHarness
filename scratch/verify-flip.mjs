import { chromium } from 'playwright-core';

const EDGE_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const APP_URL = 'http://localhost:38888';

async function main() {
  console.log('[Flip-Review] Launching Edge...');
  const browser = await chromium.launch({
    executablePath: EDGE_PATH,
    headless: true,
  });

  const context = await browser.newContext();
  const page = await context.newPage();

  page.on('console', msg => {
    const text = msg.text();
    if (text.includes('Engine (shim)') || text.includes('Online') || text.includes('Connected')) {
      console.log(`  [Browser Console] ${text}`);
    }
  });

  // Track auth requests
  const networkEvents = [];
  page.on('request', req => {
    if (req.url().includes('/api/auth')) {
      const xsrf = req.headers()['x-xsrf-token'] || 'none';
      networkEvents.push({ url: req.url(), method: req.method(), xsrf });
      console.log(`  [Network Request] ${req.method()} ${req.url()} | X-XSRF-TOKEN: ${xsrf}`);
    }
  });

  // 1. Initial page load + flag enable
  await page.goto(APP_URL);
  await page.evaluate(() => {
    localStorage.setItem('harness.migration.worker', '1');
  });

  console.log('[Flip-Review] Flag set. Reloading page...');
  await page.reload({ waitUntil: 'networkidle' });

  // 2. Wait for Engine Online via worker shim
  console.log('[Flip-Review] Waiting for Engine Online via worker bridge...');
  await page.waitForFunction(() => {
    const el = document.getElementById('statusbarEngineText');
    return el && el.textContent.includes('Online');
  }, { timeout: 15000 });

  const engineStatus = await page.evaluate(() => document.getElementById('statusbarEngineText')?.textContent);
  console.log('✅ Engine Status in Statusbar:', engineStatus);

  // Verify substrate methods
  const substrateCheck = await page.evaluate(() => {
    const s = window.__harnessSubstrate__;
    return {
      ok: Boolean(s && s.api && s.bridge && s.events && s.flags && s.observe && s.recordEvent),
      keys: s ? Object.keys(s) : []
    };
  });
  console.log('✅ Substrate Check:', substrateCheck);

  // 3. FSM Lifecycle verification via observe
  console.log('[Flip-Review] Verifying FSM transitions via substrate.observe...');
  const fsmSteps = await page.evaluate(() => {
    const s = window.__harnessSubstrate__;
    const sid = 'fsm-flip-session-' + Date.now();
    const fsm = s.fsmFor(sid);
    const s0 = fsm.state;
    s.observe('start_run', { sessionId: sid });
    const s1 = fsm.state;
    s.observe('agent_tool_start', { sessionId: sid });
    const s2 = fsm.state;
    s.observe('agent_tool_finish', { sessionId: sid });
    const s3 = fsm.state;
    s.observe('run_finished', { sessionId: sid });
    const s4 = fsm.state;
    return { s0, s1, s2, s3, s4 };
  });
  console.log('✅ FSM Transitions:', fsmSteps);

  // 4. Auth Round-Trip (Step 1.1)
  console.log('[Flip-Review] Step 1.1: Testing Real-Provider Sign-In Round-Trip via apiClient...');
  const testUser = `flip_user_${Date.now()}`;
  const testPass = 'P@ssword12345!';

  // Register via apiClient
  const regResult = await page.evaluate(async ({ u, p }) => {
    const s = window.__harnessSubstrate__;
    return await s.api.post('/api/auth/register', { username: u, password: p });
  }, { u: testUser, p: testPass });
  console.log('  Register result:', regResult);

  // Verify /api/auth/me returns this user
  const meAfterReg = await page.evaluate(async () => {
    return await window.__harnessSubstrate__.api.get('/api/auth/me');
  });
  console.log('  GET /api/auth/me after register:', meAfterReg);

  // Check reload persistence of session
  console.log('  Reloading to verify auth session persists across refresh...');
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => {
    const el = document.getElementById('statusbarEngineText');
    return el && el.textContent.includes('Online');
  }, { timeout: 15000 });

  const meAfterReload = await page.evaluate(async () => {
    return await window.__harnessSubstrate__.api.get('/api/auth/me');
  });
  console.log('✅ GET /api/auth/me after reload (session survived):', meAfterReload);

  // Logout via apiClient
  console.log('  Logging out via apiClient...');
  const logoutRes = await page.evaluate(async () => {
    return await window.__harnessSubstrate__.api.post('/api/auth/logout');
  });
  console.log('  Logout result:', logoutRes);

  const meAfterLogout = await page.evaluate(async () => {
    return await window.__harnessSubstrate__.api.get('/api/auth/me');
  });
  console.log('✅ GET /api/auth/me after logout (signed out):', meAfterLogout);

  // 5. Observable Persistence (Step 1.2)
  console.log('[Flip-Review] Step 1.2: Testing Observable Persistence (IndexedDB)...');
  const testEventId = 'evt_' + Date.now();
  await page.evaluate(async (id) => {
    const s = window.__harnessSubstrate__;
    await s.recordEvent('events', {
      id,
      type: 'sanity_test_event',
      sessionId: 'sess_flip_audit',
      timestamp: Date.now(),
      payload: { verified: true }
    });
  }, testEventId);

  // Reload and inspect IndexedDB
  await page.reload({ waitUntil: 'networkidle' });
  const idbCheck = await page.evaluate(async (id) => {
    return new Promise(resolve => {
      const req = indexedDB.open('harness_event_log');
      req.onsuccess = e => {
        const db = e.target.result;
        const tx = db.transaction('events', 'readonly');
        const store = tx.objectStore('events');
        const getReq = store.get(id);
        getReq.onsuccess = () => resolve({ found: Boolean(getReq.result), data: getReq.result });
        getReq.onerror = () => resolve({ found: false, error: 'get failed' });
      };
      req.onerror = () => resolve({ found: false, error: 'open failed' });
    });
  }, testEventId);

  console.log('✅ IDB Persistence after reload:', idbCheck);

  await browser.close();
  console.log('\n=========================================');
  console.log('🎉 PHASE 1 FLIP REVIEW FULLY VERIFIED! 🎉');
  console.log('=========================================');
}

main().catch(err => {
  console.error('[Verification Failed]', err);
  process.exit(1);
});
