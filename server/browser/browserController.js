// BrowserController — Playwright-based browser automation for Windows Harness.
//
// Rebuilt from scratch on Playwright for reliable interactions (actionability
// auto-waiting: visible / stable / receives-events / enabled), with a CDP
// session attached for the live preview screencast.
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { EventEmitter } from 'events';

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];

const INTERACTIVE_SELECTOR =
  'a[href], button, input, textarea, select, details, summary, label, ' +
  '[role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], ' +
  '[role="radio"], [role="switch"], [role="combobox"], [role="option"], [role="slider"], ' +
  '[role="spinbutton"], [role="treeitem"], [role="gridcell"], [draggable="true"], ' +
  'canvas, [contenteditable="true"], [onclick], [onmousedown], [onmouseenter], [onmouseover], ' +
  '[tabindex]:not([tabindex="-1"])';

// DOM capture: interactivity + text summary (same robust extractor as before).
const DOM_CAPTURE_JS = selectorArg => {
  const selector =
    selectorArg ||
    'a[href], button, input, textarea, select, details, summary, label, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="switch"], [role="combobox"], [role="option"], [role="slider"], [role="spinbutton"], [role="treeitem"], [role="gridcell"], [draggable="true"], canvas, [contenteditable="true"], [onclick], [onmousedown], [onmouseenter], [onmouseover], [tabindex]:not([tabindex="-1"])';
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
      draggable: node.getAttribute('draggable') === 'true',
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
    this.isElevated = false; // elevated permissions (--no-sandbox, relaxed flags)
    // A realistic, full Chrome/Edge user-agent. Playwright's default headless
    // UA contains "HeadlessChrome" and Google's sign-in returns
    // "This browser or app may not be secure" because it does not recognize the
    // automation fingerprint. A normal full UA (no "Headless" token) avoids the
    // block for plain browsing and sign-in flows.
    const ua = process.env.EDGE_USER_AGENT || this._defaultUserAgent();
    this.userAgent = ua;
    this._hasCustomUserAgent = Boolean(process.env.EDGE_USER_AGENT);
    // Optional persistent profile directory. When set, the browser runs on a
    // fixed profile (launchPersistentContext) so cookies / login state survive
    // restarts and headless↔visible toggles. When null, an ephemeral in-memory
    // context is used (default, used by tests).
    this.profileDir = null;
    this.userDataDir = null;
    // Optional proxy for all contexts. Shape: { server, username, password }.
    // Applied at launch; cleared when null.
    this.proxy = null;
    this._proxyRotationCount = 0;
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

  getScreenshotsDir() {
    return this.userDataDir
      ? path.join(this.userDataDir, 'screenshots')
      : path.join(this.workspaceRoot, '.harness', 'screenshots');
  }

  getLatestScreenshotPath() {
    return path.join(this.getScreenshotsDir(), 'latest.png');
  }

  _detectInstalledBrowserVersion(executablePath) {
    if (!executablePath) return null;
    try {
      const appDir = path.dirname(executablePath);
      const entries = fs.readdirSync(appDir, { withFileTypes: true });
      const versions = entries
        .filter(e => e.isDirectory() && /^\d+\.\d+\.\d+\.\d+$/.test(e.name))
        .map(e => e.name)
        .sort((a, b) => {
          const pa = a.split('.').map(Number);
          const pb = b.split('.').map(Number);
          for (let i = 0; i < 4; i++) {
            if (pa[i] !== pb[i]) return pb[i] - pa[i];
          }
          return 0;
        });
      return versions[0] || null;
    } catch {
      return null;
    }
  }

  _defaultUserAgent() {
    // Match the installed Edge/Chrome major version on Windows so User-Agent
    // aligns with the binary's native Sec-CH-UA / userAgentData hints.
    const exe = this.findEdgeExecutable();
    const ver = this._detectInstalledBrowserVersion(exe);
    const major = ver ? ver.split('.')[0] : '126';
    const isChrome = exe && path.basename(exe).toLowerCase() === 'chrome.exe';
    if (isChrome) {
      return (
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) ' +
        'AppleWebKit/537.36 (KHTML, like Gecko) ' +
        `Chrome/${major}.0.0.0 Safari/537.36`
      );
    }
    return (
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) ' +
      'AppleWebKit/537.36 (KHTML, like Gecko) ' +
      `Chrome/${major}.0.0.0 Safari/537.36 Edg/${major}.0.0.0`
    );
  }

  /**
   * Configure an HTTP(S) proxy for browser traffic. Setting a proxy requires a
   * browser relaunch to take effect (Playwright applies proxy at context
   * creation). Pass null to clear.
   * @param {{server?:string, username?:string, password?:string}|null} proxy
   */
  setProxy(proxy) {
    const p = proxy && proxy.server ? { server: String(proxy.server) } : null;
    if (p && (proxy.username != null || proxy.password != null)) {
      p.username = proxy.username != null ? String(proxy.username) : '';
      p.password = proxy.password != null ? String(proxy.password) : '';
    }
    this.proxy = p;
    return { proxy: this.proxy };
  }

  /**
   * Rotate the proxy: clear it, relaunch with the new proxy (if any) so the
   * next context gets a fresh egress IP. If the browser is running it is
   * closed and relaunched. Returns before proxy state.
   */
  async rotateProxy(proxy) {
    this.setProxy(proxy);
    if (this.browser && this.context) {
      const wasScreencasting = this.isScreencasting;
      await this.close();
      await this.ensureBrowser();
      if (wasScreencasting) {
        // Re-establish the live screencast on the new context.
        try {
          await this.startScreencast();
        } catch {
          /* ignore */
        }
      }
    }
    this._proxyRotationCount += 1;
    return { proxy: this.proxy, rotationCount: this._proxyRotationCount };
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
    return new Promise(r => setTimeout(r, ms));
  }

  /**
   * Conservative "stealth" init script installed on every new context. It runs
   * before any page script, masking the most common automation fingerprints that
   * Cloudflare Turnstile uses to decide whether to even render a clickable
   * checkbox (a "stale_execute"/empty state often means it already flagged us).
   * All patches are defensive (try/catch) and avoid breaking normal browsing.
   */
  _stealthInitScript() {
    return `
    (() => {
      try { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); } catch (e) {}
      try {
        Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });
        Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 8 });
        Object.defineProperty(navigator, 'deviceMemory', { get: () => 8 });
      } catch (e) {}
      try {
        if (!navigator.plugins || navigator.plugins.length === 0) {
          const fake = [
            { name: 'Chrome PDF Plugin', filename: 'internal-pdf-viewer' },
            { name: 'Chrome PDF Viewer', filename: 'mhjfbmdgcfjbbpaeojofohoefgiehjai' },
          ];
          const plugins = new Proxy(fake, {
            get(target, key) {
              if (key === 'length') return target.length;
              if (key === 'item') return (i) => target[i] || null;
              if (key === 'namedItem') return (n) => target.find(p => p.name === n) || null;
              if (key === Symbol.iterator) return function* () { yield* target; };
              if (/^\\d+$/.test(String(key))) return target[Number(key)];
              return undefined;
            },
          });
          Object.defineProperty(navigator, 'plugins', { get: () => plugins });
        }
      } catch (e) {}
      try {
        if (!navigator.mimeTypes || navigator.mimeTypes.length === 0) {
          const mime = [{ type: 'application/pdf', suffixes: 'pdf', description: 'Portable Document Format' }];
          const mt = new Proxy(mime, {
            get(target, key) {
              if (key === 'length') return target.length;
              if (key === 'item') return (i) => target[i] || null;
              if (key === 'namedItem') return (n) => target.find(m => m.type === n) || null;
              if (/^\\d+$/.test(String(key))) return target[Number(key)];
              return undefined;
            },
          });
          Object.defineProperty(navigator, 'mimeTypes', { get: () => mt });
        }
      } catch (e) {}
    })();
    `;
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
      args: [
        '--disable-dev-shm-usage',
        // Suppress Playwright's automation marker so the browser is not flagged
        // as automated (navigator.webdriver=false), which Google sign-in
        // otherwise rejects with "This browser or app may not be secure".
        '--disable-blink-features=AutomationControlled',
      ],
    };
    if (this.disableWebSecurity) {
      launchOpts.args.push('--disable-web-security', '--allow-running-insecure-content');
    }
    // Elevated permissions parity with Linux browsers: disable the Chromium
    // sandbox and relax additional restrictions. Only enable when the user
    // explicitly opts in -- running without the sandbox weakens isolation.
    if (this.isElevated) {
      launchOpts.args.push(
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-gpu-sandbox',
        '--disable-features=IsolateOrigins,site-per-process',
        '--disable-site-isolation-trials',
      );
    }

    const contextOpts = {
      proxy: this.proxy || undefined,
      viewport: { width: this.viewportWidth, height: this.viewportHeight },
      acceptDownloads: true,
      // In visible mode, let the real Edge/Chrome binary emit its native UA
      // unless the caller explicitly configured EDGE_USER_AGENT.
      ...(this.isHeadless || this._hasCustomUserAgent ? { userAgent: this.userAgent } : {}),
    };

    if (this.profileDir) {
      // Persistent profile: reuse a fixed profile directory so cookies and
      // login state persist across restarts and headless↔visible toggles.
      const ctx = await chromium.launchPersistentContext(this.profileDir, {
        ...launchOpts,
        ...contextOpts,
      });
      this.context = ctx;
      this.browser = ctx.browser() || null;
      this._persistentLaunch = true;
    } else {
      this.browser = await chromium.launch(launchOpts);
      this.context = await this.browser.newContext(contextOpts);
      this._persistentLaunch = false;
    }

    // Install the stealth init script before any page script runs. This gives
    // the anti-bot challenge (e.g. Cloudflare Turnstile) a far more human-like
    // fingerprint, which is what actually makes the checkbox render.
    if (this.context) {
      try {
        await this.context.addInitScript(this._stealthInitScript());
      } catch {
        /* best-effort */
      }
    }

    this._subscribeToNewPages();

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
        } catch {
          /* ignore */
        }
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

  /**
   * Watch the context for newly created pages (a Ctrl+T in the real browser, a
   * `target=_blank` link, an agent popup, or the harness's own new tab). When a
   * genuinely new page appears, make it the active page so the onscreen live
   * view follows it automatically.
   */
  _subscribeToNewPages() {
    if (!this.context || this._newPagesSubscribed) return;
    this._newPagesSubscribed = true;
    this.context.on('page', newPage => {
      // Ignore already-known pages (e.g. the initial about:blank at launch).
      if (!newPage || newPage.isClosed()) return;
      if (this.page === newPage) return;
      // Débounce: if this page is already the target of an in-flight
      // openNewTab/waitForNewTab, let that flow finish its capture.
      const known = this.context.pages().some(p => p === newPage);
      if (!known) return;
      this._previousPage = this.page;
      this.page = newPage;
      this._configurePage(newPage).catch(() => {});
      this._rebindScreencastIfActive();
      // Small delay so title/URL settle before capture.
      setTimeout(() => {
        this.captureState(newPage).catch(() => {});
        this.emit('tab_opened', { url: newPage.url(), title: '' });
      }, 250);
    });
  }

  async _configurePage(page) {
    await page.setViewportSize({ width: this.viewportWidth, height: this.viewportHeight });

    page.on('console', msg => {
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

    page.on('pageerror', err => {
      const entry = { level: 'ERROR', message: err.message, stack: err.stack, timestamp: new Date().toISOString() };
      this.consoleLogs.push(entry);
      this.emit('page_error', entry);
    });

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

    // Track popups so we can hand them to waitForNewTab / approveOAuth.
    page.on('popup', popupPage => {
      this.emit('new_tab', popupPage);
    });
  }

  // --- CDP session (linked to a page) for screencast ---

  async _cdpFor(page) {
    if (this._cdp && this._cdpPage === page && !page.isClosed()) return this._cdp;
    if (this._cdp) {
      try {
        await this._cdp.detach();
      } catch {
        /* ignore */
      }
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
        .send('Page.startScreencast', {
          format,
          quality,
          maxWidth: this.viewportWidth,
          maxHeight: this.viewportHeight,
          everyNthFrame,
        })
        .catch(e => {
          if (!String(e.message).includes('already active')) console.warn('Start screencast error:', e.message);
        });
    }
    return {
      success: true,
      isScreencasting: this.isScreencasting,
      width: this.viewportWidth,
      height: this.viewportHeight,
    };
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
      this._serializeWrite(() =>
        fs.promises.writeFile(path.join(dir, 'latest.png'), Buffer.from(base64Data, 'base64')),
      );
    } catch {
      /* ignore */
    }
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
    page = page || (await this.ensurePage());
    try {
      const url = page.url();
      const title = await page.title().catch(() => '');
      const domData = await Promise.race([
        page.evaluate(DOM_CAPTURE_JS, INTERACTIVE_SELECTOR),
        this._sleep(5000).then(() => ({
          scrollY: 0,
          interactiveElements: [],
          textSummary: 'DOM extraction timed out',
        })),
      ]).catch(e => ({ scrollY: 0, interactiveElements: [], textSummary: `DOM extraction note: ${e.message}` }));

      let screenshotPath = null;
      try {
        const dir = this.getScreenshotsDir();
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        screenshotPath = path.join(dir, 'latest.png');
        const buf = await page.screenshot({ type: 'png' }).catch(() => null);
        if (buf) await this._serializeWrite(() => fs.promises.writeFile(screenshotPath, buf));
      } catch {
        /* ignore */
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
    if (state.error) lines.push(`Warning/Error: ${state.error}`);
    lines.push('');
    lines.push('=== Interactive Elements ===');
    if (state.interactiveElements && state.interactiveElements.length) {
      for (const e of state.interactiveElements) {
        const flags = [
          e.disabled ? 'disabled' : '',
          e.draggable ? 'draggable' : '',
          e.inViewport ? '' : 'offscreen',
        ]
          .filter(Boolean)
          .join(',');
        lines.push(
          `  [${e.id}] <${e.tag}${e.type ? ` type="${e.type}"` : ''}${e.role ? ` role="${e.role}"` : ''}${e.name ? ` name="${e.name}"` : ''}> ` +
            `(${e.x},${e.y}) ${e.width}x${e.height}${flags ? ` [${flags}]` : ''}` +
            (e.text ? ` "${e.text}"` : e.ariaLabel ? ` "${e.ariaLabel}"` : '') +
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

  _normalizeMouseButton(button = 'left') {
    return button === 'right' ? 'right' : button === 'middle' ? 'middle' : 'left';
  }

  _clampCoords(x, y) {
    const maxW = this.viewportWidth || 1280;
    const maxH = this.viewportHeight || 800;
    const nx = Number(x);
    const ny = Number(y);
    return {
      x: Math.max(0, Math.min(maxW, Math.round(Number.isFinite(nx) ? nx : 0))),
      y: Math.max(0, Math.min(maxH, Math.round(Number.isFinite(ny) ? ny : 0))),
    };
  }

  async _resolveTargetCoords(page, { id, selector, x, y } = {}) {
    if (x !== undefined && y !== undefined && x !== null && y !== null) {
      const nx = Number(x);
      const ny = Number(y);
      if (Number.isFinite(nx) && Number.isFinite(ny)) {
        return this._clampCoords(nx, ny);
      }
    }
    const targetSelector = this._selectorFor(id) || selector;
    if (targetSelector) {
      const loc = page.locator(targetSelector).first();
      const count = await loc.count().catch(() => 0);
      if (count > 0) {
        await loc.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
        const box = await loc.boundingBox().catch(() => null);
        if (box && box.width > 0 && box.height > 0) {
          return this._clampCoords(box.x + box.width / 2, box.y + box.height / 2);
        }
      }
    }
    if (id !== undefined) {
      const coords = await this._elementCoordsById(page, id);
      if (coords) return this._clampCoords(coords.x, coords.y);
    }
    return null;
  }

  async _elementCoordsById(page, id) {
    return page
      .evaluate(tid => {
        const selector =
          'a[href], button, input, textarea, select, details, summary, label, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="switch"], [role="combobox"], [role="option"], [role="slider"], [role="spinbutton"], [role="treeitem"], [role="gridcell"], [draggable="true"], canvas, [contenteditable="true"], [onclick], [onmousedown], [onmouseenter], [onmouseover], [tabindex]:not([tabindex="-1"])';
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
            if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0' || r.width <= 0 || r.height <= 0)
              continue;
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
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dist = Math.hypot(dx, dy);
    // Add a subtle perpendicular arc so cursor motion resembles human hand movement.
    const arcMag = Math.min(24, Math.max(0, dist * 0.08));
    const nx = dist > 1 ? -dy / dist : 0;
    const ny = dist > 1 ? dx / dist : 0;
    const cx1 = x0 + dx * 0.32 + nx * arcMag;
    const cy1 = y0 + dy * 0.32 + ny * arcMag;
    const cx2 = x0 + dx * 0.72 + nx * arcMag * 0.45;
    const cy2 = y0 + dy * 0.72 + ny * arcMag * 0.45;
    for (let i = 0; i <= steps; i++) {
      const linear = i / steps;
      // Ease-in-out timing curve along the trajectory
      const t = linear < 0.5 ? 2 * linear * linear : 1 - Math.pow(-2 * linear + 2, 2) / 2;
      const mt = 1 - t;
      const x = mt * mt * mt * x0 + 3 * mt * mt * t * cx1 + 3 * mt * t * t * cx2 + t * t * t * x1;
      const y = mt * mt * mt * y0 + 3 * mt * mt * t * cy1 + 3 * mt * t * t * cy2 + t * t * t * y1;
      pts.push([Math.round(x), Math.round(y)]);
    }
    return pts;
  }

  async humanMouseMove({ x, y, id, selector, button = 'none', steps = 22, durationMs = 260, capture = false } = {}) {
    const page = await this.ensurePage();
    const resolved = await this._resolveTargetCoords(page, { id, selector, x, y });
    if (!resolved) {
      throw new Error('Must provide valid coordinates (x, y) or a target element (id or selector).');
    }
    const { x: cx, y: cy } = resolved;
    const start = this._lastMouse || {
      x: Math.round((this.viewportWidth || 1280) / 2),
      y: Math.round((this.viewportHeight || 800) / 2),
    };
    const pts = this._humanMousePath(start.x, start.y, cx, cy, { steps });
    const stepDelay = Math.max(4, Math.round((durationMs || 260) / pts.length));
    for (const [px, py] of pts) {
      await page.mouse.move(px, py).catch(() => {});
      await this._sleep(stepDelay + (Math.random() < 0.3 ? 1 + Math.floor(Math.random() * 4) : 0));
    }
    this._lastMouse = { x: cx, y: cy };
    const result = { success: true, x: cx, y: cy, button, steps: pts.length, movedFrom: start };
    if (capture) {
      await this._sleep(180);
      const state = await this.captureState(page);
      result.url = state.url;
      result.title = state.title;
      result.summary = this.formatBrowserState(state);
    }
    return result;
  }

  async hover({ id, selector, x, y, durationMs = 260 } = {}) {
    if (id === undefined && !selector && (x === undefined || y === undefined)) {
      throw new Error('Must provide "id", "selector", or viewport coordinates ("x", "y") to hover.');
    }
    const page = await this.ensurePage();
    const targetSelector = this._selectorFor(id) || selector;
    const resolved = await this._resolveTargetCoords(page, { id, selector, x, y });
    if (!resolved) {
      throw new Error(`Element not found to hover: ${targetSelector || `${x},${y}`}`);
    }
    await this.humanMouseMove({ x: resolved.x, y: resolved.y, durationMs });
    if (targetSelector) {
      const loc = page.locator(targetSelector).first();
      if ((await loc.count().catch(() => 0)) > 0) {
        await loc.hover({ timeout: 5000 }).catch(() => {});
      }
    }
    await this._sleep(250);
    const state = await this.captureState(page);
    return {
      success: true,
      hovered: targetSelector || `(${resolved.x},${resolved.y})`,
      x: resolved.x,
      y: resolved.y,
      url: state.url,
      title: state.title,
      summary: this.formatBrowserState(state),
    };
  }

  async drag({
    fromX,
    fromY,
    toX,
    toY,
    fromId,
    fromSelector,
    toId,
    toSelector,
    button = 'left',
    steps = 28,
    durationMs = 320,
    capture = true,
  } = {}) {
    const page = await this.ensurePage();
    const f = await this._resolveTargetCoords(page, { id: fromId, selector: fromSelector, x: fromX, y: fromY });
    const t = await this._resolveTargetCoords(page, { id: toId, selector: toSelector, x: toX, y: toY });
    if (!f || !t) {
      throw new Error('Must provide valid start (from_x/from_y or from_id/from_selector) and end (to_x/to_y or to_id/to_selector) targets for drag.');
    }
    const btn = this._normalizeMouseButton(button);
    await this.humanMouseMove({ x: f.x, y: f.y });
    await page.mouse.down({ button: btn }).catch(() => {});
    await this._sleep(50);
    const pts = this._humanMousePath(f.x, f.y, t.x, t.y, { steps });
    const stepDelay = Math.max(6, Math.round((durationMs || 320) / pts.length));
    for (const [px, py] of pts) {
      await page.mouse.move(px, py).catch(() => {});
      await this._sleep(stepDelay);
    }
    await this._sleep(40);
    await page.mouse.up({ button: btn }).catch(() => {});
    this._lastMouse = { x: t.x, y: t.y };
    const result = { success: true, from: f, to: t, button: btn };
    if (capture) {
      await this._sleep(180);
      const state = await this.captureState(page);
      result.url = state.url;
      result.title = state.title;
      result.summary = this.formatBrowserState(state);
    }
    return result;
  }

  async mouseWheel({ x, y, deltaX = 0, deltaY = 0 } = {}) {
    const page = await this.ensurePage();
    const target =
      x !== undefined && y !== undefined
        ? this._clampCoords(x, y)
        : this._clampCoords(Math.round((this.viewportWidth || 1280) / 2), Math.round((this.viewportHeight || 800) / 2));
    await this.humanMouseMove({ x: target.x, y: target.y, durationMs: 160 });
    const dx = Number(deltaX) || 0;
    const dy = Number(deltaY) || 0;
    await page.mouse.wheel(dx, dy).catch(async () => {
      await page.evaluate(({ mx, my }) => window.scrollBy(mx, my), { mx: dx, my: dy });
    });
    await this._sleep(220);
    const state = await this.captureState(page);
    return {
      success: true,
      x: target.x,
      y: target.y,
      deltaX: dx,
      deltaY: dy,
      scrollY: state.scrollY,
      url: state.url,
      title: state.title,
      summary: this.formatBrowserState(state),
    };
  }

  async mouseButton({ action = 'down', x, y, button = 'left', clickCount = 1 } = {}) {
    const page = await this.ensurePage();
    const act = String(action).toLowerCase() === 'up' ? 'up' : 'down';
    const btn = this._normalizeMouseButton(button);
    const clicks = Math.max(1, Math.min(3, Math.round(Number(clickCount) || 1)));
    const target =
      x !== undefined && y !== undefined
        ? this._clampCoords(x, y)
        : this._lastMouse ||
          this._clampCoords(Math.round((this.viewportWidth || 1280) / 2), Math.round((this.viewportHeight || 800) / 2));
    await this.humanMouseMove({ x: target.x, y: target.y, durationMs: 160 });
    if (act === 'down') {
      await page.mouse.down({ button: btn, clickCount: clicks });
    } else {
      await page.mouse.up({ button: btn, clickCount: clicks });
    }
    await this._sleep(150);
    const state = await this.captureState(page);
    return {
      success: true,
      action: act,
      x: target.x,
      y: target.y,
      button: btn,
      clickCount: clicks,
      url: state.url,
      title: state.title,
      summary: this.formatBrowserState(state),
    };
  }

  // --- Tool implementations ---

  async navigate(rawUrl) {
    const page = await this.ensurePage();
    const targetUrl = this.resolveTargetUrl(rawUrl);
    let navError = null;
    try {
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await Promise.race([page.waitForLoadState('networkidle', { timeout: 2500 }).catch(() => {}), this._sleep(1200)]);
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

  async click({ id, selector, button = 'left', clickCount = 1 }) {
    if (id === undefined && !selector) {
      throw new Error('Must provide either "id" (numeric element ID) or "selector" (CSS selector).');
    }
    const page = await this.ensurePage();
    const targetSelector = this._selectorFor(id) || selector;
    const btn = this._normalizeMouseButton(button);
    const clicks = Math.max(1, Math.min(3, Math.round(Number(clickCount) || 1)));

    await this._withRetry(async () => {
      let loc = targetSelector ? page.locator(targetSelector).first() : null;
      if (!loc) {
        const coords = id !== undefined ? await this._elementCoordsById(page, id) : null;
        if (coords) return await this.clickCoords({ ...coords, button: btn, clickCount: clicks });
        throw new Error('No selector or element id provided.');
      }
      const count = await loc.count().catch(() => 0);
      if (count === 0) {
        if (id !== undefined) {
          const coords = await this._elementCoordsById(page, id);
          if (coords) return await this.clickCoords({ ...coords, button: btn, clickCount: clicks });
        }
        throw new Error(
          `Element not found with identifier: ${targetSelector}. Run browser_get_dom to inspect available elements.`,
        );
      }
      await loc.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
      const box = await loc.boundingBox().catch(() => null);
      if (box && box.width > 0 && box.height > 0) {
        const target = this._clampCoords(box.x + box.width / 2, box.y + box.height / 2);
        await this.humanMouseMove({ x: target.x, y: target.y, durationMs: 200 });
      }
      await loc.click({ button: btn, clickCount: clicks, timeout: 5000 });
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
      button: btn,
      clickCount: clicks,
      url: state.url,
      title: state.title,
      summary: this.formatBrowserState(state),
    };
  }

  async clickCoords({ x, y, button = 'left', clickCount = 1 }) {
    const page = await this.ensurePage();
    const { x: clampedX, y: clampedY } = this._clampCoords(x, y);
    const btn = this._normalizeMouseButton(button);
    const clicks = Math.max(1, Math.min(3, Math.round(Number(clickCount) || 1)));
    await this._withRetry(
      async () => {
        await this.humanMouseMove({ x: clampedX, y: clampedY });
        await page.mouse.click(clampedX, clampedY, { button: btn, clickCount: clicks });
      },
      { attempts: 3, delayMs: 200 },
    );
    await Promise.race([
      page.waitForLoadState('domcontentloaded', { timeout: 2000 }).catch(() => {}),
      this._sleep(400),
    ]);
    const state = await this.captureState(page);
    return {
      success: true,
      x: clampedX,
      y: clampedY,
      button: btn,
      clickCount: clicks,
      url: state.url,
      title: state.title,
      summary: this.formatBrowserState(state),
    };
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
            await this.humanMouseMove({ x: coords.x, y: coords.y, durationMs: 180 });
            await page.mouse.click(coords.x, coords.y);
            return await this.typeText({ text, pressEnter: press_enter });
          }
        }
        throw new Error(`Element not found with identifier: ${targetSelector}`);
      }
      await loc.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
      const box = await loc.boundingBox().catch(() => null);
      if (box && box.width > 0 && box.height > 0) {
        const target = this._clampCoords(box.x + box.width / 2, box.y + box.height / 2);
        await this.humanMouseMove({ x: target.x, y: target.y, durationMs: 180 });
        await loc.click({ timeout: 3000 }).catch(() => {});
      }
      if (clear_first) await loc.fill('').catch(() => loc.clear().catch(() => {}));
      await loc.pressSequentially(String(text), { delay: 18 });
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
    return {
      success: true,
      typed: text,
      pressedEnter: !!press_enter,
      target: targetSelector,
      summary: this.formatBrowserState(state),
    };
  }

  async typeText({ text, pressEnter = false }) {
    const page = await this.ensurePage();
    await page.keyboard.type(String(text), { delay: 15 });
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
    const parts = Array.isArray(keys)
      ? keys
      : String(keys)
          .split('+')
          .map(s => s.trim());
    const keyMap = {
      control: 'Control',
      ctrl: 'Control',
      alt: 'Alt',
      shift: 'Shift',
      meta: 'Meta',
      win: 'Meta',
      command: 'Meta',
    };
    const normalized = parts.map(p => (p.length === 1 ? p : keyMap[p.toLowerCase()] || p));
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
          if (
            ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && node.scrollHeight > node.clientHeight) ||
            ((ox === 'auto' || ox === 'scroll' || ox === 'overlay') && node.scrollWidth > node.clientWidth)
          )
            break;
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
    return {
      success: true,
      direction: dir,
      amount: dist,
      scrollY: state.scrollY,
      summary: this.formatBrowserState(state),
    };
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
    const dir = this.getScreenshotsDir();
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const timestamp = Date.now();
    const filename = `screenshot_${timestamp}.png`;
    const fullPath = path.join(dir, filename);
    await page.screenshot({ path: fullPath, type: 'png' });
    await this._serializeWrite(() => fs.promises.copyFile(fullPath, path.join(dir, 'latest.png')));
    return {
      success: true,
      path: fullPath,
      relativePath: this.userDataDir ? path.relative(this.workspaceRoot, fullPath) : `.harness/screenshots/${filename}`,
      previewUrl: '/api/browser/preview',
      base64Length: fs.statSync(fullPath).size,
    };
  }

  async getLogs({ level, source, clear = false } = {}) {
    let logs = [...this.consoleLogs];
    if (level) logs = logs.filter(l => l.level === String(level).toUpperCase());
    if (source) logs = logs.filter(l => (l.location?.url || '').includes(source));
    if (clear) this.consoleLogs = [];
    return { success: true, count: logs.length, logs };
  }

  async listTabs() {
    const pages = this.context ? this.context.pages() : [];
    return Promise.all(
      pages.map(async (p, i) => {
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
        return { index: i, url: p.url(), title, active: p === this.page };
      }),
    );
  }

  async _rebindScreencastIfActive() {
    // The live screencast attaches a CDP session to a single page. When the
    // active page changes (tab switch / close / new tab), we must rebind it so
    // the onscreen preview follows the active tab instead of staying pinned to
    // the first page.
    if (this.isScreencasting && this.page && !this.page.isClosed()) {
      await this.startScreencast({ maxWidth: this.viewportWidth, maxHeight: this.viewportHeight }).catch(() => {});
    }
  }

  async switchTab(index) {
    const pages = this.context ? this.context.pages() : [];
    const target = pages[Number(index)];
    if (!target) throw new Error(`No tab at index ${index}`);
    if (target.isClosed()) throw new Error(`Tab at index ${index} is closed`);
    this._previousPage = this.page;
    this.page = target;
    await this._configurePage(target).catch(() => {});
    await this._rebindScreencastIfActive();

    // Fast state sync so tab switch is near-instantaneous
    const targetUrl = target.url();
    let targetTitle = '';
    try {
      targetTitle = (await target.title()).trim();
    } catch {
      targetTitle = '';
    }
    this.latestState = {
      ...this.latestState,
      url: targetUrl,
      title: targetTitle || (targetUrl === 'about:blank' ? 'New Tab' : targetUrl),
    };
    this.emit('state_changed', this.latestState);
    this.emit('tab_switched', { index: Number(index), url: targetUrl });

    // Asynchronously capture deep DOM and screenshot without blocking the tab switch response
    if (targetUrl !== 'about:blank') {
      this.captureState(target).catch(() => {});
    }

    return {
      success: true,
      index: Number(index),
      url: targetUrl,
      title: this.latestState.title,
      summary: this.formatBrowserState(this.latestState),
    };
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
    await this._rebindScreencastIfActive();
    await this.captureState(this.page || (await this.ensurePage()));
    this.emit('tab_closed', { index: Number(index), remaining: remaining.length });
    return { success: true, remaining: remaining.length, summary: this.formatBrowserState(this.latestState) };
  }

  async waitForNewTab({ timeout = 15000, urlContains = '', includeExisting = false } = {}) {
    const context = this.context;
    if (!context) throw new Error('Browser not started');
    const started = Date.now();
    const existing = new Set(context.pages());
    // Note: `_subscribeToNewPages` may already have activated a newly created
    // page, so we must NOT exclude the current page from being the candidate.
    // The `existing` snapshot still guarantees we only consider genuinely new
    // pages. (The old `p !== this.page` guard is what caused a timeout when the
    // auto-subscribe had already switched to the new tab.)
    const candidate = p => !p.isClosed() && (!urlContains || p.url().includes(urlContains));
    let found = null;
    if (includeExisting) found = context.pages().find(p => candidate(p) && !existing.has(p));
    if (!found) {
      found = await context
        .waitForEvent('page', { predicate: p => candidate(p), timeout: Math.max(0, timeout - (Date.now() - started)) })
        .catch(() => null);
    }
    if (!found) {
      return { success: false, error: `No new tab/popup appeared within ${timeout}ms`, tabs: await this.listTabs() };
    }
    this._previousPage = this.page;
    this.page = found;
    await this._configurePage(found).catch(() => {});
    await this._rebindScreencastIfActive();
    const state = await this.captureState(found);
    const pages = context.pages();
    return {
      success: true,
      index: pages.indexOf(found),
      url: state.url,
      title: state.title,
      summary: this.formatBrowserState(state),
    };
  }

  async approveOAuth({ timeout = 20000, allowTextPattern } = {}) {
    const start = Date.now();
    const pattern = allowTextPattern
      ? new RegExp(allowTextPattern, 'i')
      : /(allow|authorize|continue|approve|sign in)\b/i;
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
        } catch {
          /* retry */
        }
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
    if (this.isScreencasting)
      await this.startScreencast({ maxWidth: this.viewportWidth, maxHeight: this.viewportHeight });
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

  async setElevatedMode(elevated = true) {
    if (this.isElevated === elevated && this.browser) return { elevated: this.isElevated };
    this.isElevated = !!elevated;
    if (this.browser) {
      // Elevated flags require a browser relaunch to take effect.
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
    return { elevated: this.isElevated };
  }

  // --- Back-compat / server-side helpers (parity with prior API) ---

  async openNewTab(url) {
    await this.ensureBrowser();
    const context = this.context;
    if (!context) throw new Error('Browser not started');
    const page = await context.newPage();
    await this._configurePage(page).catch(() => {});
    if (url && url !== 'about:blank') {
      await page.goto(this.resolveTargetUrl(url), { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    }
    this._previousPage = this.page;
    this.page = page;
    await this._rebindScreencastIfActive();

    let state;
    if (!url || url === 'about:blank') {
      // Fast path for new empty tabs: bypass heavy DOM tree extraction & PNG screenshot
      state = {
        url: 'about:blank',
        title: 'New Tab',
        scrollY: 0,
        interactiveElements: [],
        textSummary: '',
        screenshotPath: null,
        error: null,
      };
      this.latestState = state;
      this.emit('state_changed', state);
    } else {
      state = await this.captureState(page);
    }

    this.emit('tab_opened', { url: state.url, title: state.title });
    return { success: true, url: state.url, title: state.title, summary: this.formatBrowserState(state) };
  }

  async switchToTab(index) {
    return this.switchTab(index);
  }

  async refresh() {
    return this.reload();
  }

  async dispatchMouseEvent({
    type = 'click',
    x = 0,
    y = 0,
    button = 'left',
    clickCount = 1,
    deltaX = 0,
    deltaY = 0,
    modifiers = 0,
  } = {}) {
    const page = await this.ensurePage();
    const midX = Math.round((this.viewportWidth || 1280) / 2);
    const midY = Math.round((this.viewportHeight || 800) / 2);
    const rawX = type === 'wheel' && x === 0 && y === 0 ? midX : Number(x);
    const rawY = type === 'wheel' && x === 0 && y === 0 ? midY : Number(y);
    const { x: clampedX, y: clampedY } = this._clampCoords(rawX, rawY);
    const btn = this._normalizeMouseButton(button);
    const clicks = Math.max(1, Math.min(3, Math.round(Number(clickCount) || 1)));
    if (type === 'click') {
      await this.humanMouseMove({ x: clampedX, y: clampedY });
      await page.mouse.click(clampedX, clampedY, { button: btn, clickCount: clicks });
    } else if (type === 'mousedown' || type === 'mousePressed') {
      await page.mouse.move(clampedX, clampedY);
      await page.mouse.down({ button: btn, clickCount: clicks });
      this._lastMouse = { x: clampedX, y: clampedY };
    } else if (type === 'mouseup' || type === 'mouseReleased') {
      await page.mouse.move(clampedX, clampedY);
      await page.mouse.up({ button: btn, clickCount: clicks });
      this._lastMouse = { x: clampedX, y: clampedY };
    } else if (type === 'mousemove' || type === 'mouseMoved') {
      await page.mouse.move(clampedX, clampedY);
      this._lastMouse = { x: clampedX, y: clampedY };
    } else if (type === 'wheel') {
      await page.mouse.move(clampedX, clampedY);
      this._lastMouse = { x: clampedX, y: clampedY };
      await page.mouse.wheel(Number(deltaX) || 0, Number(deltaY) || 0).catch(async () => {
        await page.evaluate(({ dx, dy }) => window.scrollBy(dx, dy), {
          dx: Number(deltaX) || 0,
          dy: Number(deltaY) || 0,
        });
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
    const selection = await page
      .evaluate(() => (window.getSelection ? window.getSelection().toString() : ''))
      .catch(() => '');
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

  /**
   * Extract a clean "reader mode" view of the current page: title plus the
   * most substantial text content. Uses semantic landmarks (<article>,
   * <main>, [role=main]) when present, falling back to the largest text
   * block on the page. Returns { title, url, content, length }.
   */
  async getReadability({ maxLength = 12000 } = {}) {
    const page = await this.ensurePage();
    let url = '';
    try {
      url = page.url();
    } catch {
      /* ignore */
    }
    const result = await Promise.race([
      page.evaluate(
        cap => {
          const title = document.title || '';
          const pick = el => (el ? el.innerText || el.textContent || '' : '');
          const root =
            document.querySelector('article') ||
            document.querySelector('main') ||
            document.querySelector('[role="main"]') ||
            document.querySelector('[itemprop="articleBody"]');
          let content = '';
          if (root) {
            // A semantic content root is authoritative regardless of length.
            content = pick(root);
          } else {
            // No semantic root: choose the element with the most text.
            let best = null;
            let bestLen = 0;
            for (const el of Array.from(
              document.body ? document.body.querySelectorAll('p, pre, td, li, h1, h2, h3, blockquote') : [],
            )) {
              const t = (el.innerText || el.textContent || '').trim();
              if (t.length > bestLen) {
                bestLen = t.length;
                best = el;
              }
            }
            if (best) {
              const parent =
                best.parentElement && (best.parentElement.tagName === 'DIV' || best.parentElement.tagName === 'SECTION')
                  ? best.parentElement
                  : null;
              content = parent ? pick(parent) : pick(best);
            } else {
              content = pick(document.body);
            }
          }
          content = content
            .replace(/\s*\n\s*/g, '\n')
            .replace(/[ \t]{2,}/g, ' ')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
          if (content.length > cap) content = content.slice(0, cap);
          return { title, content };
        },
        Number(maxLength) || 12000,
      ),
      this._sleep(5000).then(() => ({ title: '', content: 'Readability extraction timed out.' })),
    ]).catch(e => ({ title: '', content: `Readability extraction error: ${e.message}` }));
    return { success: true, url, title: result.title, content: result.content, length: result.content.length };
  }

  /**
   * Detect visible captcha widgets on the current page (hCaptcha,
   * reCAPTCHA v2 checkbox, or cloudflare/generic challenge frames).
   * @returns {{present:boolean, kind?:string, frames?:object[]}}
   */
  async detectCaptcha() {
    const page = await this.ensurePage();
    const result = await Promise.race([
      page.evaluate(() => {
        const out = { present: false, kind: null, frames: [] };
        const check = (name, sel) => {
          const el = document.querySelector(sel);
          if (el) {
            const r = el.getBoundingClientRect();
            const visible = r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
            if (visible) {
              out.present = true;
              if (!out.kind) out.kind = name;
              out.frames.push({
                kind: name,
                x: Math.round(r.left + r.width / 2),
                y: Math.round(r.top + r.height / 2),
                width: Math.round(r.width),
                height: Math.round(r.height),
              });
            }
          }
        };
        // hCaptcha checkbox / widget
        check(
          'hcaptcha',
          '.h-captcha, iframe[title*="captcha" i], iframe[src*="hcaptcha" i], .hcaptcha, [data-sitekey]',
        );
        // reCAPTCHA checkbox
        check('recaptcha', '.g-recaptcha, iframe[src*="recaptcha" i], [data-sitekey]');
        // Cloudflare / generic
        check('cloudflare', 'iframe[src*="challenges.cloudflare.com" i], #challenge-stage, .cf-turnstile');
        return out;
      }),
      this._sleep(4000).then(() => ({ present: false, kind: null, frames: [] })),
    ]).catch(e => ({ present: false, kind: null, frames: [], error: e.message }));
    return {
      success: true,
      present: !!result.present,
      kind: result.kind || null,
      frames: result.frames || [],
      error: result.error || null,
    };
  }

  /**
   * Attempt to solve a visible captcha by clicking its checkbox (the common
   * "I am not a robot" box). Does NOT solve audio/image challenges — those
   * require human or interactive solving. Returns the outcome.
   * @param {{kind?:string}} opts
   */
  async solveCaptcha(opts = {}) {
    const page = await this.ensurePage();
    const det = await this.detectCaptcha();
    if (!det.present) return { success: true, solved: false, reason: 'no_captcha' };

    // Try clicking the checkable widget by kind.
    const selectors = [];
    if (opts.kind === 'hcaptcha' || det.kind === 'hcaptcha') {
      selectors.push('.h-captcha, iframe[title*="captcha" i], iframe[src*="hcaptcha" i]');
    }
    if (opts.kind === 'recaptcha' || det.kind === 'recaptcha') {
      selectors.push('.g-recaptcha, iframe[src*="recaptcha" i]');
    }
    selectors.push('iframe[src*="recaptcha" i]', '.h-captcha', '.g-recaptcha');

    for (const sel of selectors) {
      const loc = page.locator(sel).first();
      try {
        if (await loc.count()) {
          await loc.click({ timeout: 2500 }).catch(() => {});
          // Give the solver a moment, then re-check.
          await this._sleep(1800);
          const after = await this.detectCaptcha();
          if (!after.present) {
            return { success: true, solved: true, method: 'click-checkbox', kind: det.kind };
          }
        }
      } catch {
        /* try next */
      }
    }
    return {
      success: true,
      solved: false,
      kind: det.kind,
      reason: 'checkbox_click_no_dismiss',
      hint: 'Captcha requires interactive solving (audio/image). Rotate proxy or solve manually.',
    };
  }

  async openExternal({ url } = {}) {
    const raw = (url || (this.page && !this.page.isClosed() ? this.page.url() : '') || this.latestState?.url || '').trim();
    if (!raw || raw === 'about:blank') {
      throw new Error('Navigate to an http/https page before opening in the real browser.');
    }
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      throw new Error('Invalid URL for external browser launch.');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Only http and https URLs can be opened in the external browser.');
    }
    const exe = this.findEdgeExecutable();
    if (!exe) {
      throw new Error('Microsoft Edge or Chrome executable not found on this machine.');
    }
    const child = spawn(exe, [parsed.toString()], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.unref();
    return { success: true, url: parsed.toString(), executable: path.basename(exe) };
  }

  async close() {
    if (this._cdp) {
      try {
        await this._cdp.detach();
      } catch {
        /* ignore */
      }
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

const browserControllers = new Map();
browserControllers.set('default', browserController);
const controllerCreatedListeners = new Set();

/**
 * Register a listener invoked whenever a BrowserController is instantiated or retrieved for a user.
 * Immediately invokes the listener for all currently registered instances.
 */
export function onBrowserControllerCreated(listener) {
  controllerCreatedListeners.add(listener);
  for (const [key, instance] of browserControllers.entries()) {
    try {
      listener(instance, key);
    } catch {
      /* ignore */
    }
  }
}

/**
 * Get or create the user-scoped BrowserController instance for a given userDataDir.
 * If userDataDir is not provided (null or undefined), returns the default singleton.
 *
 * @param {string|null} [userDataDir]
 * @param {string} [workspaceRoot]
 * @returns {BrowserController}
 */
export function getBrowserController(userDataDir = null, workspaceRoot = process.cwd()) {
  const key = userDataDir ? path.resolve(userDataDir) : 'default';
  let instance = browserControllers.get(key);
  if (!instance) {
    if (key === 'default') {
      instance = browserController;
    } else if (browserController.userDataDir && path.resolve(browserController.userDataDir) === key) {
      instance = browserController;
    } else {
      instance = new BrowserController(workspaceRoot);
      instance.isHeadless = browserController.isHeadless;
      instance.userAgent = browserController.userAgent;
      instance.userDataDir = key;
      instance.setProfileDir(path.join(key, 'browser-profile'));
    }
    browserControllers.set(key, instance);
    for (const listener of controllerCreatedListeners) {
      try {
        listener(instance, key);
      } catch {
        /* ignore */
      }
    }
  } else if (workspaceRoot && instance.workspaceRoot !== workspaceRoot) {
    instance.setWorkspace(workspaceRoot);
  }
  return instance;
}

/**
 * Close all active BrowserController instances on shutdown.
 */
export async function closeAllBrowserControllers() {
  const promises = [];
  for (const instance of browserControllers.values()) {
    if (typeof instance.close === 'function') {
      promises.push(instance.close().catch(() => {}));
    }
  }
  await Promise.all(promises);
  browserControllers.clear();
  browserControllers.set('default', browserController);
}
