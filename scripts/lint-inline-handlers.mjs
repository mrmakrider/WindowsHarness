/**
 * lint-inline-handlers.mjs — static CSP guardrail (Phase 4 · P4.1).
 *
 * Scans the app's own HTML/JS (excluding vendor/) for inline event-handler
 * attributes and inline <script> blocks — the things a strict
 * `script-src 'self'` policy would block.
 *
 * For JS, block comments are stripped first (the only common false-positive
 * source, e.g. JSDoc mentioning `onclick=`). Line comments are left intact
 * because URLs like `https://` live in strings, not comments.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EVENT_ATTRS = [
  'click', 'error', 'change', 'focus', 'blur', 'dblclick', 'input',
  'submit', 'load', 'unload', 'mouseover', 'mouseout', 'mouseenter',
  'mouseleave', 'mousedown', 'mouseup', 'keydown', 'keyup', 'keypress',
  'scroll', 'dragstart', 'drop', 'contextmenu', 'select', 'toggle', 'wheel',
];
const EVENT_RE = new RegExp(`\\bon(${EVENT_ATTRS.join('|')})\\s*=\\s*["']`, 'gi');
const INLINE_SCRIPT_RE = /<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/gi;
const BLOCK_COMMENT_RE = /\/\*[\s\S]*?\*\//g;

function walk(dir) {
  let out = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (entry === 'vendor') continue;
    if (statSync(full).isDirectory()) out = out.concat(walk(full));
    else if (/\.(html|js|mjs)$/.test(entry)) out.push(full);
  }
  return out;
}

const targets = [
  path.join(ROOT, 'public/index.html'),
  ...walk(path.join(ROOT, 'public/src')),
  ...walk(path.join(ROOT, 'public/js')),
];

let htmlHandlerCount = 0;
let jsHandlerCount = 0;
let inlineScriptCount = 0;
const details = [];

for (const file of targets) {
  const rel = path.relative(ROOT, file);
  const raw = readFileSync(file, 'utf8');
  if (file.endsWith('.html')) {
    for (const m of raw.matchAll(EVENT_RE)) {
      htmlHandlerCount += 1;
      details.push(`${rel}:${raw.slice(0, m.index).split('\n').length} [html] ${m[0].trim()}`);
    }
    for (const m of raw.matchAll(INLINE_SCRIPT_RE)) {
      inlineScriptCount += 1;
      details.push(`${rel}:${raw.slice(0, m.index).split('\n').length} [inline script]`);
    }
  } else {
    const clean = raw.replace(BLOCK_COMMENT_RE, m => ' '.repeat(m.length));
    for (const m of clean.matchAll(EVENT_RE)) {
      jsHandlerCount += 1;
      const lineNum = raw.slice(0, m.index).split('\n').length;
      const snippet = raw.slice(m.index, m.index + 80).split('\n')[0];
      details.push(`${rel}:${lineNum} [js] ${snippet}`);
    }
  }
}

const total = htmlHandlerCount + jsHandlerCount + inlineScriptCount;
console.log('Inline-event-handler audit (app files only, vendor excluded):');
console.log(`  HTML handlers: ${htmlHandlerCount}`);
console.log(`  JS string handlers: ${jsHandlerCount}`);
console.log(`  Inline <script> blocks: ${inlineScriptCount}`);
console.log(`  TOTAL: ${total}`);

if (details.length && process.argv.includes('--verbose')) {
  console.log('--- files with occurrences ---');
  for (const d of details) console.log('  ' + d);
}

if (total > 0) {
  console.error('[FAIL] inline handlers/scripts must be zero before enforcing strict CSP');
  process.exit(1);
}
console.log('INLINE HANDLERS OK');
