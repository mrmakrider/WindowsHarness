// Verify the dist/ui build is in sync with public/ for all mirrored assets.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(here, '../public');
const DST = path.resolve(here, '../dist/ui');

// 1. Mirrored folders must be byte-identical (js, src, vendor, images).
const mirroredFolders = ['js', 'src', 'vendor', 'images'];
let total = 0;
let missing = 0;
let mismatches = 0;
for (const f of mirroredFolders) {
  const s = path.join(SRC, f);
  if (!fs.existsSync(s)) continue;
  const walk = dir => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        walk(p);
        continue;
      }
      total++;
      const r = path.relative(SRC, p);
      const dp = path.join(DST, r);
      if (!fs.existsSync(dp)) {
        console.log('MISSING in dist:', r);
        missing++;
        continue;
      }
      if (!fs.readFileSync(p).equals(fs.readFileSync(dp))) {
        console.log('DIFFERS:', r);
        mismatches++;
      }
    }
  };
  walk(s);
}
console.log(`\n[mirror] scanned=${total} missing=${missing} mismatches=${mismatches}`);

// 2. All CSS files referenced by public/index.html must be present in the bundle.
const html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
const cssRefs = [...html.matchAll(/href="css\/([^"?]+)\.css/g)].map(m => m[1]);
const bundle = fs.readFileSync(path.join(DST, 'assets', fs.readdirSync(path.join(DST, 'assets')).find(f => f.endsWith('.css'))), 'utf8');
let cssOk = 0;
for (const name of cssRefs) {
  // Grab a probe selector: the first real CSS rule's selector in that file,
  // ignoring comment banners (which include * * / etc.).
  const f = path.join(SRC, 'css', `${name}.css`);
  if (!fs.existsSync(f)) continue;
  const css = fs
    .readFileSync(f, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '') // strip comments
    .replace(/\s+/g, ' ');
  const m = css.match(/([^{;]+?)\s*\{/);
  const sel = m ? m[1].trim().split(/[\s,]/)[0] : null;
  const present = sel && sel.length > 2 && bundle.includes(sel);
  console.log(`${present ? 'OK' : 'MISSING'} css/${name}.css :: ${sel}`);
  if (present) cssOk++;
}
console.log(`\n[css] linked=${cssRefs.length} verified=${cssOk}`);

// 3. No orphan files in dist mirrored folders.
let orphans = 0;
for (const f of mirroredFolders) {
  const d = path.join(DST, f);
  if (!fs.existsSync(d)) continue;
  const walk = dir => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        walk(p);
        continue;
      }
      const r = path.relative(DST, p);
      if (!fs.existsSync(path.join(SRC, r))) {
        console.log('ORPHAN in dist:', r);
        orphans++;
      }
    }
  };
  walk(d);
}
console.log(`[orphan] count=${orphans}`);

const ok = missing === 0 && mismatches === 0 && orphans === 0 && cssOk === cssRefs.length;
console.log(`\nRESULT: ${ok ? 'IN SYNC ✅' : 'OUT OF SYNC ❌'}`);
process.exit(ok ? 0 : 1);
