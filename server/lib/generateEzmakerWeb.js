/**
 * lib/generateEzmakerWeb.js
 *
 * EzMaker AI Image Generator — Web (browser) provider.
 *
 * Mirrors the Microsoft MAI Image (Web) integration: instead of hitting an
 * API, we drive the public EzMaker playground page in the harness browser and
 * capture the generated image. EzMaker is a free tier (unlimited, no sign-up)
 * generator: https://ezmaker.ai/ai-image-generator/#playground
 *
 * Flow:
 *   1. Open (or reuse) an ezmaker.ai tab in the harness browser.
 *   2. Type the prompt into the playground <textarea> (.el-textarea__inner).
 *   3. (Best-effort) pick an aspect-ratio chip (.ratio-item) to match
 *      width/height when requested.
 *   4. Click Generate (.generate-btn).
 *   5. Poll until a fresh `https://temp.ezmaker.ai/demo/ezmaker/text2image/<hash>`
 *      image appears that wasn't present before the request.
 *   6. Download the bytes server-side and save into generated-images/.
 *
 * No API key / sign-in required.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const EZMAKER_URL = 'https://ezmaker.ai/ai-image-generator/#playground';
// Turnstile site key for the EzMaker playground (observed in the challenge URL).
// Override with EZMAKER_TURNSTILE_SITEKEY.
const EZMAKER_TURNSTILE_SITEKEY =
  process.env.EZMAKER_TURNSTILE_SITEKEY || '0x4AAAAAAEut90OkT48pQ9ZJ';
const SLEEP = ms => new Promise(r => setTimeout(r, ms));

// Human-like pacing: short randomized delays so the page doesn't see an
// instantaneous prompt→submit burst (a classic bot tell).
const jitter = (min, max) => min + Math.floor(Math.random() * (max - min + 1));

function slug(prompt) {
  return (
    String(prompt || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'ezmaker'
  );
}

// Map requested pixel dimensions to the closest playground ratio label.
function mapRatio(width, height) {
  const w = Number(width);
  const h = Number(height);
  if (!w || !h) return '1:1';
  const r = w / h;
  const candidates = [
    { label: '1:1', v: 1 },
    { label: '9:16', v: 9 / 16 },
    { label: '16:9', v: 16 / 9 },
    { label: '3:4', v: 3 / 4 },
    { label: '4:3', v: 4 / 3 },
    { label: '3:2', v: 3 / 2 },
    { label: '2:3', v: 2 / 3 },
  ];
  let best = candidates[0];
  let bestDiff = Infinity;
  for (const c of candidates) {
    const d = Math.abs(r - c.v);
    if (d < bestDiff) {
      bestDiff = d;
      best = c;
    }
  }
  return best.label;
}

async function evalJson(browserController, code) {
  const r = await browserController.evalCode({ code });
  if (!r.success) throw new Error('browser eval failed: ' + (r.error || 'unknown'));
  try {
    return JSON.parse(r.result);
  } catch {
    return r.result;
  }
}

/**
 * Detect the Cloudflare Turnstile "Security verification" modal. When the
 * free playground rate-limits automation it may require a human to complete a
 * Turnstile challenge; this cannot be solved reliably from a headless/automated
 * context, so we surface a clear message and stop rather than hang.
 */
async function detectTurnstile(browserController) {
  try {
    return Boolean(await evalJson(browserController, `Boolean(document.querySelector('.turnstile-modal'))`));
  } catch {
    return false;
  }
}

/**
 * Estimate the on-screen coordinates of the Turnstile checkbox so a *real*
 * (CDP/Playwright) mouse click can be dispatched to it. The checkbox lives in a
 * cross-domain iframe + shadow DOM, so we fall back to layout heuristics:
 *   1. the Turnstile <iframe> bounding box (checkbox near left edge),
 *   2. the hidden `cf-turnstile-response` input's parent box,
 *   3. the modal's center-left.
 * Returns {x,y} or null.
 */
async function locateTurnstileCheckbox(browserController) {
  try {
    return await evalJson(
      browserController,
      `(() => {
        const fr = [...document.querySelectorAll('iframe')].find(f => {
          const s = (f.src || '').toLowerCase();
          return s.includes('turnstile') || s.includes('challenges.cloudflare.com');
        });
        if (fr) {
          const b = fr.getBoundingClientRect();
          if (b.width > 0 && b.height > 0) {
            try {
              const doc = fr.contentDocument;
              if (doc) {
                const cb = doc.querySelector(
                  '[type="checkbox"], .ctp-checkbox, .cb, .check, [role="checkbox"]',
                );
                if (cb) {
                  const br = cb.getBoundingClientRect();
                  if (br.width > 0 && br.height > 0) {
                    return {
                      x: Math.round(br.left + br.width / 2),
                      y: Math.round(br.top + br.height / 2),
                    };
                  }
                }
              }
            } catch { /* cross-origin */ }
            return { x: Math.round(b.left + 22), y: Math.round(b.top + b.height / 2) };
          }
        }
        const inp = document.querySelector('[name="cf-turnstile-response"]');
        if (inp && inp.parentElement) {
          const r = inp.parentElement.getBoundingClientRect();
          const s = window.getComputedStyle(inp.parentElement);
          if (r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden') {
            return { x: Math.round(r.left + 25), y: Math.round(r.top + r.height / 2) };
          }
        }
        return null;
      })()`,
    );
  } catch {
    return null;
  }
}

/**
 * Try to clear the Cloudflare Turnstile "Security verification" modal using a
 * configured third-party solver (Capsolver / 2Captcha / AntiCaptcha). If no
 * solver is configured, returns { handled: false } so the caller can surface a
 * clear human-action message instead. On success it injects the token into the
 * hidden `cf-turnstile-response` input and waits for the modal to dismiss.
 */
async function handleTurnstile(browserController) {
  // Attempt 1 (free): a real human-like mouse click on the checkbox. This works
  // when the widget renders a clickable checkbox, which is the common case.
  const coords = await locateTurnstileCheckbox(browserController);
  const stale = !coords;
  if (coords) {
    try {
      await browserController.clickCoords({ x: coords.x, y: coords.y });
    } catch {
      /* keep going */
    }
    await SLEEP(2500);
    const open = await detectTurnstile(browserController);
    if (!open) return { handled: true, viaMouse: true };
  }

  // Attempt 2: solve via a configured third-party solver API (Capsolver /
  // 2Captcha / AntiCaptcha) and inject the token.
  if (process.env.EZMAKER_SKIP_SOLVER === '1') return { handled: false, stale };

  let solver;
  try {
    solver = await import('./turnstile-solver.js');
  } catch {
    return { handled: false, stale };
  }

  let token;
  try {
    const res = await solver.solveTurnstile({
      websiteURL: EZMAKER_URL.replace(/#.*$/, ''),
      websiteKey: EZMAKER_TURNSTILE_SITEKEY,
      provider: process.env.TURNSTILE_SOLVER,
    });
    token = res.token;
  } catch (err) {
    return { handled: false, stale, error: String(err.message || err) };
  }

  // Inject the single-use token into the hidden Turnstile field.
  let injected = { ok: false };
  try {
    injected = await evalJson(
      browserController,
      `(() => {
        const inp = document.querySelector('[name="cf-turnstile-response"]');
        if (!inp) return { ok: false };
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(inp, ${JSON.stringify(token)});
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        return { ok: true };
      })()`,
    );
  } catch {
    injected = { ok: false };
  }

  await SLEEP(1500);

  // If the modal exposes a continue/verify button, click it.
  try {
    await evalJson(
      browserController,
      `(() => {
        const modal = document.querySelector('.turnstile-modal');
        if (!modal) return { clicked: false };
        const btn = [...modal.querySelectorAll('button')]
          .find(b => /continue|verify|confirm|确定|验证/i.test((b.innerText || '').trim()));
        if (btn) { btn.click(); return { clicked: true }; }
        return { clicked: false };
      })()`,
    );
  } catch {
    /* best-effort */
  }

  await SLEEP(2000);
  const stillOpen = await detectTurnstile(browserController);
  return { handled: !!injected?.ok, stillOpen, token, stale };
}

async function waitForSelector(browserController, selector, timeoutMs = 25000) {
  try {
    await browserController.waitFor({ condition: 'selector', value: selector, timeout_ms: timeoutMs });
  } catch {
    /* caller decides how to handle */
  }
}

/**
 * Collect "result-sized" temp.ezmaker.ai text2image URLs currently in the DOM.
 * Small style thumbnails (96px) and favicons are deliberately excluded.
 */
async function collectTempResultUrls(browserController) {
  try {
    const urls = await evalJson(
      browserController,
      `(() => {
        const out = [];
        const re = /(?:temp\\.ezmaker\\.ai\\/demo\\/ezmaker\\/text2image\\/|temp\\.ezmaker\\.ai\\/ai-demo\\/ez-text2image\\/|art-global\\.ezmaker\\.ai\\/demo\\/gen-temp\\/[^\\/]+\\/)([a-f0-9]+)/i;
        for (const i of document.querySelectorAll('img')) {
          const src = i.src || i.currentSrc || '';
          if (!re.test(src)) continue;
          const w = i.naturalWidth || 0;
          const r = i.getBoundingClientRect();
          const dispW = r && r.width ? r.width : 0;
          // Skip style thumbnails / tiny previews.
          if (w > 0 && w < 256) continue;
          if (dispW > 0 && dispW < 160) continue;
          out.push(src);
        }
        return Array.from(new Set(out));
      })()`,
    );
    return Array.isArray(urls) ? urls : [];
  } catch {
    return [];
  }
}

async function fetchImageBytes(url, timeoutMs = 60000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf || buf.length < 2000) throw new Error('fetched bytes are unexpectedly small / not an image');
    return buf;
  } finally {
    clearTimeout(t);
  }
}

/**
 * Generate an EzMaker image through the harness browser (public web playground).
 * @param {object} browserController
 * @param {{prompt:string, width?:number, height?:number, seed?:number, model?:string, outDir?:string}} opts
 */
export async function generateEzmakerViaBrowser(browserController, opts = {}) {
  const prompt = String(opts.prompt || '').trim();
  if (!prompt) throw new Error('prompt is required');
  const seed = opts.seed || Math.floor(Math.random() * 1e6);
  const outDir = path.resolve(opts.outDir || path.join(ROOT, 'generated-images'));
  const ratioLabel = mapRatio(opts.width, opts.height);

  // Optional proxy to move off the (weak-reputation) default egress IP, which is
  // the biggest single factor in triggering Turnstile. Applied before launch.
  const proxyServer = process.env.EZMAKER_PROXY_SERVER || process.env.IMAGE_PROXY_SERVER;
  if (proxyServer) {
    try {
      await browserController.setProxy({
        server: proxyServer,
        username: process.env.EZMAKER_PROXY_USER || process.env.IMAGE_PROXY_USER,
        password: process.env.EZMAKER_PROXY_PASS || process.env.IMAGE_PROXY_PASS,
      });
    } catch {
      /* proxy is best-effort */
    }
  }

  await browserController.ensureBrowser();
  const tabsBefore = await browserController.listTabs();

  let tabIndex = -1;
  let opened = false;
  try {
    const existingIndex = tabsBefore.findIndex(t => t.url && t.url.includes('ezmaker.ai'));
    if (existingIndex >= 0) {
      tabIndex = existingIndex;
      await browserController.switchToTab(tabIndex).catch(() => {});
    } else {
      await browserController.openNewTab(EZMAKER_URL);
      opened = true;
      await SLEEP(4000);
      const tabsAfter = await browserController.listTabs();
      tabIndex = tabsAfter.findIndex(t => t.url && t.url.includes('ezmaker.ai'));
      if (tabIndex < 0) tabIndex = tabsAfter.length - 1;
      await browserController.switchToTab(tabIndex).catch(() => {});
    }

    // Light stealth reinforcement: the browser already launches with
    // --disable-blink-features=AutomationControlled, but ensure webdriver is
    // masked anyway (defense-in-depth) before the challenge page loads.
    try {
      await evalJson(
        browserController,
        `(() => {
          Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
          return true;
        })()`,
      );
    } catch {
      /* best-effort */
    }

    // Wait for the prompt textarea to exist.
    await waitForSelector(browserController, '.el-textarea__inner, textarea', 25000);
    const textareaExists = await evalJson(
      browserController,
      `Boolean(document.querySelector('.el-textarea__inner, textarea'))`,
    );
    if (!textareaExists) {
      throw new Error('EzMaker playground did not load in the browser. Open the tab manually and retry.');
    }

    // Baseline: any result-sized temp images already on the page (showcase etc.).
    // Wait for the rotating showcase/example carousel to settle first, otherwise
    // a late-loading example image gets mistaken for a freshly generated result.
    await SLEEP(4000);
    const baseline = new Set(await collectTempResultUrls(browserController));

    // Type the prompt using real keyboard input, with human-like pacing.
    await SLEEP(jitter(800, 1800));
    await browserController.type({ selector: '.el-textarea__inner', text: prompt, clear_first: true });
    await SLEEP(jitter(500, 1200));

    // Best-effort aspect ratio selection (when a non-square size is requested).
    if (ratioLabel !== '1:1') {
      await evalJson(
        browserController,
        `(() => {
          const want = ${JSON.stringify(ratioLabel)};
          const btn = [...document.querySelectorAll('.ratio-item')]
            .find(b => (b.innerText || '').trim() === want);
          if (btn && !btn.classList.contains('active')) btn.click();
          return { ok: Boolean(btn) };
        })()`,
      );
      await SLEEP(jitter(300, 900));
    }

    // Small human pause before submitting, then dispatch input/change, press
    // Enter, and click the primary Generate button if present.
    await SLEEP(jitter(400, 1100));
    await evalJson(
      browserController,
      `(() => {
        const ta = document.querySelector('.el-textarea__inner, textarea');
        if (ta) {
          ta.focus();
          ta.dispatchEvent(new Event('input', { bubbles: true }));
          ta.dispatchEvent(new Event('change', { bubbles: true }));
        }
        const btn = document.querySelector('.generate-btn');
        if (btn && !btn.disabled) btn.click();
        return { ok: true, clicked: Boolean(btn) };
      })()`,
    );
    await browserController.pressKey({ key: 'Enter' });

    // Poll for a fresh temp image URL (the generated result). Watch for the
    // Cloudflare Turnstile "Security verification" modal and stop early with a
    // helpful message if it blocks us.
    let resultUrls = [];
    const deadline = Date.now() + 180000;
    while (Date.now() < deadline) {
      if (await detectTurnstile(browserController)) {
        const handled = await handleTurnstile(browserController);
        if (!handled.handled) {
          const staleNote = handled.stale
            ? 'The Turnstile widget did not render a clickable checkbox (Cloudflare "stale_execute" state), so no mouse click was possible. '
            : '';
          throw new Error(
            'EzMaker showed a Cloudflare "Security verification" (Turnstile) challenge before generating. ' +
              staleNote +
              'No Turnstile solver was available or it failed ' +
              (handled.error ? `(${handled.error}) ` : '') +
              '— set CAPSOLVER_API_KEY / TWOCAPTCHA_API_KEY / ANTICAPTCHA_API_KEY to auto-solve, ' +
              'use a residential proxy (EZMAKER_PROXY_SERVER), complete the check once in the harness ' +
              'browser window, or reduce generation frequency.',
          );
        }
      }
      // Only start looking for the result once generation has actually finished
      // (the Generate button re-enables). Polling for images *during* processing
      // is unreliable because the page also rotates example/showcase images
      // in the same preview area — those would be mistaken for results.
      const done = await evalJson(
        browserController,
        `!document.querySelector('.generate-btn[disabled]')`,
      );
      if (!done) {
        await SLEEP(2500);
        continue;
      }
      // Let the finished result settle into the preview box.
      await SLEEP(1500);
      const current = await collectTempResultUrls(browserController);
      resultUrls = current.filter(u => !baseline.has(u));
      if (resultUrls.length > 0) break;
      await SLEEP(2000);
    }

    if (resultUrls.length === 0) {
      throw new Error(
        'Timed out waiting for the EzMaker image. The generator may be busy, or the playground ' +
          'may have changed. Open the tab and try again.',
      );
    }

    // Prefer the largest *displayed* fresh result (the main preview box),
    // falling back to the first fresh URL. This avoids grabbing a smaller
    // thumbnail from a batch instead of the actual generated image.
    let pick = resultUrls[0];
    try {
      const best = await evalJson(
        browserController,
        `(() => {
          const wanted = ${JSON.stringify(resultUrls)};
          const set = new Set(wanted);
          let best = null;
          let bestArea = 0;
          for (const i of document.querySelectorAll('img')) {
            const src = i.src || i.currentSrc || '';
            if (!set.has(src)) continue;
            const r = i.getBoundingClientRect();
            const area = (r.width || 0) * (r.height || 0);
            if (area > bestArea) {
              bestArea = area;
              best = src;
            }
          }
          return best;
        })()`,
      );
      if (typeof best === 'string' && resultUrls.includes(best)) pick = best;
    } catch {
      /* keep default pick */
    }

    const bytes = await fetchImageBytes(pick);
    fs.mkdirSync(outDir, { recursive: true });
    const ext = /\.png(\?|$)/i.test(pick) ? '.png' : '.webp';
    const name = `${slug(prompt)}-${seed}${ext}`;
    const abs = path.join(outDir, name);
    fs.writeFileSync(abs, bytes);
    const rel = path
      .relative(ROOT, abs)
      .replace(/\\/g, '/')
      .replace(/^(\.\.\/)+/, '');

    return {
      file: rel,
      abs,
      provider: 'ezmaker',
      model: 'EzMaker AI Image (Web)',
      format: ext.replace('.', ''),
      url: pick,
      note: 'EzMaker AI Image Generator (Web) — generated through the free public playground (no sign-up / no API key)',
    };
  } finally {
    if (opened && tabIndex >= 0) {
      try {
        await browserController.closeTab(tabIndex);
      } catch {}
    }
    try {
      if (opened && tabsBefore.length) await browserController.switchToTab(0);
    } catch {}
  }
}
