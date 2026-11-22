import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAI_URL = 'https://microsoft.ai/models/mai-image-2-7/';
const SLEEP = (ms) => new Promise((r) => setTimeout(r, ms));

function slug(prompt) {
  return (
    String(prompt || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'mai'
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

async function closePermissionDialogs(browserController) {
  try {
    const tabs = await browserController.listTabs();
    let changed = false;
    for (let i = 0; i < tabs.length; i++) {
      if (tabs[i].url && tabs[i].url.startsWith('edge://permission')) {
        await browserController.closeTab(i).catch(() => {});
        changed = true;
      }
    }
    return changed;
  } catch {
    return false;
  }
}

function modelLabelFor(modelId) {
  return /flash/i.test(String(modelId || '')) ? 'MAI Image 2.7 Flash' : 'MAI Image 2.7';
}

/**
 * Generate a Microsoft MAI image through the harness browser (web UI).
 * Requires the harness browser to be signed into a Microsoft account.
 * @param {object} browserController
 * @param {{prompt:string, width?:number, height?:number, seed?:number, model?:string, outDir?:string}} opts
 */
export async function generateMaiViaBrowser(browserController, opts = {}) {
  const prompt = String(opts.prompt || '').trim();
  if (!prompt) throw new Error('prompt is required');
  const seed = opts.seed || Math.floor(Math.random() * 1e6);
  const outDir = path.resolve(opts.outDir || path.join(ROOT, 'generated-images'));

  await browserController.ensureBrowser();
  const tabsBefore = await browserController.listTabs();

  let maiTabIndex = -1;
  let opened = false;
  try {
    await browserController.openNewTab(MAI_URL);
    opened = true;
    await SLEEP(3000);

    const tabsAfter = await browserController.listTabs();
    maiTabIndex = tabsAfter.findIndex((t) => t.url && t.url.includes('microsoft.ai'));
    if (maiTabIndex < 0) maiTabIndex = tabsAfter.length - 1;
    // Ensure the MAI tab is the active one before driving it.
    await browserController.switchToTab(maiTabIndex).catch(() => {});

    // Wait for the editor to exist.
    try {
      await browserController.waitFor({
        condition: 'selector',
        value: 'textarea[name=prompt]',
        timeout_ms: 20000,
      });
    } catch {}

    // Signed-in gate.
    const body = await evalJson(browserController, `String(document.body.innerText || '')`);
    if (!/Signed in as/i.test(body)) {
      throw new Error(
        'You are not signed into Microsoft in the Harness browser. ' +
          'Open the browser tab, click "Log in" on microsoft.ai and sign in once — then MAI (Web) will generate.'
      );
    }

    // Select the intended model (the UI defaults to Flash).
    const modelId = opts.model || 'microsoft/mai-image-2.7-flash';
    const wantedLabel = modelLabelFor(modelId);
    await evalJson(
      browserController,
      `(() => {
        const sel = document.querySelector('select[name=model]');
        if (!sel) return { ok:false, reason:'no model select' };
        const opt = [...sel.options].find(o => (o.textContent || '').trim() === ${JSON.stringify(wantedLabel)});
        if (opt) {
          sel.value = opt.value;
          sel.dispatchEvent(new Event('change', { bubbles:true }));
        }
        return { ok:true };
      })()`
    );
    await SLEEP(500);

    // Type the prompt using real keyboard input.
    await browserController.type({ selector: 'textarea[name=prompt]', text: prompt, clear_first: true });

    // Submit — press Enter in the focused textarea (real key).
    await evalJson(
      browserController,
      `(() => { const ta = document.querySelector('textarea[name=prompt]'); if (ta) ta.focus(); return { ok:true }; })()`
    );
    await browserController.pressKey({ key: 'Enter' });

    // Poll for the result blob.
    let blob = null;
    const deadline = Date.now() + 150000;
    while (Date.now() < deadline) {
      try {
        const check = await evalJson(
          browserController,
          `(() => {
            const imgEls = [...document.querySelectorAll('img')];
            const urls = imgEls.map(i => i.src || i.currentSrc || '')
              .concat(imgEls.flatMap(i => (i.srcset || '').split(',').map(s => s.trim().split(' ')[0] || '')));
            const b = urls.find(s => s.startsWith('blob:'));
            return { blob: b || null };
          })()`
        );
        if (check.blob) {
          blob = check.blob;
          break;
        }
      } catch {
        // Page context may have been hijacked by a permission dialog.
        if (await closePermissionDialogs(browserController)) {
          try {
            await browserController.switchToTab(maiTabIndex);
          } catch {}
        }
      }
      await SLEEP(2000);
    }
    if (!blob) {
      throw new Error('Timed out waiting for the MAI image (is the model generating? Are you signed in?).');
    }

    // Capture the blob bytes in-page (primary path).
    let b64 = null;
    try {
      b64 = await evalJson(
        browserController,
        `(async () => {
          const imgEls = [...document.querySelectorAll('img')];
          const src = imgEls.map(i => i.src || i.currentSrc || '')
            .concat(imgEls.flatMap(i => (i.srcset || '').split(',').map(s => s.trim().split(' ')[0] || '')))
            .find(s => s.startsWith('blob:'));
          if (!src) return null;
          const res = await fetch(src);
          const buf = await res.arrayBuffer();
          const bytes = new Uint8Array(buf);
          let bin = ''; const chunk = 0x8000;
          for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
          return 'data:image/png;base64,' + btoa(bin);
        })()`
      );
    } catch {}

    let dl = null;
    if (!b64) {
      // Fallback: native download -> temp file.
      await evalJson(
        browserController,
        `(() => {
          const b = [...document.querySelectorAll('img')].map(i => i.src || i.currentSrc || '').find(s => s.startsWith('blob:'));
          const a = document.createElement('a'); a.href = b; a.download = 'mai-web-' + Date.now() + '.png';
          document.body.appendChild(a); a.click(); setTimeout(() => a.remove(), 1200); return { ok:true };
        })()`
      );
      for (let i = 0; i < 6 && !dl; i++) {
        await SLEEP(2500);
        dl = await findDownloadedFile();
      }
      if (!dl) throw new Error('The generated image did not appear on disk in time.');
    }

    fs.mkdirSync(outDir, { recursive: true });
    const ext = '.png';
    const name = `${slug(prompt)}-${seed}${ext}`;
    const abs = path.join(outDir, name);
    if (b64) {
      const base64 = String(b64).split(',')[1] || '';
      fs.writeFileSync(abs, Buffer.from(base64, 'base64'));
    } else {
      fs.copyFileSync(dl.full, abs);
    }
    const rel = path.relative(ROOT, abs).replace(/\\/g, '/');

    return {
      file: rel,
      abs,
      provider: 'mai',
      model: `${wantedLabel} (Web)`,
      format: ext.replace('.', ''),
      url: '',
      note: 'Microsoft MAI Image (Web) — generated through your signed-in Microsoft browser session',
    };
  } finally {
    if (opened && maiTabIndex >= 0) {
      try {
        await browserController.closeTab(maiTabIndex);
      } catch {}
    }
    try {
      if (tabsBefore.length) await browserController.switchToTab(0);
    } catch {}
  }
}
