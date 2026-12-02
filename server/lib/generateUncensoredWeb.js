import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const UNCENSORED_URL = 'https://uncensored.com/ai/image-generator';
const SLEEP = (ms) => new Promise((r) => setTimeout(r, ms));

function slug(prompt) {
  return (
    String(prompt || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'uncensored'
  );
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

async function findDownloadedFile() {
  const base = os.tmpdir();
  let dirs = [];
  try {
    dirs = fs.readdirSync(base, { withFileTypes: true });
  } catch {
    return null;
  }
  const now = Date.now();
  let best = null;
  for (const e of dirs) {
    if (!e.isDirectory() || !e.name.startsWith('playwright-artifacts-')) continue;
    const dir = path.join(base, e.name);
    let files = [];
    try {
      files = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const f of files) {
      const full = path.join(dir, f);
      let st;
      try {
        st = fs.statSync(full);
      } catch {
        continue;
      }
      if (st.isFile() && st.size > 20000 && now - st.mtimeMs < 180000) {
        if (!best || st.mtimeMs > best.mtimeMs) best = { full, size: st.size, mtimeMs: st.mtimeMs };
      }
    }
  }
  return best;
}

// Best-effort: map an Uncensored model id to the web UI model button label.
// The generator defaults to "GPT Image 1.5"; if a known label matches we click
// it, otherwise we leave the current selection alone.
function webModelLabelFor(modelId) {
  const id = String(modelId || '');
  if (/gpt-image/.test(id)) return 'GPT Image 1.5';
  if (/seedream/.test(id)) return 'Seedream';
  if (/flux/.test(id)) return 'FLUX';
  if (/nano-banana/.test(id)) return 'Nano Banana';
  if (/wan/.test(id)) return 'Wan';
  if (/realism/.test(id)) return 'Realism';
  if (/z-image/.test(id)) return 'Z Image';
  if (/h3/.test(id)) return 'H3 Image';
  return null;
}

async function acceptAgeGateIfAny(browserController) {
  try {
    await evalJson(
      browserController,
      `(() => {
        const btns = [...document.querySelectorAll('button')];
        const hit = btns.find(b => /I confirm that I am 18\\+|I am 18\\+|Confirm age|Enter/i.test((b.textContent||'') + ' ' + (b.getAttribute('aria-label')||''))) || btns.find(b => /confirm|continue/i.test((b.textContent||'').trim()));
        if (hit) { hit.click(); return { ok:true }; }
        return { ok:false };
      })()`,
    );
  } catch {}
}

/**
 * Generate an Uncensored AI image through the harness browser (web UI).
 * The web app generates via internal.chatuncensored.ai/v2/image-gen, which is
 * reachable even when the api.uncensored.com host is filtered.
 * Requires the harness browser to be signed in to uncensored.com.
 * @param {object} browserController
 * @param {{prompt:string, width?:number, height?:number, seed?:number, model?:string, outDir?:string}} opts
 */
export async function generateUncensoredViaBrowser(browserController, opts = {}) {
  const prompt = String(opts.prompt || '').trim();
  if (!prompt) throw new Error('prompt is required');
  const seed = opts.seed || Math.floor(Math.random() * 1e6);
  const outDir = path.resolve(opts.outDir || path.join(ROOT, 'generated-images'));

  await browserController.ensureBrowser();
  const tabsBefore = await browserController.listTabs();

  let uncTabIndex = -1;
  let opened = false;
  try {
    const existingIndex = tabsBefore.findIndex((t) => t.url && t.url.includes('uncensored.com'));
    if (existingIndex >= 0) {
      uncTabIndex = existingIndex;
      await browserController.switchToTab(uncTabIndex).catch(() => {});
      // Force navigation to the image generator route.
      await evalJson(browserController, `(() => { if (location.href !== ${JSON.stringify(UNCENSORED_URL)}) location.href = ${JSON.stringify(UNCENSORED_URL)}; return { ok:true }; })()`).catch(() => {});
    } else {
      await browserController.openNewTab(UNCENSORED_URL);
      opened = true;
      await SLEEP(2500);
      const tabsAfter = await browserController.listTabs();
      uncTabIndex = tabsAfter.findIndex((t) => t.url && t.url.includes('uncensored.com'));
      if (uncTabIndex < 0) uncTabIndex = tabsAfter.length - 1;
      await browserController.switchToTab(uncTabIndex).catch(() => {});
    }

    await acceptAgeGateIfAny(browserController);

    // Wait for the image composer to exist.
    let composerReady = false;
    try {
      await browserController.waitFor({
        condition: 'selector',
        value: 'textarea[placeholder*="Describe"], textarea[placeholder*="ready"]',
        timeout_ms: 30000,
      });
      composerReady = true;
    } catch {}

    if (!composerReady) {
      throw new Error(
        'Could not find the Uncensored image composer. Make sure you are signed in ' +
          'to uncensored.com in the Harness browser (look for the account menu in the ' +
          'top-left), then retry.',
      );
    }

    // Select the intended model when a label maps to an available UI button.
    const wantedLabel = webModelLabelFor(opts.model);
    if (wantedLabel) {
      await evalJson(
        browserController,
        `(() => {
          const btns = [...document.querySelectorAll('button')];
          const b = btns.find(x => (x.textContent||'').trim().toLowerCase() === ${JSON.stringify(wantedLabel.toLowerCase())} && (x.offsetWidth||x.offsetHeight));
          if (b) { b.click(); return { ok:true }; }
          return { ok:false };
        })()`,
      ).catch(() => {});
      await SLEEP(500);
    }

    // Type the prompt into the composer.
    await browserController.type({
      selector: 'textarea[placeholder*="Describe"]',
      text: prompt,
      clear_first: true,
    }).catch(async () => {
      // Fallback: set value + dispatch input events.
      await evalJson(
        browserController,
        `(() => {
          const ta = document.querySelector('textarea[placeholder*="Describe"]') || document.querySelector('textarea[placeholder*="ready"]');
          if (!ta) return { ok:false };
          const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
          setter.call(ta, ${JSON.stringify(prompt)});
          ta.dispatchEvent(new Event('input', { bubbles:true }));
          ta.dispatchEvent(new Event('change', { bubbles:true }));
          return { ok:true };
        })()`,
      );
    });
    await SLEEP(300);

    // Submit: click the Generate button.
    await evalJson(
      browserController,
      `(() => {
        const btns = [...document.querySelectorAll('button')];
        const g = btns.find(b => (b.textContent||'').trim().startsWith('Generate') && (b.offsetWidth||b.offsetHeight));
        let clicked = false;
        if (g) { g.click(); clicked = true; }
        return { ok:true, clicked };
      })()`,
    );

    // Poll for the result image (blob: or a media.chatuncensored.ai URL).
    let src = null;
    const deadline = Date.now() + 220000;
    while (Date.now() < deadline) {
      try {
        const check = await evalJson(
          browserController,
          `(() => {
            const imgs = [...document.querySelectorAll('img')];
            const urls = imgs.map(i => i.src || i.currentSrc || '')
              .concat(imgs.flatMap(i => (i.srcset || '').split(',').map(s => s.trim().split(' ')[0] || '')));
            const hit = urls.find(s => s.startsWith('blob:') || (s.includes('chatuncensored') && !s.includes('/icons/')));
            return { src: hit || null };
          })()`,
        );
        if (check.src) {
          src = check.src;
          break;
        }
      } catch {}
      await SLEEP(2500);
    }
    if (!src) {
      throw new Error('Timed out waiting for the Uncensored image (is it generating? Are you signed in?).');
    }

    // Capture the image bytes in-page.
    let b64 = null;
    try {
      b64 = await evalJson(
        browserController,
        `(async () => {
          const imgs = [...document.querySelectorAll('img')];
          const u = imgs.map(i => i.src || i.currentSrc || '')
            .concat(imgs.flatMap(i => (i.srcset || '').split(',').map(s => s.trim().split(' ')[0] || '')))
            .find(s => s.startsWith('blob:') || (s.includes('chatuncensored') && !s.includes('/icons/')));
          if (!u) return null;
          const res = await fetch(u);
          const blob = await res.blob();
          return await new Promise((resolve) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result);
            reader.readAsDataURL(blob);
          });
        })()`,
      );
    } catch {}

    const isB64Valid = typeof b64 === 'string' && b64.startsWith('data:image/');

    let dl = null;
    if (!isB64Valid) {
      await evalJson(
        browserController,
        `(() => {
          const imgs = [...document.querySelectorAll('img')];
          const u = imgs.map(i => i.src || i.currentSrc || '')
            .concat(imgs.flatMap(i => (i.srcset || '').split(',').map(s => s.trim().split(' ')[0] || '')))
            .find(s => s.startsWith('blob:') || (s.includes('chatuncensored') && !s.includes('/icons/')));
          if (!u) return { ok:false };
          const a = document.createElement('a'); a.href = u; a.download = 'uncensored-web-' + Date.now() + '.png';
          document.body.appendChild(a); a.click(); setTimeout(() => a.remove(), 1200); return { ok:true };
        })()`,
      );
      for (let i = 0; i < 6 && !dl; i++) {
        await SLEEP(2500);
        dl = await findDownloadedFile();
      }
      if (!dl) throw new Error('The generated image did not appear on disk in time.');
    }

    fs.mkdirSync(outDir, { recursive: true });
    let ext = '.png';
    let base64 = '';
    if (isB64Valid) {
      const m = /^data:image\/([a-zA-Z0-9+.-]+);base64,(.*)$/.exec(String(b64));
      if (m) {
        ext = '.' + (m[1] === 'jpeg' ? 'jpg' : m[1]);
        base64 = m[2];
      }
    }
    const name = `${slug(prompt)}-${seed}${ext}`;
    const abs = path.join(outDir, name);
    if (isB64Valid && base64) {
      fs.writeFileSync(abs, Buffer.from(base64, 'base64'));
    } else {
      fs.copyFileSync(dl.full, abs);
    }
    const rel = path
      .relative(ROOT, abs)
      .replace(/\\/g, '/')
      .replace(/^(\.\.\/)+/, '');

    return {
      file: rel,
      abs,
      provider: 'uncensored',
      model: (wantedLabel || 'GPT Image 1.5') + ' (Web)',
      format: ext.replace('.', ''),
      url: '',
      note: 'Uncensored AI Image (Web) — generated through your signed-in uncensored.com browser session',
    };
  } finally {
    if (opened && uncTabIndex >= 0) {
      try {
        await browserController.closeTab(uncTabIndex);
      } catch {}
    }
    try {
      if (opened && tabsBefore.length) await browserController.switchToTab(0);
    } catch {}
  }
}
