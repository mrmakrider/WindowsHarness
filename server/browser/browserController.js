import puppeteer from 'puppeteer-core';
import fs from 'fs';
import path from 'path';
import { EventEmitter } from 'events';

// Candidate paths for native Microsoft Edge on Microsoft Windows
const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];

export class BrowserController extends EventEmitter {
  constructor(workspaceRoot = process.cwd()) {
    super();
    this.workspaceRoot = workspaceRoot;
    this.browser = null;
    this.page = null;
    this.cdp = null;
    this.isScreencasting = false;
    this.lastFrameData = null;
    this.viewportWidth = 1280;
    this.viewportHeight = 800;
    this._lastDiskSync = 0;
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
    this.isLaunching = false;
    this._writeChain = Promise.resolve();
    this._intentionalClose = false;
    this._launchPromise = null;
    this.autoAcceptDialogs = process.env.BROWSER_AUTOACCEPT_DIALOGS === 'true';
    this.disableWebSecurity = process.env.BROWSER_DISABLE_WEB_SECURITY === 'true';
    this.isHeadless = process.env.EDGE_HEADLESS !== 'false';
  }

  setWorkspace(newWs) {
    this.workspaceRoot = newWs;
  }

  /** Opt in to auto-accepting JS dialogs (default: dismiss/suppress). */
  setAutoAcceptDialogs(enabled) {
    this.autoAcceptDialogs = !!enabled;
    return { autoAcceptDialogs: this.autoAcceptDialogs };
  }

  /** Toggle the global web-security bypass used at launch (default preserves prior behavior). */
  setDisableWebSecurity(enabled) {
    this.disableWebSecurity = !!enabled;
    return { disableWebSecurity: this.disableWebSecurity };
  }

  async setHeadlessMode(headless = true) {
    if (this.isHeadless === headless && this.browser && this.browser.connected) {
      return { headless: this.isHeadless };
    }
    this.isHeadless = headless;
    if (this.browser) {
      try {
        await this.browser.close();
      } catch (e) {}
      this.browser = null;
      this.page = null;
    }
    await this.ensurePage();
    return { headless: this.isHeadless };
  }

  findEdgeExecutable() {
    for (const p of EDGE_PATHS) {
      if (fs.existsSync(p)) return p;
    }
    return null;
  }

  async ensureBrowser() {
    if (
      this.browser &&
      (this.browser.connected || (typeof this.browser.isConnected === 'function' && this.browser.isConnected()))
    ) {
      return this.browser;
    }

    // Single-flight: concurrent callers share one launch.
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

    this.isLaunching = true;
    try {
      const args = [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--disable-features=IsolateOrigins,site-per-process',
      ];

      // Global web-security bypass is OFF by default. Re-enable when you need
      // cross-origin XHR from `file://` workspace pages, via setDisableWebSecurity(true)
      // or env BROWSER_DISABLE_WEB_SECURITY=true.
      if (this.disableWebSecurity) {
        args.push('--disable-web-security', '--allow-running-insecure-content');
      }

      if (!this.isHeadless) {
        // Position visible native Edge window on right side of desktop (side-by-side)
        args.push('--window-position=960,0');
        args.push('--window-size=960,1040');
      } else {
        args.push('--window-size=1280,800');
      }

      this.browser = await puppeteer.launch({
        executablePath,
        headless: this.isHeadless,
        args,
        defaultViewport: this.isHeadless ? { width: 1280, height: 800 } : null,
      });

      this.browser.on('disconnected', () => {
        const browser = this.browser;
        this.browser = null;
        this.page = null;
        this.cdp = null;
        // Best-effort cleanup of lingering render/GPU processes on unexpected loss.
        if (!this._intentionalClose && browser && typeof browser.process === 'function') {
          try {
            browser.process()?.kill();
          } catch { /* ignore */ }
        }
        this.emit('browser_closed');
      });

      return this.browser;
    } finally {
      this.isLaunching = false;
    }
  }

  async ensurePage() {
    const browser = await this.ensureBrowser();
    if (this.page && !this.page.isClosed()) {
      return this.page;
    }

    const pages = await browser.pages();
    this.page = pages.length > 0 ? pages[0] : await browser.newPage();
    await this._configurePage(this.page);
    return this.page;
  }

  /**
   * Apply consistent configuration + listeners to a browser page.
   * Used both for the initial tab and for any newly opened tabs.
   * @param {import('puppeteer-core').Page} page
   */
  async _configurePage(page) {
    await page.setViewport({ width: this.viewportWidth || 1280, height: this.viewportHeight || 800 });
    await page.setBypassCSP(true).catch(() => {});

    // Realistic Microsoft Edge on Windows User-Agent
    await page.setUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
    );

    // Realistic headers + bypass webdriver detection
    await page
      .setExtraHTTPHeaders({
        'Accept-Language': 'en-US,en;q=0.9',
        'sec-ch-ua': '"Microsoft Edge";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
        'sec-ch-ua-mobile': '?0',
        'sec-ch-ua-platform': '"Windows"',
      })
      .catch(() => {});

    await page
      .evaluateOnNewDocument(() => {
        Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
        window.chrome = { runtime: {} };
      })
      .catch(() => {});

    // Attach listeners
    page.on('console', msg => {
      const entry = {
        level: msg.type().toUpperCase(),
        message: msg.text(),
        location: msg.location(),
        timestamp: new Date().toISOString(),
      };
      this.consoleLogs.push(entry);
      if (this.consoleLogs.length > this.maxLogs) {
        this.consoleLogs.shift();
      }
      this.emit('console_log', entry);
    });

    page.on('pageerror', err => {
      const entry = {
        level: 'ERROR',
        message: err.message,
        stack: err.stack,
        timestamp: new Date().toISOString(),
      };
      this.consoleLogs.push(entry);
      this.emit('page_error', entry);
    });

    // Handle JavaScript dialogs (alert, confirm, prompt) so the page never hangs.
    // Default: dismiss/suppress (mirrors upstream, avoids blindly confirming destructive
    // prompts). Auto-accept is opt-in via setAutoAcceptDialogs(true) / env
    // BROWSER_AUTOACCEPT_DIALOGS=true.
    page.on('dialog', async dialog => {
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

    return page;
  }

  async ensureCDP() {
    const page = await this.ensurePage();
    if (this.cdp) {
      // A CDP session is bound to the page it was created on. If we switched tabs
      // (and a switch path forgot to null `this.cdp`), drop the stale session so a
      // fresh one is created for the current page.
      if (this.cdp._page && this.cdp._page !== page) {
        const stale = this.cdp;
        this.cdp = null;
        try {
          stale.detach?.();
        } catch { /* ignore */ }
      } else {
        try {
          if (
            this.cdp.connection &&
            (typeof this.cdp.connection.isConnected === 'function' ? this.cdp.connection.isConnected() : true)
          ) {
            return this.cdp;
          }
        } catch (e) {
          this.cdp = null;
        }
      }
    }

    try {
      this.cdp = await page.createCDPSession();
      this.cdp._page = page;

      this.cdp.on('Page.screencastFrame', async ({ data, sessionId, metadata }) => {
        this.lastFrameData = data;
        this.emit('screencast_frame', { data, metadata, timestamp: Date.now() });
        try {
          if (this.cdp) {
            await this.cdp.send('Page.screencastFrameAck', { sessionId });
          }
        } catch (e) {}

        this.throttledSyncScreenshot(data);
      });

      this.cdp.on('Page.screencastVisibilityChanged', ({ visible }) => {
        this.emit('screencast_visibility', { visible });
      });

      if (this.isScreencasting) {
        await this.cdp
          .send('Page.startScreencast', {
            format: 'jpeg',
            quality: 80,
            maxWidth: this.viewportWidth,
            maxHeight: this.viewportHeight,
            everyNthFrame: 1,
          })
          .catch(() => {});
      }

      return this.cdp;
    } catch (err) {
      console.warn('Failed to create CDP session:', err.message);
      this.cdp = null;
      return null;
    }
  }

  async startScreencast({ format = 'jpeg', quality = 80, maxWidth = 1280, maxHeight = 800, everyNthFrame = 1 } = {}) {
    const prevW = this.viewportWidth;
    const prevH = this.viewportHeight;
    this.viewportWidth = Number(maxWidth) || 1280;
    this.viewportHeight = Number(maxHeight) || 800;
    const wasAlreadyScreencasting = this.isScreencasting && this.cdp;
    this.isScreencasting = true;
    const cdp = await this.ensureCDP();
    if (cdp && (!wasAlreadyScreencasting || prevW !== this.viewportWidth || prevH !== this.viewportHeight)) {
      if (wasAlreadyScreencasting) {
        await cdp.send('Page.stopScreencast').catch(() => {});
      }
      await cdp
        .send('Page.startScreencast', {
          format,
          quality,
          maxWidth: this.viewportWidth,
          maxHeight: this.viewportHeight,
          everyNthFrame,
        })
        .catch(err => {
          if (!err.message.includes('already active')) {
            console.warn('Start screencast error:', err.message);
          }
        });
    }
    return {
      success: true,
      isScreencasting: this.isScreencasting,
      width: this.viewportWidth,
      height: this.viewportHeight,
    };
  }

  // Set browser viewport dimensions dynamically
  async setViewport({ width = 1280, height = 800 }) {
    this.viewportWidth = Math.max(320, Math.min(3840, Math.round(Number(width) || 1280)));
    this.viewportHeight = Math.max(240, Math.min(2160, Math.round(Number(height) || 800)));
    const page = await this.ensurePage();
    await page.setViewport({ width: this.viewportWidth, height: this.viewportHeight }).catch(() => {});
    if (this.isScreencasting) {
      await this.startScreencast({ maxWidth: this.viewportWidth, maxHeight: this.viewportHeight });
    }
    this.latestState.viewportWidth = this.viewportWidth;
    this.latestState.viewportHeight = this.viewportHeight;
    return { success: true, width: this.viewportWidth, height: this.viewportHeight };
  }

  async stopScreencast() {
    this.isScreencasting = false;
    if (this.cdp) {
      try {
        await this.cdp.send('Page.stopScreencast');
      } catch (e) {}
    }
    return { success: true, isScreencasting: false };
  }

  _serializeWrite(fn) {
    const prev = this._writeChain || Promise.resolve();
    const next = prev.then(() => fn()).catch(() => {});
    this._writeChain = next.catch(() => {});
    return next;
  }

  throttledSyncScreenshot(base64Data) {
    const now = Date.now();
    if (now - this._lastDiskSync < 1000) return;
    this._lastDiskSync = now;
    try {
      const dir = path.join(this.workspaceRoot, '.harness', 'screenshots');
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const fullPath = path.join(dir, 'latest.png');
      this._serializeWrite(() => fs.promises.writeFile(fullPath, Buffer.from(base64Data, 'base64')));
    } catch (e) {}
  }

  resolveTargetUrl(rawUrl) {
    if (!rawUrl) return 'about:blank';
    let url = rawUrl.trim();

    // Bare port (e.g. "3000" or ":3000")
    if (/^:?\d+$/.test(url)) {
      const port = url.replace(/^:/, '');
      return `http://localhost:${port}`;
    }

    // Localhost shorthand without http
    if (url.startsWith('localhost:')) {
      return `http://${url}`;
    }

    // Harness workspace virtual host -> convert to local file URL
    if (url.startsWith('https://harness.workspace/ws/')) {
      const subPath = url.replace('https://harness.workspace/ws/', '');
      const absPath = path.resolve(this.workspaceRoot, subPath);
      return `file://${absPath.replace(/\\/g, '/')}`;
    }

    // Standard HTTP / HTTPS / file:
    if (/^https?:\/\//i.test(url) || /^file:\/\//i.test(url) || url === 'about:blank') {
      return url;
    }

    // Relative workspace file path
    const localFile = path.resolve(this.workspaceRoot, url);
    if (fs.existsSync(localFile)) {
      return `file://${localFile.replace(/\\/g, '/')}`;
    }

    // Fallback: prepend http://
    return `http://${url}`;
  }

  async captureState(page) {
    try {
      const url = page.url();
      const title = await page.title().catch(() => '');

      // Evaluate interactive DOM elements and text summary
      const domData = await page
        .evaluate(() => {
          const selector =
            'a[href], button, input, textarea, select, details, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="switch"], [role="combobox"], [role="option"], [onclick], [tabindex]:not([tabindex="-1"])';
          const candidateNodes = Array.from(document.querySelectorAll(selector));

          let counter = 1;
          const elements = [];

          for (const node of candidateNodes) {
            const tag = node.tagName.toLowerCase();
            const role = (node.getAttribute('role') || '').toLowerCase();

            // Check visibility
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

            const elementId = counter++;
            node.setAttribute('data-harness-id', String(elementId));

            const text = (node.innerText || node.textContent || node.value || '').trim().replace(/\s+/g, ' ');
            elements.push({
              id: elementId,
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

            if (elements.length >= 150) break; // Token safe limit
          }

          const bodyText = (document.body ? document.body.innerText : '') || '';
          const textSummary = bodyText.replace(/\s+/g, ' ').trim().substring(0, 5000);

          return {
            scrollY: window.scrollY || window.pageYOffset || 0,
            interactiveElements: elements,
            textSummary,
          };
        })
        .catch(e => ({ scrollY: 0, interactiveElements: [], textSummary: `DOM extraction note: ${e.message}` }));

      // Capture screenshot to .harness/screenshots/latest.png
      let screenshotPath = null;
      try {
        const dir = path.join(this.workspaceRoot, '.harness', 'screenshots');
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        screenshotPath = path.join(dir, 'latest.png');
        const buf = await page.screenshot({ type: 'png' }).catch(() => null);
        if (buf) await this._serializeWrite(() => fs.promises.writeFile(screenshotPath, buf));
      } catch (e) {
        // Screenshot capture error
      }

      this.latestState = {
        url,
        title,
        scrollY: domData.scrollY,
        interactiveElements: domData.interactiveElements,
        textSummary: domData.textSummary,
        screenshotPath,
        error: null,
      };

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
    if (state.error) {
      lines.push(`Warning/Error: ${state.error}`);
    }
    lines.push('');

    lines.push('=== Interactive Elements ===');
    if (!state.interactiveElements || state.interactiveElements.length === 0) {
      lines.push('(No interactive elements detected on this page)');
    } else {
      for (const el of state.interactiveElements) {
        const parts = [`[${el.id}] <${el.tag}`];
        if (el.type) parts.push(`type="${el.type}"`);
        if (el.name) parts.push(`name="${el.name}"`);
        if (el.placeholder) parts.push(`placeholder="${el.placeholder}"`);
        if (el.ariaLabel) parts.push(`aria-label="${el.ariaLabel}"`);
        if (el.role) parts.push(`role="${el.role}"`);
        if (el.disabled) parts.push(`disabled`);
        parts.push('>');
        if (el.text) parts.push(` "${el.text}"`);
        if (el.href) parts.push(` -> ${el.href}`);
        if (!el.inViewport) parts.push(` [out-of-viewport]`);
        lines.push(parts.join(''));
      }
    }

    lines.push('');
    lines.push('=== Page Text Summary ===');
    lines.push(state.textSummary || '(Empty page content)');

    return lines.join('\n');
  }

  // --- Tab Management (multi-tab support) ---

  _activePageIndex(pages) {
    return pages.findIndex(p => p === this.page);
  }

  async listTabs() {
    const browser = await this.ensureBrowser();
    const pages = await browser.pages();
    const activeIndex = this._activePageIndex(pages);
    const tabs = await Promise.all(
      pages.map(async (p, i) => ({
        index: i,
        url: p.url(),
        title: await p.title().catch(() => ''),
        active: i === activeIndex,
        closed: p.isClosed(),
      })),
    );
    return { tabs, activeIndex };
  }

  /**
   * Open a new tab (preserving all existing tabs). The new tab becomes the
   * active page so subsequent browser_* tools operate against it. If a URL is
   * given it is navigated to; otherwise an about:blank tab is opened.
   */
  async openNewTab(rawUrl) {
    const browser = await this.ensureBrowser();
    const page = await browser.newPage();
    await this._configurePage(page);
    this.page = page;
    this.cdp = null; // CDP session is per-page; recreate lazily

    let result;
    if (rawUrl) {
      result = await this.navigate(rawUrl);
      result.openedAsTab = true;
      return result;
    }

    const state = await this.captureState(page);
    return { success: true, openedAsTab: true, url: state.url, title: state.title, summary: this.formatBrowserState(state) };
  }

  async switchToTab(index) {
    const browser = await this.ensureBrowser();
    const pages = await browser.pages();
    if (!Number.isInteger(index) || index < 0 || index >= pages.length) {
      throw new Error(`No tab at index ${index} (have ${pages.length}).`);
    }
    // Stop any live screencast on the outgoing page session before switching.
    if (this.cdp) {
      await this.cdp.send('Page.stopScreencast').catch(() => {});
    }
    this.page = pages[index];
    this.cdp = null;
    const state = await this.captureState(this.page);
    return { success: true, index, url: state.url, title: state.title, summary: this.formatBrowserState(state) };
  }

  async closeTab(index) {
    const browser = await this.ensureBrowser();
    const pages = await browser.pages();
    if (!Number.isInteger(index) || index < 0 || index >= pages.length) {
      throw new Error(`No tab at index ${index} (have ${pages.length}).`);
    }
    const target = pages[index];
    const wasActive = target === this.page;
    await target.close().catch(() => {});
    const remaining = await browser.pages();
    if (wasActive) {
      if (remaining.length) {
        this.page = remaining[Math.min(index, remaining.length - 1)];
      } else {
        this.page = await browser.newPage();
        await this._configurePage(this.page);
      }
      this.cdp = null;
    }
    return this.listTabs();
  }

  // --- 15 Browser Tool Implementations ---

  // 1. browser_navigate
  async navigate(rawUrl) {
    const page = await this.ensurePage();
    const targetUrl = this.resolveTargetUrl(rawUrl);
    let navError = null;

    try {
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      // Allow dynamic frameworks and SPAs to settle
      await Promise.race([
        page.waitForNetworkIdle({ idleTime: 500, timeout: 2500 }).catch(() => {}),
        new Promise(r => setTimeout(r, 1200)),
      ]);
    } catch (err) {
      navError = err.message;
      console.warn(`Navigation to ${targetUrl} warn: ${err.message}`);
    }

    const state = await this.captureState(page);
    if (navError) {
      state.error = navError;
    }

    return {
      success: !navError && !!state.url && state.url !== 'about:blank',
      url: state.url,
      title: state.title,
      error: navError || undefined,
      summary: this.formatBrowserState(state),
    };
  }

  async _elementCoordsById(page, id) {
    return page
      .evaluate(targetId => {
        const node = document.querySelector(`[data-harness-id="${targetId}"]`);
        if (!node) return null;
        const r = node.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return null;
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      }, String(id))
      .catch(() => null);
  }

  async _waitForVisible(page, selector, timeoutMs = 4000) {
    if (!selector) return true;
    try {
      await page.waitForSelector(selector, { visible: true, timeout: timeoutMs });
      return true;
    } catch {
      return false;
    }
  }

  /** Bounded retry for transient browser interactions (re-query each attempt). */
  async _retry(fn, { attempts = 3, delayMs = 250 } = {}) {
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

  // 2. browser_click
  async click({ id, selector }) {
    if (id === undefined && !selector) {
      throw new Error('Must provide either "id" (numeric element ID) or "selector" (CSS selector).');
    }

    const page = await this.ensurePage();
    const targetSelector = id !== undefined ? `[data-harness-id="${id}"]` : selector;

    // Retry with fresh element/coordinate lookup each attempt: DOM re-renders and
    // transient overlays are the usual cause of "click did nothing".
    await this._retry(async () => {
      let el = await page.$(targetSelector);
      if (!el && id !== undefined) {
        const coords = await this._elementCoordsById(page, id);
        if (coords) return await this.clickCoords(coords);
      }
      if (!el) {
        throw new Error(
          `Element not found with identifier: ${targetSelector}. Run browser_get_dom to inspect available elements.`,
        );
      }
      await this._waitForVisible(page, targetSelector, 1500);
      await el.scrollIntoView().catch(() => {});
      await el.click();
    });

    // If the click started a navigation, wait for it; otherwise settle quickly.
    // (Do NOT block on waitForNavigation here — that stalls every non-navigating
    //  click for the full timeout, which makes interactions feel dead.)
    await Promise.race([
      page.waitForNavigation({ timeout: 3000, waitUntil: 'domcontentloaded' }).catch(() => {}),
      new Promise(r => setTimeout(r, 700)),
    ]);
    await new Promise(r => setTimeout(r, 150));

    const state = await this.captureState(page);
    return {
      success: true,
      clicked: targetSelector,
      url: state.url,
      title: state.title,
      summary: this.formatBrowserState(state),
    };
  }

  // 3. browser_type
  async type({ text, id, selector, clear_first = true, press_enter = false }) {
    if (text === undefined) {
      throw new Error('Argument "text" is required for browser_type.');
    }
    if (id === undefined && !selector) {
      throw new Error('Must provide either "id" or "selector" to type into.');
    }

    const page = await this.ensurePage();
    const targetSelector = id !== undefined ? `[data-harness-id="${id}"]` : selector;

    await this._retry(async () => {
      let el = await page.$(targetSelector);
      if (!el && id !== undefined) {
        const coords = await this._elementCoordsById(page, id);
        if (coords) {
          await page.mouse.click(coords.x, coords.y);
          return await this.typeText({ text, pressEnter: press_enter });
        }
      }
      if (!el) {
        throw new Error(`Element not found with identifier: ${targetSelector}`);
      }
      await this._waitForVisible(page, targetSelector, 3000);
      await el.scrollIntoView().catch(() => {});
      await el.focus();
    });

    if (clear_first) {
      await page.evaluate(sel => {
        const input = document.querySelector(sel);
        if (!input) return;
        const ctor = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
        const setter = Object.getOwnPropertyDescriptor(ctor.prototype, 'value')?.set;
        if (setter) setter.call(input, '');
        else input.value = '';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }, targetSelector);
    }

    await page.keyboard.type(String(text));

    if (press_enter) {
      await page.keyboard.press('Enter');
      await Promise.race([
        page.waitForNavigation({ timeout: 5000, waitUntil: 'domcontentloaded' }).catch(() => {}),
        new Promise(r => setTimeout(r, 1000)),
      ]);
    } else {
      await new Promise(r => setTimeout(r, 300));
    }

    const state = await this.captureState(page);
    return {
      success: true,
      typed: text,
      pressedEnter: !!press_enter,
      target: targetSelector,
      summary: this.formatBrowserState(state),
    };
  }

  // 3.1 browser_press_key
  async pressKey({ key = 'Enter' }) {
    const page = await this.ensurePage();
    await page.keyboard.press(key);
    await new Promise(r => setTimeout(r, 500));
    const state = await this.captureState(page);
    return {
      success: true,
      key,
      summary: this.formatBrowserState(state),
    };
  }

  // 4. browser_scroll
  async scroll({ direction = 'down', amount = 400 }) {
    const page = await this.ensurePage();
    const dist = Math.max(1, Number(amount) || 400);
    const dir = String(direction).toLowerCase();

    // Scroll the scrollable element under the viewport center (the element the
    // user is looking at), falling back to the document scroller. This makes
    // scroll work for inner/virtualized containers, not just the <body>.
    await page.evaluate(
      (d, px) => {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const at = document.elementFromPoint(Math.floor(vw / 2), Math.floor(vh / 2));
        let node = at && at.nodeType === 1 ? at : null;
        while (node && node !== document.body) {
          const st = getComputedStyle(node);
          const oy = st.overflowY;
          const ox = st.overflowX;
          const scrollableY = (oy === 'auto' || oy === 'scroll' || oy === 'overlay') && node.scrollHeight > node.clientHeight;
          const scrollableX = (ox === 'auto' || ox === 'scroll' || ox === 'overlay') && node.scrollWidth > node.clientWidth;
          if (scrollableY || scrollableX) break;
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
      dir,
      dist,
    );

    await new Promise(r => setTimeout(r, 250));
    const state = await this.captureState(page);
    return {
      success: true,
      direction: dir,
      amount: dist,
      scrollY: state.scrollY,
      summary: this.formatBrowserState(state),
    };
  }

  // Low-latency unified mouse event dispatcher (CDP + fallback)
  async dispatchMouseEvent({
    type = 'click',
    x = 0,
    y = 0,
    button = 'left',
    clickCount = 1,
    deltaX = 0,
    deltaY = 0,
    modifiers = 0,
  }) {
    const page = await this.ensurePage();
    const midX = Math.round((this.viewportWidth || 1280) / 2);
    const midY = Math.round((this.viewportHeight || 800) / 2);
    const rawX = type === 'wheel' && x === 0 && y === 0 ? midX : Number(x);
    const rawY = type === 'wheel' && x === 0 && y === 0 ? midY : Number(y);
    const clampedX = Math.max(0, Math.min(this.viewportWidth || 1280, Math.round(isNaN(rawX) ? 0 : rawX)));
    const clampedY = Math.max(0, Math.min(this.viewportHeight || 800, Math.round(isNaN(rawY) ? 0 : rawY)));

    const cdp = await this.ensureCDP();
    const cdpButton = button === 'right' ? 'right' : button === 'middle' ? 'middle' : 'left';

    // Human-like touch: glide the cursor to the target before acting (unless
    // the caller explicitly wants a pure teleport for a wheel event).
    if (type !== 'wheel') {
      await this
        .humanMouseMove({
          x: clampedX,
          y: clampedY,
          button: type === 'mousemove' ? 'none' : cdpButton,
          steps: 16,
          durationMs: 220,
        })
        .catch(() => {});
    }

    if (cdp) {
      try {
        if (type === 'click') {
          await cdp.send('Input.dispatchMouseEvent', {
            type: 'mousePressed',
            x: clampedX,
            y: clampedY,
            button: cdpButton,
            clickCount: Number(clickCount) || 1,
            modifiers: Number(modifiers) || 0,
          });
          await cdp.send('Input.dispatchMouseEvent', {
            type: 'mouseReleased',
            x: clampedX,
            y: clampedY,
            button: cdpButton,
            clickCount: Number(clickCount) || 1,
            modifiers: Number(modifiers) || 0,
          });
        } else if (type === 'mousedown' || type === 'mousePressed') {
          await cdp.send('Input.dispatchMouseEvent', {
            type: 'mousePressed',
            x: clampedX,
            y: clampedY,
            button: cdpButton,
            clickCount: Number(clickCount) || 1,
            modifiers: Number(modifiers) || 0,
          });
        } else if (type === 'mouseup' || type === 'mouseReleased') {
          await cdp.send('Input.dispatchMouseEvent', {
            type: 'mouseReleased',
            x: clampedX,
            y: clampedY,
            button: cdpButton,
            clickCount: Number(clickCount) || 1,
            modifiers: Number(modifiers) || 0,
          });
        } else if (type === 'mousemove' || type === 'mouseMoved') {
          await cdp.send('Input.dispatchMouseEvent', {
            type: 'mouseMoved',
            x: clampedX,
            y: clampedY,
            button: button === 'none' ? 'none' : cdpButton,
            modifiers: Number(modifiers) || 0,
          });
        } else if (type === 'wheel') {
          await cdp.send('Input.dispatchMouseEvent', {
            type: 'mouseWheel',
            x: clampedX,
            y: clampedY,
            deltaX: Number(deltaX) || 0,
            deltaY: Number(deltaY) || 0,
            modifiers: Number(modifiers) || 0,
            pointerType: 'mouse',
          });
        }
        return { success: true, x: clampedX, y: clampedY, type, button: cdpButton };
      } catch (e) {
        console.warn('CDP dispatchMouseEvent error, falling back:', e.message);
      }
    }

    // Fallback using Puppeteer page.mouse or evaluate window.scrollBy
    if (type === 'click') {
      await page.mouse.click(clampedX, clampedY, { button: cdpButton, clickCount: Number(clickCount) || 1 });
    } else if (type === 'mousedown' || type === 'mousePressed') {
      await page.mouse.down({ button: cdpButton, clickCount: Number(clickCount) || 1 });
    } else if (type === 'mouseup' || type === 'mouseReleased') {
      await page.mouse.up({ button: cdpButton, clickCount: Number(clickCount) || 1 });
    } else if (type === 'mousemove' || type === 'mouseMoved') {
      await page.mouse.move(clampedX, clampedY);
    } else if (type === 'wheel') {
      try {
        await page.mouse.wheel({ deltaX: Number(deltaX) || 0, deltaY: Number(deltaY) || 0 });
      } catch (err) {
        await page
          .evaluate((dx, dy) => window.scrollBy(dx, dy), Number(deltaX) || 0, Number(deltaY) || 0)
          .catch(() => {});
      }
    }

    return { success: true, x: clampedX, y: clampedY, type, button: cdpButton };
  }

  // --- Human-like input layer (smooth cursor + OAuth popup helpers) ---

  _sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  // Cubic-bezier cursor path with a small perpendicular bend (anti-robotic).
  _humanMousePath(x0, y0, x1, y1, { steps = 22 } = {}) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy) || 1;
    const bend = len * 0.12 * (Math.random() - 0.5);
    const nx = -dy / len;
    const ny = dx / len;
    const cx1 = x0 + dx * 0.35 + nx * bend;
    const cy1 = y0 + dy * 0.35 + ny * bend;
    const cx2 = x0 + dx * 0.7 + nx * bend * 0.6;
    const cy2 = y0 + dy * 0.7 + ny * bend * 0.6;
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const mt = 1 - t;
      const x = mt * mt * mt * x0 + 3 * mt * mt * t * cx1 + 3 * mt * t * t * cx2 + t * t * t * x1;
      const y = mt * mt * mt * y0 + 3 * mt * mt * t * cy1 + 3 * mt * t * t * cy2 + t * t * t * y1;
      pts.push([Math.round(x), Math.round(y)]);
    }
    return pts;
  }

  // Move the cursor along a smooth, human-like trajectory to a point.
  async humanMouseMove({ x, y, button = 'none', steps = 22, durationMs = 260 } = {}) {
    const page = await this.ensurePage();
    const cx = Math.max(0, Math.min(this.viewportWidth || 1280, Math.round(Number(x) || 0)));
    const cy = Math.max(0, Math.min(this.viewportHeight || 800, Math.round(Number(y) || 0)));
    const start = this._lastMouse || {
      x: Math.round((this.viewportWidth || 1280) / 2),
      y: Math.round((this.viewportHeight || 800) / 2),
    };
    const pts = this._humanMousePath(start.x, start.y, cx, cy, { steps });
    const stepDelay = Math.max(4, Math.round((durationMs || 260) / pts.length));
    const cdp = await this.ensureCDP();
    for (const [px, py] of pts) {
      if (cdp) {
        try {
          await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px, y: py, button, modifiers: 0 });
        } catch { /* ignore */ }
      } else {
        try {
          await page.mouse.move(px, py);
        } catch { /* ignore */ }
      }
      await this._sleep(stepDelay + (Math.random() < 0.3 ? 1 + Math.floor(Math.random() * 4) : 0));
    }
    this._lastMouse = { x: cx, y: cy };
    return { success: true, x: cx, y: cy, steps: pts.length, movedFrom: start };
  }

  // Smooth drag-and-drop: press at the origin, glide with the button held, release.
  async drag({ fromX, fromY, toX, toY, button = 'left', steps = 28, durationMs = 320 } = {}) {
    const page = await this.ensurePage();
    const f = {
      x: Math.max(0, Math.min(this.viewportWidth || 1280, Math.round(Number(fromX) || 0))),
      y: Math.max(0, Math.min(this.viewportHeight || 800, Math.round(Number(fromY) || 0))),
    };
    const t = {
      x: Math.max(0, Math.min(this.viewportWidth || 1280, Math.round(Number(toX) || 0))),
      y: Math.max(0, Math.min(this.viewportHeight || 800, Math.round(Number(toY) || 0))),
    };
    const btn = button === 'right' ? 'right' : button === 'middle' ? 'middle' : 'left';
    const cdp = await this.ensureCDP();

    await this.humanMouseMove({ x: f.x, y: f.y, button: 'none' });

    if (cdp) {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: f.x, y: f.y, button: btn, clickCount: 1, modifiers: 0 }).catch(() => {});
    } else {
      await page.mouse.down({ button: btn }).catch(() => {});
    }
    await this._sleep(40);

    const pts = this._humanMousePath(f.x, f.y, t.x, t.y, { steps });
    const stepDelay = Math.max(6, Math.round((durationMs || 320) / pts.length));
    for (const [px, py] of pts) {
      if (cdp) {
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px, y: py, button: btn, modifiers: 0 }).catch(() => {});
      } else {
        await page.mouse.move(px, py).catch(() => {});
      }
      await this._sleep(stepDelay);
    }

    if (cdp) {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: t.x, y: t.y, button: btn, clickCount: 1, modifiers: 0 }).catch(() => {});
    } else {
      await page.mouse.up({ button: btn }).catch(() => {});
    }

    this._lastMouse = { x: t.x, y: t.y };
    return { success: true, from: f, to: t, button: btn };
  }

  // Wait for an OAuth login popup / newly opened window to appear and switch to it.
  // With includeExisting:true, an already-open non-active page that matches is
  // also accepted (useful when the popup opened before we were called).
  async waitForNewTab({ timeout = 15000, urlContains = '', includeExisting = false } = {}) {
    const started = Date.now();
    const browser = await this.ensureBrowser();
    const baseline = new Set(await browser.pages());
    const candidateFilter = (p) => {
      if (p.isClosed()) return false;
      if (this.page && p === this.page) return false; // skip the active tab
      const u = p.url();
      if (u === 'about:blank') return false;
      return !urlContains || u.includes(urlContains);
    };
    let found = null;
    while (Date.now() - started < timeout) {
      const pages = await browser.pages();
      found = pages.find((p) => candidateFilter(p) && (includeExisting || !baseline.has(p)));
      if (found) break;
      await this._sleep(250);
    }
    if (!found) {
      return { success: false, error: `No new tab/popup appeared within ${timeout}ms`, tabs: await this.listTabs() };
    }
    this._previousPage = this.page;
    this.page = found;
    this.cdp = null;
    const state = await this.captureState(found);
    const pages = await browser.pages();
    return {
      success: true,
      index: pages.indexOf(found),
      url: state.url,
      title: state.title,
      summary: this.formatBrowserState(state),
    };
  }

  // Approve an OAuth consent screen: waits for the popup, finds the
  // "Allow / Authorize / Continue" button and clicks it like a human would.
  // NOTE: never auto-fills password fields — credentials are entered manually.
  async approveOAuth({ timeout = 20000, allowTextPattern } = {}) {
    console.log('[approveOAuth] start');
    const popup = await this.waitForNewTab({ timeout, includeExisting: true });
    console.log('[approveOAuth] popup success=' + popup.success);
    if (!popup.success) return popup;

    const pattern =
      allowTextPattern instanceof RegExp
        ? allowTextPattern
        : allowTextPattern
          ? new RegExp(allowTextPattern, 'i')
          : /(?:allow|authorize|grant|continue|sign\s*in|log\s*in|connect|approve|accept|confirm)/i;

    const dom = await this.getDom();
    console.log('[approveOAuth] getDom els=' + (dom.interactiveElements || []).length);
    const els = dom.interactiveElements || [];
    const candidates = els.filter((e) =>
      pattern.test((e.text || '') + ' ' + (e.ariaLabel || '') + ' ' + (e.href || '')),
    );
    console.log('[approveOAuth] candidates=' + candidates.length);

    if (candidates.length === 0) {
      return {
        success: false,
        step: 'popup_opened',
        popup: popup.url,
        error:
          'No authorization/allow button detected in the OAuth popup. Inspect it with browser_get_dom (or switch to its tab index) and click it manually.',
        interactiveElements: els.map((e) => ({ id: e.id, tag: e.tag, text: e.text })),
      };
    }

    const pick = candidates[0];
    console.log('[approveOAuth] clicking pick id=' + pick.id);
    await this.clickCoords({ x: pick.x, y: pick.y });
    console.log('[approveOAuth] clicked');
    await this._sleep(1200);
    console.log('[approveOAuth] slept');

    let returned = false;
    console.log('[approveOAuth] returnToOrigin start, hasPrev=' + !!this._previousPage);
    if (this._previousPage && !this._previousPage.isClosed()) {
      try {
        console.log('[approveOAuth] getting pages');
        const pages = await (await this.ensureBrowser()).pages();
        const idx = pages.indexOf(this._previousPage);
        console.log('[approveOAuth] idx=' + idx + ' pages=' + pages.length);
        if (idx >= 0) {
          await this.switchToTab(idx);
          returned = true;
          console.log('[approveOAuth] switched back, returned=' + returned);
        }
      } catch (e) {
        console.log('[approveOAuth] returnToOrigin error: ' + e.message);
      }
    }

    return {
      success: true,
      approvedButton: { id: pick.id, tag: pick.tag, text: pick.text.slice(0, 80) },
      url: pick.href || null,
      returnedToOrigin: returned,
    };
  }

  // Low-latency unified keyboard event dispatcher (CDP + fallback)
  async dispatchKeyEvent({
    type = 'keydown',
    key,
    code,
    text,
    keyCode,
    ctrlKey = false,
    shiftKey = false,
    altKey = false,
    metaKey = false,
  }) {
    const page = await this.ensurePage();
    const cdp = await this.ensureCDP();

    if (ctrlKey || metaKey) {
      const lower = (key || '').toLowerCase();
      if (lower === 'a') {
        await page.keyboard.down('Control');
        await page.keyboard.press('a');
        await page.keyboard.up('Control');
        return { success: true, shortcut: 'Ctrl+A' };
      } else if (lower === 'c') {
        await page.keyboard.down('Control');
        await page.keyboard.press('c');
        await page.keyboard.up('Control');
        return { success: true, shortcut: 'Ctrl+C' };
      } else if (lower === 'x') {
        await page.keyboard.down('Control');
        await page.keyboard.press('x');
        await page.keyboard.up('Control');
        return { success: true, shortcut: 'Ctrl+X' };
      } else if (lower === 'v') {
        if (text) {
          await this.pasteText({ text });
          return { success: true, shortcut: 'Ctrl+V', pasted: text };
        } else {
          await page.keyboard.down('Control');
          await page.keyboard.press('v');
          await page.keyboard.up('Control');
          return { success: true, shortcut: 'Ctrl+V' };
        }
      } else if (lower === 'z') {
        await page.keyboard.down('Control');
        await page.keyboard.press('z');
        await page.keyboard.up('Control');
        return { success: true, shortcut: 'Ctrl+Z' };
      } else if (lower === 'y') {
        await page.keyboard.down('Control');
        await page.keyboard.press('y');
        await page.keyboard.up('Control');
        return { success: true, shortcut: 'Ctrl+Y' };
      }
    }

    const specialKeys = [
      'Backspace',
      'Delete',
      'Enter',
      'Tab',
      'Escape',
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
      'ArrowDown',
      'Home',
      'End',
      'PageUp',
      'PageDown',
    ];

    if (specialKeys.includes(key)) {
      await page.keyboard.press(key);
      return { success: true, key };
    }

    if (text || (key && key.length === 1)) {
      const chars = text || key;
      if (cdp) {
        try {
          await cdp.send('Input.insertText', { text: chars });
          return { success: true, typed: chars };
        } catch (e) {}
      }
      await page.keyboard.type(chars);
      return { success: true, typed: chars };
    }

    if (key) {
      await page.keyboard.press(key).catch(() => {});
      return { success: true, key };
    }

    return { success: true };
  }

  // Direct clipboard paste into focused element
  async pasteText({ text }) {
    if (text === undefined || text === null) return { success: false, error: 'No text provided' };
    const page = await this.ensurePage();
    const cdp = await this.ensureCDP();
    if (cdp) {
      try {
        await cdp.send('Input.insertText', { text: String(text) });
        return { success: true, length: text.length };
      } catch (e) {}
    }
    await page.keyboard.type(String(text));
    return { success: true, length: text.length };
  }

  // Get text currently selected inside the page (if any)
  async getSelection() {
    const page = await this.ensurePage();
    try {
      const text = await page.evaluate(() => {
        const sel = window.getSelection();
        return sel && sel.toString && sel.toString() ? sel.toString() : '';
      });
      return { success: true, text: String(text || '').trim() };
    } catch (e) {
      return { success: false, error: e.message, text: '' };
    }
  }

  // 4.1. browser_click_coords (Click exact viewport coordinates)
  async clickCoords({ x, y, button = 'left', clickCount = 1 }) {
    const page = await this.ensurePage();
    const clampedX = Math.max(0, Math.min(this.viewportWidth || 1280, Math.round(Number(x) || 0)));
    const clampedY = Math.max(0, Math.min(this.viewportHeight || 800, Math.round(Number(y) || 0)));

    await this._retry(async () => {
      await this.dispatchMouseEvent({
        type: 'click',
        x: clampedX,
        y: clampedY,
        button,
        clickCount,
      });
    }, { attempts: 3, delayMs: 200 });

    if (!this.isScreencasting) {
      await Promise.race([
        page.waitForNavigation({ timeout: 2000, waitUntil: 'domcontentloaded' }).catch(() => {}),
        new Promise(r => setTimeout(r, 400)),
      ]);
    }

    const state = await this.captureState(page);
    return {
      success: true,
      x: clampedX,
      y: clampedY,
      button,
      clickCount,
      url: state.url,
      title: state.title,
      summary: this.formatBrowserState(state),
    };
  }

  // 4.2. browser_type_text (Direct typing into focused element)
  async typeText({ text, pressEnter = false }) {
    if (text === undefined) throw new Error('Text is required for typeText');
    const page = await this.ensurePage();

    await this.dispatchKeyEvent({ text: String(text) });

    if (pressEnter) {
      await this.dispatchKeyEvent({ key: 'Enter' });
      if (!this.isScreencasting) {
        await Promise.race([
          page.waitForNavigation({ timeout: 3000, waitUntil: 'domcontentloaded' }).catch(() => {}),
          new Promise(r => setTimeout(r, 400)),
        ]);
      }
    } else if (!this.isScreencasting) {
      await new Promise(r => setTimeout(r, 150));
    }

    const state = await this.captureState(page);
    return {
      success: true,
      typed: text,
      pressedEnter: !!pressEnter,
      summary: this.formatBrowserState(state),
    };
  }

  // 4.3. browser_select_option (Select dropdown option)
  async selectOption({ id, selector, value }) {
    if (id === undefined && !selector) {
      throw new Error('Must provide either "id" or "selector" to select option.');
    }
    const page = await this.ensurePage();
    const targetSelector = id !== undefined ? `[data-harness-id="${id}"]` : selector;
    const el = await page.$(targetSelector);
    if (!el) {
      throw new Error(`Select element not found with selector: ${targetSelector}`);
    }
    await el.select(value);
    await new Promise(r => setTimeout(r, 400));
    const state = await this.captureState(page);
    return {
      success: true,
      selected: value,
      target: targetSelector,
      summary: this.formatBrowserState(state),
    };
  }

  // 4.4. browser_key_combination (Keyboard shortcut execution e.g. Control+A, Control+V)
  async keyCombination({ keys }) {
    if (!keys) throw new Error('Argument "keys" is required for keyCombination');
    const page = await this.ensurePage();
    const parts = Array.isArray(keys)
      ? keys
      : String(keys)
          .split('+')
          .map(k => k.trim());

    for (let i = 0; i < parts.length - 1; i++) {
      await page.keyboard.down(parts[i]);
    }
    if (parts.length > 0) {
      await page.keyboard.press(parts[parts.length - 1]);
    }
    for (let i = parts.length - 2; i >= 0; i--) {
      await page.keyboard.up(parts[i]);
    }

    await new Promise(r => setTimeout(r, 300));
    const state = await this.captureState(page);
    return {
      success: true,
      keys: parts.join('+'),
      summary: this.formatBrowserState(state),
    };
  }

  // 5. browser_get_dom
  async getDom() {
    const page = await this.ensurePage();
    const state = await this.captureState(page);
    return {
      success: true,
      url: state.url,
      title: state.title,
      summary: this.formatBrowserState(state),
      interactiveElements: state.interactiveElements,
    };
  }

  // 5.1. browser_get_text (Structured readable text & Markdown extraction)
  async getText({ selector, include_links = true, max_length = 8000 } = {}) {
    const page = await this.ensurePage();
    const result = await page.evaluate(
      ({ sel, links, maxLen }) => {
        let root = null;
        if (sel) {
          root = document.querySelector(sel);
        }
        if (!root) {
          root =
            document.querySelector('main, article, [role="main"], #content, .content, .post, .article, body') ||
            document.body;
        }
        if (!root) return { text: '', title: document.title, url: window.location.href, targetSelector: sel || 'body' };

        function nodeToMarkdown(node) {
          if (!node) return '';
          if (node.nodeType === Node.TEXT_NODE) {
            return node.textContent.replace(/\s+/g, ' ');
          }
          if (node.nodeType !== Node.ELEMENT_NODE) return '';

          const tag = node.tagName.toLowerCase();
          if (['script', 'style', 'noscript', 'svg', 'iframe', 'canvas'].includes(tag)) return '';

          const style = window.getComputedStyle(node);
          if (style.display === 'none' || style.visibility === 'hidden') return '';

          // Table formatting into Markdown
          if (tag === 'table') {
            const rows = Array.from(node.querySelectorAll('tr'));
            if (rows.length === 0) return '';
            const mdRows = [];
            for (let i = 0; i < rows.length; i++) {
              const cells = Array.from(rows[i].querySelectorAll('th, td')).map(c =>
                c.innerText.trim().replace(/\|/g, '\\|').replace(/\s+/g, ' '),
              );
              if (cells.length > 0) {
                mdRows.push(`| ${cells.join(' | ')} |`);
                if (i === 0) {
                  mdRows.push(`| ${cells.map(() => '---').join(' | ')} |`);
                }
              }
            }
            return '\n\n' + mdRows.join('\n') + '\n\n';
          }

          // Headings
          if (/^h[1-6]$/.test(tag)) {
            const level = tag[1];
            const hashes = '#'.repeat(Number(level));
            return `\n\n${hashes} ${node.innerText.trim()}\n\n`;
          }

          // Lists
          if (tag === 'li') {
            return `\n- ${Array.from(node.childNodes).map(nodeToMarkdown).join('').trim()}`;
          }

          // Paragraphs & Blockquotes
          if (tag === 'p') {
            return `\n\n${Array.from(node.childNodes).map(nodeToMarkdown).join('').trim()}\n\n`;
          }
          if (tag === 'blockquote') {
            return `\n\n> ${node.innerText.trim().replace(/\n/g, '\n> ')}\n\n`;
          }

          // Links
          if (tag === 'a' && links) {
            const text = node.innerText.trim();
            const href = node.getAttribute('href');
            if (text && href && !href.startsWith('javascript:')) {
              return `[${text}](${href})`;
            }
          }

          return Array.from(node.childNodes).map(nodeToMarkdown).join('');
        }

        let md = nodeToMarkdown(root);
        md = md
          .replace(/\n{3,}/g, '\n\n')
          .replace(/[ \t]{2,}/g, ' ')
          .trim();
        if (md.length > maxLen) {
          md = md.substring(0, maxLen) + '\n\n... (content truncated, refine with a more specific selector)';
        }

        return {
          text: md,
          title: document.title || '',
          url: window.location.href,
          targetSelector: sel || (root.tagName ? root.tagName.toLowerCase() : 'body'),
        };
      },
      { sel: selector, links: include_links !== false, maxLen: max_length || 8000 },
    );

    return {
      success: true,
      url: result.url,
      title: result.title,
      targetSelector: result.targetSelector,
      length: result.text.length,
      text: result.text,
    };
  }

  // 6. browser_screenshot
  async screenshot() {
    const page = await this.ensurePage();
    const dir = path.join(this.workspaceRoot, '.harness', 'screenshots');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    const timestamp = Date.now();
    const filename = `screenshot_${timestamp}.png`;
    const fullPath = path.join(dir, filename);

    await page.screenshot({ path: fullPath, type: 'png' });
    const buffer = fs.readFileSync(fullPath);
    const base64 = buffer.toString('base64');

    // Also update latest.png (single-writer via serialize queue)
    await this._serializeWrite(() => fs.promises.copyFile(fullPath, path.join(dir, 'latest.png')));

    return {
      success: true,
      path: fullPath,
      relativePath: `.harness/screenshots/${filename}`,
      previewUrl: `/api/browser/preview`,
      base64Length: base64.length,
      imageRef: `data:image/png;base64,${base64.substring(0, 100)}...`,
    };
  }

  // 7. browser_eval
  async evalCode({ code }) {
    if (!code) throw new Error('Argument "code" is required for browser_eval.');
    const page = await this.ensurePage();

    try {
      // First attempt via CDP Runtime.evaluate (DevTools Protocol context, immune to page CSP)
      const cdp = await this.ensureCDP();
      if (cdp) {
        try {
          const evalRes = await cdp.send('Runtime.evaluate', {
            expression: code,
            awaitPromise: true,
            returnByValue: true,
            userGesture: true,
          });
          if (evalRes && !evalRes.exceptionDetails) {
            const val = evalRes.result?.value;
            return {
              success: true,
              result:
                typeof val === 'object' ? JSON.stringify(val, null, 2) : String(val !== undefined ? val : 'undefined'),
            };
          }
        } catch (e) {
          // Fall through to page.evaluate fallback
        }
      }

      const result = await page.evaluate(script => {
        return (0, eval)(script);
      }, code);

      return {
        success: true,
        result: typeof result === 'object' ? JSON.stringify(result, null, 2) : String(result),
      };
    } catch (err) {
      return {
        success: false,
        error: `JavaScript Execution Error: ${err.message}`,
      };
    }
  }

  // 8. browser_get_logs
  async getLogs({ level, source, clear = false } = {}) {
    let logs = [...this.consoleLogs];
    if (level) {
      const lvl = level.toUpperCase();
      logs = logs.filter(l => l.level === lvl);
    }
    if (source) {
      logs = logs.filter(l => (l.location?.url || '').includes(source));
    }
    if (clear) {
      this.consoleLogs = [];
    }

    return {
      success: true,
      count: logs.length,
      logs,
    };
  }

  // 9. browser_wait_for
  async waitFor({ condition = 'selector', value, timeout_ms = 5000 }) {
    if (!value) throw new Error('Argument "value" is required for browser_wait_for.');
    const page = await this.ensurePage();
    const timeout = Math.min(Math.max(Number(timeout_ms) || 5000, 100), 30000);

    const start = Date.now();
    let met = false;

    while (Date.now() - start < timeout) {
      if (condition === 'selector') {
        const el = await page.$(value);
        if (el) {
          met = true;
          break;
        }
      } else if (condition === 'text') {
        const hasText = await page.evaluate(t => document.body && document.body.innerText.includes(t), value);
        if (hasText) {
          met = true;
          break;
        }
      } else if (condition === 'url_contains') {
        if (page.url().includes(value)) {
          met = true;
          break;
        }
      }
      await new Promise(r => setTimeout(r, 200));
    }

    if (!met) {
      return {
        success: false,
        condition,
        value,
        message: `Timed out waiting for condition "${condition}" matching "${value}" after ${timeout}ms.`,
      };
    }

    const state = await this.captureState(page);
    return {
      success: true,
      condition,
      value,
      elapsedMs: Date.now() - start,
      summary: this.formatBrowserState(state),
    };
  }

  // 10. browser_back
  async back() {
    const page = await this.ensurePage();
    await page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await new Promise(r => setTimeout(r, 400));
    const state = await this.captureState(page);
    return {
      success: true,
      url: state.url,
      summary: this.formatBrowserState(state),
    };
  }

  // 11. browser_forward
  async forward() {
    const page = await this.ensurePage();
    await page.goForward({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await new Promise(r => setTimeout(r, 400));
    const state = await this.captureState(page);
    return {
      success: true,
      url: state.url,
      summary: this.formatBrowserState(state),
    };
  }

  // 12. browser_refresh
  async refresh() {
    const page = await this.ensurePage();
    await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await new Promise(r => setTimeout(r, 400));
    const state = await this.captureState(page);
    return {
      success: true,
      url: state.url,
      summary: this.formatBrowserState(state),
    };
  }

  // Fast URL reader
  async getUrl() {
    const page = await this.ensurePage();
    return {
      success: true,
      url: page.url(),
      title: await page.title().catch(() => ''),
    };
  }

  async close() {
    if (this.cdp) {
      try {
        await this.cdp.detach();
      } catch (e) {}
      this.cdp = null;
    }
    this.isScreencasting = false;
    this.lastFrameData = null;
    if (this.browser) {
      this._intentionalClose = true;
      await this.browser.close().catch(() => {});
      this.browser = null;
      this.page = null;
    }
  }
}

export const browserController = new BrowserController();
