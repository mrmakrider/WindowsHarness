// Windows Harness — Frontend monolith split (Node version).
// Splits public/app.js into ordered classic <script> partials under public/js/
// (load order == original file order, so behavior is preserved) and verifies
// that reconstructing the partials is byte-identical to the original
// (normalized to LF).
import fs from 'node:fs';

const srcPath = 'public/app.js';
const text = fs.readFileSync(srcPath, 'utf8');
const norm = text.replace(/\r\n/g, '\n');
const lines = norm.split('\n'); // may include a trailing '' from final newline

const manifest = [
  ['js/core.js', 1, 161],
  ['js/imagegen.js', 162, 336],
  ['js/bootstrap.js', 337, 371],
  ['js/connection.js', 372, 496],
  ['js/composer.js', 497, 974],
  ['js/agent.js', 975, 1854],
  ['js/files.js', 1855, 2175],
  ['js/diff.js', 2176, 2269],
  ['js/sysinfo.js', 2270, 2528],
  ['js/settings.js', 2529, 3454],
  ['js/workspace.js', 3455, 4297],
  ['js/history.js', 4298, 5490],
  ['js/lightbox.js', 5491, 5844],
  ['js/rendering.js', 5845, 6089],
  ['js/browser.js', 6090, 7113],
  ['js/app-extra.js', 7114, 8042],
];

fs.mkdirSync('public/js', { recursive: true });

let rebuilt = '';
let total = 0;
for (const [file, start, end] of manifest) {
  const seg = lines.slice(start - 1, end); // exclusive end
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
