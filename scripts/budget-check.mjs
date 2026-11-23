/**
 * budget-check.mjs — Bundle budget gate (Phase 4 · T4.3 / Q5).
 *
 * Measures the *entry* JS shipped to the browser:
 *   - if the build produced Vite chunks (dist/ui/assets/*.js), measure those;
 *   - otherwise the app serves its classic partials live from public/, so
 *     measure the script entries listed in public/index.html (js/*.js,
 *     vendor/*.js).
 * Sums gzipped sizes and fails if the budget (< 300 KB) is exceeded.
 */
import { readFileSync, statSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIMIT = 300 * 1024; // 300 KB gzipped

function collectLocalScripts(indexDir) {
  const index = path.join(indexDir, 'index.html');
  if (!statSync(index, { throwIfNoEntry: false })) return [];
  const html = readFileSync(index, 'utf8');
  const out = [];
  const re = /<script[^>]+src="([^"]+\.js)(?:\?[^"]*)?"/g;
  let m;
  while ((m = re.exec(html))) {
    const src = m[1];
    if (/^https?:\/\//.test(src)) continue; // external CDN
    const local = path.join(indexDir, src.replace(/^\/+/, ''));
    if (statSync(local, { throwIfNoEntry: false })) out.push(local);
  }
  return out;
}

function gzipSize(file) {
  return gzipSync(readFileSync(file)).length;
}

let entries = [];
let label = '';

const distAssets = path.join(ROOT, 'dist', 'ui', 'assets');
const assetFiles = readdirSync(distAssets, { withFileTypes: true })
  .filter(d => d.isFile() && d.name.endsWith('.js'))
  .map(d => path.join(distAssets, d.name));
if (assetFiles.length) {
  entries = assetFiles;
  label = 'dist/ui/assets (Vite chunks)';
} else {
  entries = collectLocalScripts(path.join(ROOT, 'public'));
  label = 'public/ classic entry partials';
}

if (!entries.length) {
  console.error(`BUDGET: no local script entries found (${label}) — run npm run build:ui first.`);
  process.exit(2);
}

let total = 0;
for (const entry of entries) {
  const size = gzipSize(entry);
  total += size;
  console.log(`${path.relative(ROOT, entry).replace(/\\/g, '/')}: ${(size / 1024).toFixed(1)} KB gzip`);
}
console.log(`TOTAL entry JS (${label}): ${(total / 1024).toFixed(1)} KB gzip (budget ${(LIMIT / 1024).toFixed(0)} KB)`);

if (total > LIMIT) {
  console.error(`BUDGET FAIL: ${(total / 1024).toFixed(1)} KB > ${(LIMIT / 1024).toFixed(0)} KB`);
  process.exit(1);
}
console.log('BUDGET OK');
