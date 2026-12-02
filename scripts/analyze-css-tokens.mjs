import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { lintCssPlainColors } from '../public/src/shared/tokens.js';

const dir = path.resolve('public/css');
for (const f of readdirSync(dir).filter(f => f.endsWith('.css'))) {
  const content = readFileSync(path.join(dir, f), 'utf8');
  const lines = content.split('\n');
  const hits = lintCssPlainColors(content);
  console.log(`\n=== ${f} (${hits.length} hits) ===`);
  for (const h of hits) {
    console.log(`  L${h.line}: ${lines[h.line - 1].trim()}`);
  }
}
