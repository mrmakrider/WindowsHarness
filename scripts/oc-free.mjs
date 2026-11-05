import fs from 'node:fs';
import path from 'node:path';
const text = fs.readFileSync(path.join(process.cwd(), 'oc-models.txt'), 'utf-8');

const models = [];
let cur = '';
let depth = 0;
let started = false;
for (const ch of text) {
  if (!started && ch === '{') { started = true; depth = 1; cur = '{'; continue; }
  if (started) {
    cur += ch;
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) { try { models.push(JSON.parse(cur)); } catch {} started = false; cur = ''; }
    }
  }
}

const free = models.filter(m => m?.cost?.input === 0 && m?.cost?.output === 0);
console.log(`parsed total models: ${models.length}`);
console.log(`FREE (input=0 & output=0): ${free.length}`);
console.log('---');
free.forEach(m => console.log(`${m.providerID}/${m.id} | ctx=${m.limit?.context ?? '?'} | ${m.name ?? ''}`));
