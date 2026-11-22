// cookieImport.js — harvest login cookies from a real Microsoft Edge / Chrome
// profile and inject them into the harness browser context.
//
// Why this works despite App-Bound Encryption (v20):
//   Chrome/Edge since v127 encrypt cookies with App-Bound Encryption, which is
//   bound to the browser executable's identity. Decrypting the on-disk SQLite
//   cookie DB from another process (Node, Python, etc.) therefore fails. The
//   robust approach is to let the browser itself decrypt: we copy the profile's
//   cookie files into a temporary directory, launch the *real* Edge binary on
//   that copy, read cookies over the Playwright/CDP API, then close it. Because
//   it's the genuine Edge process, ABE succeeds transparently.
//
// We then normalize the jar and inject it into the harness's own persistent
// context so the ( user (DeepSeek, ChatGPT, etc.) carries over.

import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFileSync } from 'child_process';
import { normalizeCookies } from '../../chatbridge/src/cookies.js';
export { normalizeCookies };

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];

const CHROME_EDGE_USER_DATA = [
  () => path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Edge', 'User Data'),
  () => path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'User Data'),
];

const PROFILE_DIR_NAMES = ['Default', 'Profile 1', 'Profile 2', 'Profile 3', 'Profile 4'];

export function findEdgeExecutable() {
  for (const p of EDGE_PATHS) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

/** True if a given process name is currently running. */
export function isProcessRunning(name) {
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `Get-Process ${name} -ErrorAction SilentlyContinue | Measure-Object | Select-Object -ExpandProperty Count`,
      ],
      { encoding: 'utf-8' },
    ).trim();
    return Number(out) > 0;
  } catch {
    return false;
  }
}

/** Whether the vendor that owns a store is running (locks its cookie DB). */
export function storeOwnerRunning(store) {
  if (!store || !store.vendor) return false;
  return isProcessRunning(store.vendor === 'chrome' ? 'chrome' : 'msedge');
}

/** Locate existing cookie databases under Edge/Chrome User Data. */
export function findCookieStores() {
  const found = [];
  for (const makeUd of CHROME_EDGE_USER_DATA) {
    const ud = makeUd();
    if (!ud || !fs.existsSync(ud)) continue;
    const localState = path.join(ud, 'Local State');
    for (const profile of PROFILE_DIR_NAMES) {
      const cookies = path.join(ud, profile, 'Network', 'Cookies');
      if (fs.existsSync(cookies)) {
        found.push({
          vendor: path.basename(ud).toLowerCase().includes('chrome') ? 'chrome' : 'edge',
          profile,
          cookiesPath: cookies,
          localStatePath: fs.existsSync(localState) ? localState : null,
          userDataDir: ud,
        });
      }
    }
  }
  return found;
}

/** Copy minimal cookie files from a source profile into a scratch profile dir. */
function stageProfileCopy(store) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-cookie-import-'));
  const netDir = path.join(scratch, 'Default', 'Network');
  fs.mkdirSync(netDir, { recursive: true });
  const srcProfileDir = path.dirname(path.dirname(store.cookiesPath)); // .../Default or .../Profile N
  const srcNetwork = path.dirname(store.cookiesPath);
  const copied = [];

  // Cookie DB (the critical file)
  try {
    fs.copyFileSync(store.cookiesPath, path.join(netDir, 'Cookies'));
    copied.push('Cookies');
  } catch (e) {
    throw new Error(`Could not copy Edge cookie database (is Edge open?). ${e.message}`);
  }
  // Journal if present
  try {
    const j = path.join(srcNetwork, 'Cookies-journal');
    if (fs.existsSync(j)) {
      fs.copyFileSync(j, path.join(netDir, 'Cookies-journal'));
      copied.push('Cookies-journal');
    }
  } catch {
    /* optional */
  }
  // Local State (provides the encryption key material under ABE)
  if (store.localStatePath) {
    try {
      fs.copyFileSync(store.localStatePath, path.join(scratch, 'Local State'));
      copied.push('Local State');
    } catch {
      /* optional */
    }
  }
  return { scratch, copied };
}

/**
 * Harvest cookies from the user's real browser profile.
 * @param {object} opts
 * @param {string[]} [opts.domains] Restrict to these domains (default: all).
 * @param {object} [opts.store] A specific store from findCookieStores().
 * @returns {Promise<{cookies: object[], store: object}>}
 */
export async function harvestCookiesFromProfile({ domains, store } = {}) {
  let stores = findCookieStores();
  if (!stores.length) throw new Error('No Edge/Chrome cookie store found. Log in to a site in your browser first.');
  const exe = findEdgeExecutable();
  if (!exe) throw new Error('Microsoft Edge / Chrome not installed');

  // Prefer an explicit store; otherwise pick the first store whose browser is
  // NOT running (a running browser locks its cookie DB and blocks the copy).
  let target = store || null;
  if (!target) {
    const unlocked = stores.filter(s => !storeOwnerRunning(s));
    target = unlocked[0] || null;
    if (!target) {
      const names = stores.map(s => `${s.vendor} (${s.profile})`).join(', ');
      throw new Error(
        `Your browser (${names}) is currently running and its cookie database is locked. ` +
          'Close Edge/Chrome, then press "Import cookies" again.',
      );
    }
  }

  let scratch = null;
  let attemptTarget = target;
  if (!store) {
    // Try unlocked stores first; fall back to others if a copy is locked.
    const candidates = stores.filter(s => !storeOwnerRunning(s));
    candidates.push(...stores.filter(s => storeOwnerRunning(s)));
    for (const cand of candidates) {
      try {
        scratch = stageProfileCopy(cand).scratch;
        attemptTarget = cand;
        break;
      } catch (e) {
        // EBUSY / locked — skip this store and try the next.
        continue;
      }
    }
    if (!scratch)
      throw new Error(
        'Could not read any browser cookie database (all browsers appear to be running). Close Edge/Chrome and retry.',
      );
  } else {
    scratch = stageProfileCopy(target).scratch;
  }
  const selected = attemptTarget;

  let ctx = null;
  try {
    ctx = await chromium.launchPersistentContext(scratch, {
      headless: true,
      executablePath: exe,
      args: ['--disable-dev-shm-usage'],
      viewport: { width: 1280, height: 800 },
    });
    let cookies = [];
    if (domains && domains.length) {
      // Playwright accepts full URLs or origins; map bare hostnames to origins.
      const targets = domains.map(d => {
        const s = String(d).trim().replace(/\/+$/, '');
        if (/^https?:\/\//i.test(s)) return s;
        return `https://${s}`;
      });
      cookies = await ctx.cookies(targets).catch(() => []);
    } else {
      cookies = await ctx.cookies().catch(() => []);
    }
    const jar = normalizeCookies(cookies);
    return { cookies: jar, store: selected };
  } finally {
    if (ctx) await ctx.close().catch(() => {});
    try {
      fs.rmSync(scratch, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

/**
 * Inject a cookie jar into a running browser context.
 * @param {import('./browserController.js').BrowserController} ctrl
 * @param {Array} jar normalized cookie list (Chrome-shaped)
 */
export async function injectCookiesIntoController(ctrl, jar) {
  if (!ctrl.context) throw new Error('Browser not started');
  const normalized = normalizeCookies(jar);
  if (!normalized.length) return { injected: 0 };
  await ctrl.context.addCookies(normalized);
  return { injected: normalized.length };
}

/** Convenience: harvest + inject in one call. */
export async function importCookiesIntoController(ctrl, { domains, store } = {}) {
  const { cookies } = await harvestCookiesFromProfile({ domains, store });
  return injectCookiesIntoController(ctrl, cookies);
}
