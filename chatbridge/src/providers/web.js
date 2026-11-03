import { BaseProvider } from "./base.js";
import { normalizeCookies } from "../cookies.js";

/**
 * Web adapter — drives the real chat web app (claude.ai / chatgpt.com) using
 * puppeteer-core against an installed browser (Edge/Chrome). Each profile gets
 * its own browser profile directory, so account "A" and account "B" are fully
 * isolated — that isolation is what makes clean handoffs possible.
 *
 * IMPORTANT — login is intentionally MANUAL: you sign in once per profile in
 * the opened window. We do NOT automate credential entry, solve CAPTCHAs, or
 * rotate accounts to evade limits. This keeps the tool within platform ToS.
 *
 * Selectors are per-provider and may need updating as the sites change.
 */
const PROVIDER_SPECS = {
  claude: {
    url: "https://claude.ai/new",
    composer: 'div[contenteditable="true"], textarea, .ProseMirror',
    send: "text=Send",
    response: '[data-testid="user-message"], .font-claude-message, [class*="message"]',
    note: "Claude",
  },
  chatgpt: {
    url: "https://chatgpt.com/",
    composer: '#prompt-textarea, textarea[data-id="root"], textarea',
    send: "button[data-testid='send-button'], button[aria-label='Send prompt']",
    response: '[data-message-author-role="assistant"], [class*="markdown"], .agent-turn',
    note: "ChatGPT",
  },
  gemini: {
    url: "https://gemini.google.com/app",
    composer: 'rich-textarea div[contenteditable="true"], .ql-editor, textarea',
    send: "button[aria-label*='Send'], button[aria-label*='send']",
    response: ".model-response-text, .query-text, [class*='response']",
    note: "Gemini",
  },
  qwen: {
    url: "https://chat.qwen.ai/",
    composer: "textarea, div[contenteditable='true']",
    send: "button[aria-label*='Send'], button[type='submit']",
    response: '[class*="markdown"], [class*="message"]',
    note: "Qwen Chat",
  },
  deepseek: {
    url: "https://chat.deepseek.com/",
    composer: "textarea, div[contenteditable='true']",
    send: "button[aria-label*='Send'], button[type='submit']",
    response: '[class*="markdown"], [class*="message"]',
    note: "DeepSeek Chat",
  },
};

export class WebProvider extends BaseProvider {
  static key = "web";

  constructor(profile, { channel, executablePath, headless = false } = {}) {
    super(profile);
    this.spec = PROVIDER_SPECS[this.constructor.providerKey] || PROVIDER_SPECS[profile.provider];
    if (!this.spec) throw new Error(`No web spec for provider ${profile.provider}`);
    this.channel = channel || process.env.CHATBRIDGE_BROWSER_CHANNEL || "msedge";
    this.executablePath = executablePath || process.env.CHATBRIDGE_BROWSER_EXECUTABLE || null;
    this.headless = headless;
    this._browser = null;
    this._page = null;
    const jar = profile.secret?.cookieJar;
    this._cookieJar = Array.isArray(jar) ? normalizeCookies(jar) : [];
  }

  async _loadPuppeteer() {
    try {
      const mod = await import("puppeteer-core");
      return mod.default;
    } catch {
      throw new Error(
        "puppeteer-core is not installed. Run: npm install puppeteer-core --no-save",
      );
    }
  }

  async _launch() {
    if (this._browser) return;
    const puppeteer = await this._loadPuppeteer();
    const launcherOpts = {
      headless: this.headless,
      userDataDir: this.profile.userDataDir,
      // Reduce automation signals so Google's sign-in doesn't immediately flag
      // the session as a bot.
      ignoreDefaultArgs: ["--enable-automation"],
      args: [
        "--disable-blink-features=AutomationControlled",
        "--no-first-run",
        "--password-store=basic",
        "--window-size=1280,900",
      ],
    };
    if (this.executablePath) launcherOpts.executablePath = this.executablePath;
    else launcherOpts.channel = this.channel;

    this._browser = await puppeteer.launch(launcherOpts);

    // Track OAuth popups (accounts.google.com) opened during "Continue with
    // Google" and bring them to the front so login can complete.
    this._browser.on("targetcreated", async (target) => {
      if (target.type() === "page" && !this._authTarget) {
        this._authTarget = target;
        try {
          const pg = await target.page();
          await pg?.bringToFront();
        } catch {
          /* best effort */
        }
      }
    });

    this._page = await this._browser.newPage();
    this._page.setDefaultTimeout(60000);
    // Mask navigator.webdriver for the page context.
    await this._page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator, "webdriver", { get: () => undefined });
    });
    // Re-apply an imported session cookie jar so this profile starts logged in.
    if (this._cookieJar.length) {
      try {
        await this._page.setCookie(...this._cookieJar);
      } catch (e) {
        console.warn("  ! cookie apply failed (continuing):", e.message);
      }
    }
    await this._page.goto(this.spec.url, { waitUntil: "domcontentloaded" });
  }

  /**
   * Capture the session cookies currently held by this profile's browser,
   * filtered to the provider domain (+ google.com SSO cookies). Call this after
   * a manual sign-in so the session can be persisted in the encrypted vault.
   */
  async captureSessionCookies() {
    if (!this._page) return [];
    const all = await this._page.cookies().catch(() => []);
    const host = new URL(this.spec.url).hostname.toLowerCase().replace(/^www\./, "");
    return all.filter((c) => {
      const d = String(c.domain || "").toLowerCase().replace(/^\./, "");
      return d === host || d.endsWith("." + host) || d === "google.com" || d.endsWith(".google.com");
    });
  }

  async healthCheck() {
    try {
      await this._launch();
      return { ok: true, note: `${this.spec.note} browser session ready (log in manually if prompted).` };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  async send(prompt) {
    await this._launch();
    const page = this._page;
    const { spec } = this;
    // Focus and type the prompt
    const composer = await page.waitForSelector(spec.composer, { timeout: 45000 });
    await composer.click();
    await page.keyboard.type(prompt, { delay: 2 });
    // Send
    try {
      const sendBtn = await page.$(spec.send);
      if (sendBtn) await sendBtn.click();
      else await page.keyboard.press("Enter");
    } catch {
      await page.keyboard.press("Enter");
    }
    // Wait for the newest assistant turn (naive: wait for a stable period)
    await new Promise((r) => setTimeout(r, 3000));
    const text = await page.evaluate(() => {
      const els = Array.from(document.querySelectorAll("div, span, p"));
      const last = els.filter((e) => {
        const t = (e.innerText || "").trim();
        return t.length > 60 && !e.querySelector("textarea");
      }).pop();
      return last ? last.innerText.trim() : "";
    });
    return { content: text || "(empty response — page may need attention)" };
  }

  async dispose() {
    if (this._browser) {
      await this._browser.close();
      this._browser = null;
      this._page = null;
    }
  }
}

export class ClaudeWebProvider extends WebProvider {
  static key = "claude";
  static providerKey = "claude";
}

export class ChatGPTWebProvider extends WebProvider {
  static key = "chatgpt";
  static providerKey = "chatgpt";
}

export class GeminiWebProvider extends WebProvider {
  static key = "gemini";
  static providerKey = "gemini";
}
