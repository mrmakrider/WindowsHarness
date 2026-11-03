// Windows Harness — CSS monolith split (lossless).
// Splits public/style.css into ordered partials under public/css/ and verifies
// that reconstructing them reproduces the original (normalized to LF).
import fs from 'node:fs';

const srcPath = 'public/style.css';
const text = fs.readFileSync(srcPath, 'utf8');
const norm = text.replace(/\r\n/g, '\n');
const lines = norm.split('\n');

const manifest = [
  ['css/base.css', 1, 272],
  ['css/layout.css', 273, 648],
  ['css/chat.css', 649, 1277],
  ['css/files.css', 1278, 1788],
  ['css/browser.css', 1789, 2294],
  ['css/modals.css', 2295, 2927],
  ['css/responsive.css', 2928, 3384],
];

fs.mkdirSync('public/css', { recursive: true });

let rebuilt = '';
let total = 0;
for (const [file, start, end] of manifest) {
  const seg = lines.slice(start - 1, end);
  if (seg.length !== end - start + 1) {
    console.error(`FAIL ${file}: expected ${end - start + 1} lines, got ${seg.length}`);
    process.exit(1);
  }
  const out = seg.join('\n') + '\n';
  fs.writeFileSync(`public/${file}`, out, 'utf8');
  total += seg.length;
  rebuilt += out;
  console.log(`  wrote ${file.padEnd(20)} lines ${String(start).padStart(5)}..${String(end).padEnd(5)}  (${seg.length} lines)`);
}

const matches = rebuilt === norm;
console.log(`\nSource lines (normalized): ${lines.length}`);
console.log(`Extracted lines:            ${total}`);
console.log(`Byte-identical reconstruction: ${matches ? 'PASS' : 'FAIL'}`);

if (!matches) {
  const a = rebuilt.split('\n');
  const b = norm.split('\n');
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) {
      console.error(`First divergence at line ${i + 1}:`);
      console.error(`  rebuilt:  ${JSON.stringify(a[i])}`);
      console.error(`  original: ${JSON.stringify(b[i])}`);
      break;
    }
  }
  process.exit(1);
}
