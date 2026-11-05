// BrowserController — Playwright-based browser automation for Windows Harness.
//
// Rebuilt from scratch on Playwright for reliable interactions (actionability
// auto-waiting: visible / stable / receives-events / enabled), with a CDP
// session attached for the live preview screencast.
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import { EventEmitter } from 'events';

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];

// DOM capture: interactivity + text summary (same robust extractor as before).
const DOM_CAPTURE_JS = () => {
  const selector =
    'a[href], button, input, textarea, select, details, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="switch"], [role="combobox"], [role="option"], [onclick], [tabindex]:not([tabindex="-1"])';
  const candidateNodes = Array.from(document.querySelectorAll(selector));
  let counter = 1;
  const elements = [];
  for (const node of candidateNodes) {
    const tag = node.tagName.toLowerCase();
    const role = (node.getAttribute('role') || '').toLowerCase();
    const rect = node.getBoundingClientRect();
    const style = window.getComputedStyle(node);
    const isVisible =
      style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      style.opacity !== '0' &&
      rect.width > 0 &&
      rect.height > 0;
    if (!isVisible) continue;
    const inViewport =
      rect.top < (window.innerHeight || document.documentElement.clientHeight) &&
      rect.bottom > 0 &&
      rect.left < (window.innerWidth || document.documentElement.clientWidth) &&
      rect.right > 0;
    const id = counter++;
    node.setAttribute('data-harness-id', String(id));
    const text = (node.innerText || node.textContent || node.value || '').trim().replace(/\s+/g, ' ');
    elements.push({
      id,
      tag,
      type: node.getAttribute('type') || null,
      name: node.getAttribute('name') || null,
      placeholder: node.getAttribute('placeholder') || null,
      ariaLabel: node.getAttribute('aria-label') || null,
      role: role || null,
      text: text.substring(0, 80),
      href: node.getAttribute('href') || null,
      disabled: node.hasAttribute('disabled') || node.disabled === true,
      inViewport,
      x: Math.round(rect.left + rect.width / 2),
      y: Math.round(rect.top + rect.height / 2),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    });
    if (elements.length >= 150) break;
  }
  const bodyText = (document.body ? document.body.innerText : '') || '';
  return {
    scrollY: window.scrollY || window.pageYOffset || 0,
    interactiveElements: elements,
    textSummary: bodyText.replace(/\s+/g, ' ').trim().substring(0, 5000),
  };
};

export class BrowserController extends EventEmitter {
  constructor(workspaceRoot = process.cwd()) {
    super();
    this.workspaceRoot = workspaceRoot;
    this.browser = null;
    this.context = null;
    this.page = null;
    this._cdp = null;
    this._cdpPage = null;
    this.isScreencasting = false;
    this.lastFrameData = null;
    this.viewportWidth = 1280;
    this.viewportHeight = 800;
    this._lastMouse = null;
    this._previousPage = null;
    this.consoleLogs = [];
    this.maxLogs = 200;
    this.latestState = {
      url: 'about:blank',
      title: 'Blank Page',
      scrollY: 0,
      interactiveElements: [],
      textSummary: '',
      screenshotPath: null,
      error: null,
    };
    this._launchPromise = null;
    this._intentionalClose = false;
    this._writeChain = Promise.resolve();
    this.autoAcceptDialogs = process.env.BROWSER_AUTOACCEPT_DIALOGS === 'true';
    this.disableWebSecurity = process.env.BROWSER_DISABLE_WEB_SECURITY === 'true';
    this.isHeadless = process.env.EDGE_HEADLESS !== 'false';
    // Optional persistent profile directory. When set, the browser runs on a
    // fixed profile (launchPersistentContext) so cookies / login state survive
    // restarts and headless↔visible toggles. When null, an ephemeral in-memory
    // context is used (default, used by tests).
    this.profileDir = null;
  }

  /**
   * Enable a persistent browser profile so logins survive restarts.
   * @param {string|null} dir Absolute path to the profile directory (or null to
   *   return to ephemeral contexts). The directory is created if missing.
   */
  setProfileDir(dir) {
    this.profileDir = dir ? path.resolve(dir) : null;
    if (this.profileDir) fs.mkdirSync(this.profileDir, { recursive: true });
    return { profileDir: this.profileDir };
  }

  setWorkspace(newWs) {
    this.workspaceRoot = newWs;
  }

  setAutoAcceptDialogs(enabled) {
    this.autoAcceptDialogs = !!enabled;
    return { autoAcceptDialogs: this.autoAcceptDialogs };
  }

  setDisableWebSecurity(enabled) {
    this.disableWebSecurity = !!enabled;
    return { disableWebSecurity: this.disableWebSecurity };
  }

  findEdgeExecutable() {
    for (const p of EDGE_PATHS) {
      if (fs.existsSync(p)) return p;
    }
    return null;
  }

  _sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  // --- Launch (single-flight) ---

  async ensureBrowser() {
    if (this.browser && this.context) return this.browser;
    if (this._launchPromise) return this._launchPromise;
    const p = this._launch();
    this._launchPromise = p;
    try {
      return await p;
    } finally {
      this._launchPromise = null;
    }
  }

  async _launch() {
    const executablePath = this.findEdgeExecutable();
    if (!executablePath) {
      throw new Error('Microsoft Edge or Chrome executable not found. Please install Microsoft Edge on Windows.');
    }

    const launchOpts = {
      headless: this.isHeadless,
      executablePath,
      args: ['--disable-dev-shm-usage'],
    };
    if (this.disableWebSecurity) {
      launchOpts.args.push('--disable-web-security', '--allow-running-insecure-content');
    }

    if (this.profileDir) {
      // Persistent profile: reuse a fixed profile directory so cookies and
      // login state persist across restarts and headless↔visible toggles.
      const ctx = await chromium.launchPersistentContext(this.profileDir, {
        ...launchOpts,
        viewport: { width: this.viewportWidth, height: this.viewportHeight },
        acceptDownloads: true,
      });
      this.context = ctx;
      this.browser = ctx.browser() || null;
      this._persistentLaunch = true;
    } else {
      this.browser = await chromium.launch(launchOpts);
      this.context = await this.browser.newContext({
        viewport: { width: this.viewportWidth, height: this.viewportHeight },
        acceptDownloads: true,
      });
      this._persistentLaunch = false;
    }

    this.browser.on('disconnected', () => {
      const browser = this.browser;
      this.browser = null;
      this.context = null;
      this.page = null;
      this._cdp = null;
      this._cdpPage = null;
      if (!this._intentionalClose && browser && typeof browser.process === 'function') {
        try {
          browser.process()?.kill();
        } catch { /* ignore */ }
      }
      this.emit('browser_closed');
    });

    const pages = this.context.pages();
    this.page = pages.length > 0 ? pages[0] : await this.context.newPage();
    await this._configurePage(this.page);
    return this.browser;
  }

  async ensurePage() {
    await this.ensureBrowser();
    if (!this.page || this.page.isClosed()) {
      const pages = this.context.pages();
      this.page = pages.length > 0 ? pages[0] : await this.context.newPage();
      await this._configurePage(this.page);
    }
    return this.page;
  }

  async _configurePage(page) {
    await page.setViewportSize({ width: this.viewportWidth, height: this.viewportHeight });

    page.on('console', (msg) => {
      const entry = {
        level: msg.type().toUpperCase(),
        message: msg.text(),
        location: msg.location ? { url: msg.location().url } : null,
        timestamp: new Date().toISOString(),
      };
      this.consoleLogs.push(entry);
      if (this.consoleLogs.length > this.maxLogs) this.consoleLogs.shift();
      this.emit('console_log', entry);
    });

    page.on('pageerror', (err) => {
      const entry = { level: 'ERROR', message: err.message, stack: err.stack, timestamp: new Date().toISOString() };
      this.consoleLogs.push(entry);
      this.emit('page_error', entry);
    });

    page.on('dialog', async (dialog) => {
      const entry = {
        level: 'INFO',
        message: `[${this.autoAcceptDialogs ? 'Auto-accepted' : 'Dismissed'} ${dialog.type()}] ${dialog.message()}`,
        timestamp: new Date().toISOString(),
      };
      this.consoleLogs.push(entry);
      this.emit('console_log', entry);
      if (this.autoAcceptDialogs) {
        await dialog.accept().catch(() => dialog.dismiss().catch(() => {}));
      } else {
        await dialog.dismiss().catch(() => {});
      }
    });

    // Track popups so we can hand them to waitForNewTab / approveOAuth.
    page.on('popup', (popupPage) => {
      this.emit('new_tab', popupPage);
    });
  }

  // --- CDP session (linked to a page) for screencast ---

  async _cdpFor(page) {
    if (this._cdp && this._cdpPage === page && !page.isClosed()) return this._cdp;
    if (this._cdp) {
      try {
        await this._cdp.detach();
      } catch { /* ignore */ }
      this._cdp = null;
      this._cdpPage = null;
    }
    try {
      this._cdp = await this.context.newCDPSession(page);
      this._cdpPage = page;
      this._cdp.on('Page.screencastFrame', ({ data, sessionId, metadata }) => {
        this.lastFrameData = data;
        this.emit('screencast_frame', { data, metadata, timestamp: Date.now() });
        if (this._cdp) this._cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
        this.throttledSyncScreenshot(data);
      });
      this._cdp.on('Page.screencastVisibilityChanged', ({ visible }) => {
        this.emit('screencast_visibility', { visible });
      });
    } catch {
      this._cdp = null;
      this._cdpPage = null;
    }
    return this._cdp;
  }

  async startScreencast({ format = 'jpeg', quality = 80, maxWidth = 1280, maxHeight = 800, everyNthFrame = 1 } = {}) {
    this.viewportWidth = Number(maxWidth) || 1280;
    this.viewportHeight = Number(maxHeight) || 800;
    const wasCasting = this.isScreencasting && this._cdp;
    this.isScreencasting = true;
    const page = await this.ensurePage();
    const cdp = await this._cdpFor(page);
    if (cdp) {
      if (wasCasting) await cdp.send('Page.stopScreencast').catch(() => {});
      await cdp
        .send('Page.startScreencast', { format, quality, maxWidth: this.viewportWidth, maxHeight: this.viewportHeight, everyNthFrame })
        .catch((e) => {
          if (!String(e.message).includes('already active')) console.warn('Start screencast error:', e.message);
        });
    }
    return { success: true, isScreencasting: this.isScreencasting, width: this.viewportWidth, height: this.viewportHeight };
  }

  async stopScreencast() {
    this.isScreencasting = false;
    if (this._cdp) await this._cdp.send('Page.stopScreencast').catch(() => {});
    return { success: true, isScreencasting: false };
  }

  throttledSyncScreenshot(base64Data) {
    const now = Date.now();
    if (now - this._lastDiskSync < 1000) return;
    this._lastDiskSync = now;
    try {
      const dir = path.join(this.workspaceRoot, '.harness', 'screenshots');
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      this._serializeWrite(() => fs.promises.writeFile(path.join(dir, 'latest.png'), Buffer.from(base64Data, 'base64')));
    } catch { /* ignore */ }
  }

  _serializeWrite(fn) {
    const prev = this._writeChain || Promise.resolve();
    const next = prev.then(() => fn()).catch(() => {});
    this._writeChain = next.catch(() => {});
    return next;
  }

  // --- URL resolution ---

  resolveTargetUrl(rawUrl) {
    if (!rawUrl) return 'about:blank';
    const url = String(rawUrl).trim();
    if (/^:?\d+$/.test(url)) return `http://localhost:${url.replace(/^:/, '')}`;
    if (url.startsWith('localhost:')) return `http://${url}`;
    if (url.startsWith('https://harness.workspace/ws/')) {
      const sub = url.replace('https://harness.workspace/ws/', '');
      return `file://${path.resolve(this.workspaceRoot, sub).replace(/\\/g, '/')}`;
    }
    if (/^https?:\/\//i.test(url) || /^file:\/\//i.test(url) || url === 'about:blank') return url;
    const localFile = path.resolve(this.workspaceRoot, url);
    if (fs.existsSync(localFile)) return `file://${localFile.replace(/\\/g, '/')}`;
    return `http://${url}`;
  }

  // --- State capture ---

  async captureState(page) {
    page = page || await this.ensurePage();
    try {
      const url = page.url();
      const title = await page.title().catch(() => '');
      const domData = await Promise.race([
        page.evaluate(DOM_CAPTURE_JS),
        this._sleep(5000).then(() => ({ scrollY: 0, interactiveElements: [], textSummary: 'DOM extraction timed out' })),
      ]).catch((e) => ({ scrollY: 0, interactiveElements: [], textSummary: `DOM extraction note: ${e.message}` }));

      let screenshotPath = null;
      try {
        const dir = path.join(this.workspaceRoot, '.harness', 'screenshots');
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        screenshotPath = path.join(dir, 'latest.png');
        const buf = await page.screenshot({ type: 'png' }).catch(() => null);
        if (buf) await this._serializeWrite(() => fs.promises.writeFile(screenshotPath, buf));
      } catch { /* ignore */ }

      this.latestState = { url, title, scrollY: domData.scrollY, interactiveElements: domData.interactiveElements, textSummary: domData.textSummary, screenshotPath, error: null };
      this.emit('state_changed', this.latestState);
      return this.latestState;
    } catch (err) {
      this.latestState.error = err.message;
      return this.latestState;
    }
  }

  formatBrowserState(state) {
    const lines = [];
    lines.push(`URL: ${state.url}`);
    lines.push(`Title: ${state.title || '(No title)'}`);
    lines.push(`Scroll Y: ${state.scrollY}px`);
    if (state.error) lines.push(`Warning/Error: ${state.error}`);
    lines.push('');
    lines.push('=== Interactive Elements ===');
    if (state.interactiveElements && state.interactiveElements.length) {
      for (const e of state.interactiveElements) {
        const flags = [e.disabled ? 'disabled' : '', e.inViewport ? '' : 'offscreen'].filter(Boolean).join(',');
        lines.push(
          `  [${e.id}] <${e.tag}${e.type ? ` type="${e.type}"` : ''}${e.name ? ` name="${e.name}"` : ''}> ` +
            `(${e.x},${e.y}) ${e.width}x${e.height}${flags ? ` [${flags}]` : ''}` +
            (e.text ? ` "${e.text}"` : '') +
            (e.href ? ` -> ${e.href}` : ''),
        );
      }
    } else {
      lines.push('  (none)');
    }
    lines.push('');
    lines.push('=== Text Summary ===');
    lines.push((state.textSummary || '').substring(0, 3000));
    return lines.join('\n');
  }

  // --- Reliability helpers ---

  async _withRetry(fn, { attempts = 3, delayMs = 250 } = {}) {
    let lastErr = null;
    for (let i = 0; i < attempts; i++) {
      try {
        return await fn();
      } catch (err) {
        lastErr = err;
        if (i < attempts - 1) await this._sleep(delayMs);
      }
    }
    throw lastErr;
  }

  /** Back-compat alias for callers/tests using the old retry name. */
  async _retry(fn, opts) {
    return this._withRetry(fn, opts);
  }

  _selectorFor(id) {
    return id !== undefined ? `[data-harness-id="${id}"]` : null;
  }

  async _elementCoordsById(page, id) {
    return page
      .evaluate((tid) => {
        const selector =
          'a[href], button, input, textarea, select, details, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="switch"], [role="combobox"], [role="option"], [onclick], [tabindex]:not([tabindex="-1"])';
        // Fast path: the id attribute may still be attached.
        let node = document.querySelector(`[data-harness-id="${tid}"]`);
        // Fallback: SPAs often re-render and strip the attribute. Re-derive the
        // Nth visible interactive element in document order (same ordering capture
        // uses) and compute its *current* coordinates.
        if (!node) {
          const nodes = Array.from(document.querySelectorAll(selector));
          let counter = 0;
          for (const n of nodes) {
            const r = n.getBoundingClientRect();
            const s = window.getComputedStyle(n);
            if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0' || r.width <= 0 || r.height <= 0) continue;
            counter += 1;
            if (counter === Number(tid)) {
              node = n;
              break;
            }
          }
        }
        if (!node) return null;
        const rect = node.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        node.setAttribute('data-harness-id', tid);
        return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
      }, String(id))
      .catch(() => null);
  }

  _humanMousePath(x0, y0, x1, y1, { steps = 22 } = {}) {
    const pts = [];
    const cx = x0 + (x1 - x0) * 0.5;
    const cy = y0 + (y1 - y0) * 0.5;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const mt = 1 - t;
      const x = mt * mt * mt * x0 + 3 * mt * mt * t * cx + 3 * mt * t * t * cx + t * t * t * x1;
      const y = mt * mt * mt * y0 + 3 * mt * mt * t * cy + 3 * mt * t * t * cy + t * t * t * y1;
      pts.push([Math.round(x), Math.round(y)]);
    }
    return pts;
  }

  async humanMouseMove({ x, y, button = 'none', steps = 22, durationMs = 260 } = {}) {
    const page = await this.ensurePage();
    const cx = Math.max(0, Math.min(this.viewportWidth || 1280, Math.round(Number(x) || 0)));
    const cy = Math.max(0, Math.min(this.viewportHeight || 800, Math.round(Number(y) || 0)));
    const start = this._lastMouse || { x: Math.round((this.viewportWidth || 1280) / 2), y: Math.round((this.viewportHeight || 800) / 2) };
    const pts = this._humanMousePath(start.x, start.y, cx, cy, { steps });
    const stepDelay = Math.max(4, Math.round((durationMs || 260) / pts.length));
    for (const [px, py] of pts) {
      await page.mouse.move(px, py).catch(() => {});
      await this._sleep(stepDelay + (Math.random() < 0.3 ? 1 + Math.floor(Math.random() * 4) : 0));
    }
    this._lastMouse = { x: cx, y: cy };
    return { success: true, x: cx, y: cy, steps: pts.length, movedFrom: start };
  }

  async drag({ fromX, fromY, toX, toY, button = 'left', steps = 28, durationMs = 320 } = {}) {
    const page = await this.ensurePage();
    const f = { x: Math.max(0, Math.min(this.viewportWidth || 1280, Math.round(Number(fromX) || 0))), y: Math.max(0, Math.min(this.viewportHeight || 800, Math.round(Number(fromY) || 0))) };
    const t = { x: Math.max(0, Math.min(this.viewportWidth || 1280, Math.round(Number(toX) || 0))), y: Math.max(0, Math.min(this.viewportHeight || 800, Math.round(Number(toY) || 0))) };
    const btn = button === 'right' ? 'right' : button === 'middle' ? 'middle' : 'left';
    await this.humanMouseMove({ x: f.x, y: f.y });
    await page.mouse.down({ button: btn }).catch(() => {});
    await this._sleep(40);
    const pts = this._humanMousePath(f.x, f.y, t.x, t.y, { steps });
    const stepDelay = Math.max(6, Math.round((durationMs || 320) / pts.length));
    for (const [px, py] of pts) {
      await page.mouse.move(px, py).catch(() => {});
      await this._sleep(stepDelay);
    }
    await page.mouse.up({ button: btn }).catch(() => {});
    this._lastMouse = { x: t.x, y: t.y };
    return { success: true, from: f, to: t, button: btn };
  }

  // --- Tool implementations ---

  async navigate(rawUrl) {
    const page = await this.ensurePage();
    const targetUrl = this.resolveTargetUrl(rawUrl);
    let navError = null;
    try {
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await Promise.race([
        page.waitForLoadState('networkidle', { timeout: 2500 }).catch(() => {}),
        this._sleep(1200),
      ]);
    } catch (err) {
      navError = err.message;
      console.warn(`Navigation to ${targetUrl} failed: ${err.message}`);
    }
    const state = await this.captureState(page);
    if (navError) state.error = navError;
    return {
      success: !navError && !!state.url && state.url !== 'about:blank',
      url: state.url,
      title: state.title,
      error: navError || undefined,
      summary: this.formatBrowserState(state),
    };
  }

  async click({ id, selector }) {
    if (id === undefined && !selector) {
      throw new Error('Must provide either "id" (numeric element ID) or "selector" (CSS selector).');
    }
    const page = await this.ensurePage();
    const targetSelector = this._selectorFor(id) || selector;

    await this._withRetry(async () => {
      let loc = targetSelector ? page.locator(targetSelector).first() : null;
      if (!loc) {
        const coords = id !== undefined ? await this._elementCoordsById(page, id) : null;
        if (coords) return await this.clickCoords(coords);
        throw new Error('No selector or element id provided.');
      }
      const count = await loc.count().catch(() => 0);
      if (count === 0) {
        if (id !== undefined) {
          const coords = await this._elementCoordsById(page, id);
          if (coords) return await this.clickCoords(coords);
        }
        throw new Error(`Element not found with identifier: ${targetSelector}. Run browser_get_dom to inspect available elements.`);
      }
      await loc.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
      await loc.click({ timeout: 5000 });
    });

    await Promise.race([
      page.waitForLoadState('domcontentloaded', { timeout: 3000 }).catch(() => {}),
      this._sleep(700),
    ]);
    await this._sleep(150);

    const state = await this.captureState(page);
    return {
      success: true,
      clicked: targetSelector,
      url: state.url,
      title: state.title,
      summary: this.formatBrowserState(state),
    };
  }

  async clickCoords({ x, y, button = 'left', clickCount = 1 }) {
    const page = await this.ensurePage();
    const clampedX = Math.max(0, Math.min(this.viewportWidth || 1280, Math.round(Number(x) || 0)));
    const clampedY = Math.max(0, Math.min(this.viewportHeight || 800, Math.round(Number(y) || 0)));
    await this._withRetry(async () => {
      await this.humanMouseMove({ x: clampedX, y: clampedY });
      await page.mouse.click(clampedX, clampedY, { button, clickCount: Number(clickCount) || 1 });
    }, { attempts: 3, delayMs: 200 });
    await Promise.race([
      page.waitForLoadState('domcontentloaded', { timeout: 2000 }).catch(() => {}),
      this._sleep(400),
    ]);
    const state = await this.captureState(page);
    return { success: true, x: clampedX, y: clampedY, button, clickCount, url: state.url, title: state.title, summary: this.formatBrowserState(state) };
  }

  async type({ text, id, selector, clear_first = true, press_enter = false }) {
    if (text === undefined) throw new Error('Argument "text" is required for browser_type.');
    if (id === undefined && !selector) throw new Error('Must provide either "id" or "selector" to type into.');
    const page = await this.ensurePage();
    const targetSelector = this._selectorFor(id) || selector;

    await this._withRetry(async () => {
      const loc = page.locator(targetSelector).first();
      const count = await loc.count().catch(() => 0);
      if (count === 0) {
        if (id !== undefined) {
          const coords = await this._elementCoordsById(page, id);
          if (coords) {
            await page.mouse.click(coords.x, coords.y);
            return await this.typeText({ text, pressEnter: press_enter });
          }
        }
        throw new Error(`Element not found with identifier: ${targetSelector}`);
      }
      await loc.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
      if (clear_first) await loc.fill('').catch(() => loc.clear().catch(() => {}));
      await loc.pressSequentially(String(text), { delay: 8 });
    });

    if (press_enter) {
      await page.keyboard.press('Enter');
      await Promise.race([
        page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {}),
        this._sleep(1000),
      ]);
    } else {
      await this._sleep(300);
    }

    const state = await this.captureState(page);
    return { success: true, typed: text, pressedEnter: !!press_enter, target: targetSelector, summary: this.formatBrowserState(state) };
  }

  async typeText({ text, pressEnter = false }) {
    const page = await this.ensurePage();
    await page.keyboard.type(String(text));
    if (pressEnter) {
      await page.keyboard.press('Enter');
      await Promise.race([
        page.waitForLoadState('domcontentloaded', { timeout: 3000 }).catch(() => {}),
        this._sleep(400),
      ]);
    } else {
      await this._sleep(150);
    }
    const state = await this.captureState(page);
    return { success: true, typed: text, pressedEnter: !!pressEnter, summary: this.formatBrowserState(state) };
  }

  async pressKey({ key = 'Enter' }) {
    const page = await this.ensurePage();
    await page.keyboard.press(String(key));
    await this._sleep(200);
    const state = await this.captureState(page);
    return { success: true, key, summary: this.formatBrowserState(state) };
  }

  async keyCombination({ keys }) {
    const page = await this.ensurePage();
    const parts = Array.isArray(keys) ? keys : String(keys).split('+').map((s) => s.trim());
    const keyMap = { control: 'Control', ctrl: 'Control', alt: 'Alt', shift: 'Shift', meta: 'Meta', win: 'Meta', command: 'Meta' };
    const normalized = parts.map((p) => (p.length === 1 ? p : keyMap[p.toLowerCase()] || p));
    await page.keyboard.press(normalized.join('+'));
    await this._sleep(200);
    const state = await this.captureState(page);
    return { success: true, keys: normalized.join('+'), summary: this.formatBrowserState(state) };
  }

  async selectOption({ id, selector, value }) {
    if (id === undefined && !selector) throw new Error('Must provide either "id" or "selector" to select option.');
    const page = await this.ensurePage();
    const targetSelector = this._selectorFor(id) || selector;
    const loc = page.locator(targetSelector).first();
    const count = await loc.count().catch(() => 0);
    if (count === 0) throw new Error(`Select element not found with selector: ${targetSelector}`);
    await loc.selectOption({ value: String(value), label: String(value) }).catch(async () => {
      await loc.selectOption({ label: String(value) });
    });
    await this._sleep(400);
    const state = await this.captureState(page);
    return { success: true, selected: value, target: targetSelector, summary: this.formatBrowserState(state) };
  }

  async scroll({ direction = 'down', amount = 400 }) {
    const page = await this.ensurePage();
    const dist = Math.max(1, Number(amount) || 400);
    const dir = String(direction).toLowerCase();

    await page.evaluate(
      ({ d, px }) => {
        const at = document.elementFromPoint(Math.floor(window.innerWidth / 2), Math.floor(window.innerHeight / 2));
        let node = at && at.nodeType === 1 ? at : null;
        while (node && node !== document.body) {
          const st = getComputedStyle(node);
          const oy = st.overflowY;
          const ox = st.overflowX;
          if (((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && node.scrollHeight > node.clientHeight) ||
              ((ox === 'auto' || ox === 'scroll' || ox === 'overlay') && node.scrollWidth > node.clientWidth)) break;
          node = node.parentElement;
        }
        const target = node || document.scrollingElement || document.documentElement;
        const horizontal = d === 'left' || d === 'right';
        const sign = d === 'up' || d === 'left' ? -1 : 1;
        const delta = sign * px;
        if (horizontal) target.scrollLeft += delta;
        else target.scrollTop += delta;
        return { scrollX: target.scrollLeft, scrollY: target.scrollTop };
      },
      { d: dir, px: dist },
    );

    await this._sleep(250);
    const state = await this.captureState(page);
    return { success: true, direction: dir, amount: dist, scrollY: state.scrollY, summary: this.formatBrowserState(state) };
  }

  async waitFor({ condition = 'selector', value, timeout_ms = 5000 }) {
    if (!value) throw new Error('Argument "value" is required for browser_wait_for.');
    const page = await this.ensurePage();
    const timeout = Math.min(Math.max(Number(timeout_ms) || 5000, 100), 30000);
    const start = Date.now();
    let met = false;
    while (Date.now() - start < timeout) {
      try {
        if (condition === 'selector' || condition === 'text') {
          const loc = page.locator(condition === 'text' ? `text=${value}` : value).first();
          met = (await loc.count().catch(() => 0)) > 0;
        } else if (condition === 'url_contains') {
          met = page.url().includes(value);
        } else {
          met = false;
        }
      } catch {
        met = false;
      }
      if (met) break;
      await this._sleep(250);
    }
    return { success: met, condition, value, waitedMs: Date.now() - start };
  }

  async evalCode({ code }) {
    if (!code) throw new Error('Argument "code" is required for browser_eval.');
    const page = await this.ensurePage();
    try {
      const result = await Promise.race([page.evaluate(code), this._sleep(8000).then(() => 'EVAL_TIMEOUT')]);
      return { success: true, result: typeof result === 'object' ? JSON.stringify(result, null, 2) : String(result) };
    } catch (err) {
      return { success: false, error: `JavaScript Execution Error: ${err.message}` };
    }
  }

  async screenshot() {
    const page = await this.ensurePage();
    const dir = path.join(this.workspaceRoot, '.harness', 'screenshots');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const timestamp = Date.now();
    const filename = `screenshot_${timestamp}.png`;
    const fullPath = path.join(dir, filename);
    await page.screenshot({ path: fullPath, type: 'png' });
    await this._serializeWrite(() => fs.promises.copyFile(fullPath, path.join(dir, 'latest.png')));
    return { success: true, path: fullPath, relativePath: `.harness/screenshots/${filename}`, previewUrl: '/api/browser/preview', base64Length: fs.statSync(fullPath).size };
  }

  async getLogs({ level, source, clear = false } = {}) {
    let logs = [...this.consoleLogs];
    if (level) logs = logs.filter((l) => l.level === String(level).toUpperCase());
    if (source) logs = logs.filter((l) => (l.location?.url || '').includes(source));
    if (clear) this.consoleLogs = [];
    return { success: true, count: logs.length, logs };
  }

  async listTabs() {
    const pages = this.context ? this.context.pages() : [];
    const results = [];
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      let title = '';
      if (!p.isClosed()) {
        try {
          title = (await p.title()).trim();
        } catch (e) {
          title = '';
        }
      } else {
        title = '(closed)';
      }
      results.push({ index: i, url: p.url(), title, active: p === this.page });
    }
    return results;
  }

  async switchTab(index) {
    const pages = this.context ? this.context.pages() : [];
    const target = pages[Number(index)];
    if (!target) throw new Error(`No tab at index ${index}`);
    if (target.isClosed()) throw new Error(`Tab at index ${index} is closed`);
    this._previousPage = this.page;
    this.page = target;
    await this._configurePage(target).catch(() => {});
    await this.captureState(target);
    return { success: true, index: Number(index), url: target.url(), summary: this.formatBrowserState(this.latestState) };
  }

  async closeTab(index) {
    const pages = this.context ? this.context.pages() : [];
    const target = pages[Number(index)];
    if (!target) throw new Error(`No tab at index ${index}`);
    await target.close().catch(() => {});
    const remaining = this.context.pages();
    if (this.page === target || target.isClosed()) {
      this.page = remaining.length ? remaining[remaining.length - 1] : null;
      if (this.page) await this._configurePage(this.page).catch(() => {});
    }
    await this.captureState(this.page || (await this.ensurePage()));
    return { success: true, remaining: remaining.length, summary: this.formatBrowserState(this.latestState) };
  }

  async waitForNewTab({ timeout = 15000, urlContains = '', includeExisting = false } = {}) {
    const context = this.context;
    if (!context) throw new Error('Browser not started');
    const started = Date.now();
    const existing = new Set(context.pages());
    const candidate = (p) => p !== this.page && !p.isClosed() && (!urlContains || p.url().includes(urlContains));
    let found = null;
    if (includeExisting) found = context.pages().find((p) => candidate(p) && !existing.has(p));
    if (!found) {
      found = await context
        .waitForEvent('page', { predicate: (p) => candidate(p), timeout: Math.max(0, timeout - (Date.now() - started)) })
        .catch(() => null);
    }
    if (!found) {
      return { success: false, error: `No new tab/popup appeared within ${timeout}ms`, tabs: await this.listTabs() };
    }
    this._previousPage = this.page;
    this.page = found;
    await this._configurePage(found).catch(() => {});
    const state = await this.captureState(found);
    const pages = context.pages();
    return { success: true, index: pages.indexOf(found), url: state.url, title: state.title, summary: this.formatBrowserState(state) };
  }

  async approveOAuth({ timeout = 20000, allowTextPattern } = {}) {
    const start = Date.now();
    const pattern = allowTextPattern ? new RegExp(allowTextPattern, 'i') : /(allow|authorize|continue|approve|sign in)\b/i;
    let page = this.page;
    while (Date.now() - start < timeout) {
      if (page && !page.isClosed()) {
        try {
          const loc = page.locator(`button, a, input[type="submit"], [role="button"]`).filter({ hasText: pattern });
          const count = await loc.count().catch(() => 0);
          if (count > 0) {
            await loc.first().click({ timeout: 3000 });
            await this._sleep(500);
            return { success: true, clicked: 'allow', url: page.url() };
          }
        } catch { /* retry */ }
      }
      await this._sleep(400);
    }
    return { success: false, error: 'No allow/authorize button found within timeout' };
  }

  async back() {
    const page = await this.ensurePage();
    if (!(await page.goBack({ timeout: 10000 }).catch(() => null))) {
      // No history — stay on current page.
    }
    const state = await this.captureState(page);
    return { success: true, url: state.url, summary: this.formatBrowserState(state) };
  }

  async forward() {
    const page = await this.ensurePage();
    await page.goForward({ timeout: 10000 }).catch(() => null);
    const state = await this.captureState(page);
    return { success: true, url: state.url, summary: this.formatBrowserState(state) };
  }

  async reload() {
    const page = await this.ensurePage();
    await page.reload({ timeout: 30000, waitUntil: 'domcontentloaded' }).catch(() => {});
    await this._sleep(300);
    const state = await this.captureState(page);
    return { success: true, url: state.url, summary: this.formatBrowserState(state) };
  }

  async getUrl() {
    const page = await this.ensurePage();
    return { success: true, url: page.url(), title: await page.title().catch(() => '') };
  }

  async setViewport({ width = 1280, height = 800 }) {
    this.viewportWidth = Math.max(320, Math.min(3840, Math.round(Number(width) || 1280)));
    this.viewportHeight = Math.max(240, Math.min(2160, Math.round(Number(height) || 800)));
    const page = await this.ensurePage();
    await page.setViewportSize({ width: this.viewportWidth, height: this.viewportHeight }).catch(() => {});
    if (this.isScreencasting) await this.startScreencast({ maxWidth: this.viewportWidth, maxHeight: this.viewportHeight });
    return { success: true, width: this.viewportWidth, height: this.viewportHeight };
  }

  async setHeadlessMode(headless = true) {
    if (this.isHeadless === headless && this.browser) return { headless: this.isHeadless };
    this.isHeadless = headless;
    if (this.browser) {
      this._intentionalClose = true;
      if (this._persistentLaunch && this.context) {
        await this.context.close().catch(() => {});
      } else {
        await this.browser.close().catch(() => {});
      }
      this.browser = null;
      this.context = null;
      this.page = null;
      this._cdp = null;
      this._cdpPage = null;
    }
    await this.ensurePage();
    return { headless: this.isHeadless };
  }

  // --- Back-compat / server-side helpers (parity with prior API) ---

  async openNewTab(url) {
    const context = this.context;
    if (!context) throw new Error('Browser not started');
    const page = await context.newPage();
    await this._configurePage(page).catch(() => {});
    if (url && url !== 'about:blank') {
      await page.goto(this.resolveTargetUrl(url), { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    }
    this._previousPage = this.page;
    this.page = page;
    const state = await this.captureState(page);
    return { success: true, url: state.url, title: state.title, summary: this.formatBrowserState(state) };
  }

  async switchToTab(index) {
    return this.switchTab(index);
  }

  async refresh() {
    return this.reload();
  }

  async dispatchMouseEvent({ type = 'click', x = 0, y = 0, button = 'left', clickCount = 1, deltaX = 0, deltaY = 0, modifiers = 0 } = {}) {
    const page = await this.ensurePage();
    const midX = Math.round((this.viewportWidth || 1280) / 2);
    const midY = Math.round((this.viewportHeight || 800) / 2);
    const rawX = type === 'wheel' && x === 0 && y === 0 ? midX : Number(x);
    const rawY = type === 'wheel' && x === 0 && y === 0 ? midY : Number(y);
    const clampedX = Math.max(0, Math.min(this.viewportWidth || 1280, Math.round(Number.isNaN(rawX) ? 0 : rawX)));
    const clampedY = Math.max(0, Math.min(this.viewportHeight || 800, Math.round(Number.isNaN(rawY) ? 0 : rawY)));
    const btn = button === 'right' ? 'right' : button === 'middle' ? 'middle' : 'left';
    if (type === 'click') {
      await this.humanMouseMove({ x: clampedX, y: clampedY });
      await page.mouse.click(clampedX, clampedY, { button: btn, clickCount: Number(clickCount) || 1 });
    } else if (type === 'mousedown' || type === 'mousePressed') {
      await page.mouse.down({ button: btn, clickCount: Number(clickCount) || 1 });
    } else if (type === 'mouseup' || type === 'mouseReleased') {
      await page.mouse.up({ button: btn, clickCount: Number(clickCount) || 1 });
    } else if (type === 'mousemove' || type === 'mouseMoved') {
      await page.mouse.move(clampedX, clampedY);
    } else if (type === 'wheel') {
      await page.mouse.wheel({ deltaX: Number(deltaX) || 0, deltaY: Number(deltaY) || 0 }).catch(async () => {
        await page.evaluate(({ dx, dy }) => window.scrollBy(dx, dy), { dx: Number(deltaX) || 0, dy: Number(deltaY) || 0 });
      });
    }
    return { success: true, x: clampedX, y: clampedY, type, button: btn };
  }

  async dispatchKeyEvent({ key, text, modifiers = 0 } = {}) {
    const page = await this.ensurePage();
    if (text) await page.keyboard.type(String(text));
    else if (key) await page.keyboard.press(String(key));
    return { success: true, key: key || null, text: text || null };
  }

  async pasteText({ text }) {
    if (text === undefined) throw new Error('Text required for pasteText');
    const page = await this.ensurePage();
    await page.keyboard.type(String(text), { delay: 5 });
    await this._sleep(150);
    return { success: true, pasted: text };
  }

  async getSelection() {
    const page = await this.ensurePage();
    const selection = await page.evaluate(() => (window.getSelection ? window.getSelection().toString() : '')).catch(() => '');
    return { success: true, selection };
  }

  async getText({ id, selector }) {
    const page = await this.ensurePage();
    const targetSelector = this._selectorFor(id) || selector;
    if (!targetSelector) throw new Error('Must provide either "id" or "selector".');
    const loc = page.locator(targetSelector).first();
    const count = await loc.count().catch(() => 0);
    if (count === 0) throw new Error(`Element not found with identifier: ${targetSelector}`);
    const text = await loc.innerText().catch(() => '');
    return { success: true, text, selector: targetSelector };
  }

  async getDom() {
    const page = await this.ensurePage();
    const state = await this.captureState(page);
    return { ...state, summary: this.formatBrowserState(state) };
  }

  async close() {
    if (this._cdp) {
      try {
        await this._cdp.detach();
      } catch { /* ignore */ }
      this._cdp = null;
      this._cdpPage = null;
    }
    this.isScreencasting = false;
    this.lastFrameData = null;
    if (this.browser) {
      this._intentionalClose = true;
      if (this._persistentLaunch && this.context) {
        await this.context.close().catch(() => {});
      } else {
        await this.browser.close().catch(() => {});
      }
      this.browser = null;
      this.context = null;
      this.page = null;
    }
  }
}

export const browserController = new BrowserController();
