/**
 * lint-css-colors.mjs — Report raw color literals in public/css (Phase 3 · T3.3).
 *
 * All UI colors should come from semantic tokens (var(--...)). This script
 * reports raw #hex / rgb() / hsl() literals so the migration can be measured.
 * Currently report-only; wire into CI once public/css is token-migrated.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lintCssPlainColors } from '../public/src/shared/tokens.js';

const CSS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/css');
const files = readdirSync(CSS_DIR).filter(f => f.endsWith('.css'));

let grand = 0;
for (const f of files) {
  const css = readFileSync(path.join(CSS_DIR, f), 'utf8');
  const hits = lintCssPlainColors(css);
  grand += hits.length;
  if (hits.length) {
    console.log(`${f}: ${hits.length} raw color literal(s)`);
    for (const h of hits.slice(0, 5)) console.log(`    L${h.line} ${h.match}`);
  }
}
console.log(`TOTAL raw color literals across ${files.length} css files: ${grand}`);
console.log(grand === 0 ? 'TOKENS OK (no raw colors)' : `MIGRATION PENDING (${grand} literals to tokenize)`);
