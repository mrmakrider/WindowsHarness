import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Load .env into process.env before importing the solver so its env reads work.
if (fs.existsSync(path.join(ROOT, '.env'))) {
  for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m) {
      let v = m[2].trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      if (process.env[m[1]] === undefined) process.env[m[1]] = v;
    }
  }
}

const { solveTurnstile } = await import('../server/lib/turnstile-solver.js');

const websiteURL = 'https://ezmaker.ai/ai-image-generator';
const websiteKey = process.env.EZMAKER_TURNSTILE_SITEKEY || '0x4AAAAAAEut90OkT48pQ9ZJ';

console.log('solving with key: ' + (process.env.CAPSOLVER_API_KEY ? 'SET' : 'NONE'));
const t0 = Date.now();
const res = await solveTurnstile({ websiteURL, websiteKey });
const ms = Date.now() - t0;
console.log('RESULT provider=' + res.provider + ' token=' + res.token.slice(0, 24) + '… (len ' + res.token.length + '), ' + ms + 'ms');
