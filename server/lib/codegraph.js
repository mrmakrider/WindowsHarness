import fs from 'fs';
import path from 'path';

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  'coverage',
  '.harness',
  '.harness-data',
  'temp_repo',
]);
const SUPPORTED_EXTS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.mts',
  '.cts',
  '.jsx',
  '.tsx',
  '.py',
  '.java',
  '.go',
  '.rs',
]);

const SYMBOL_RES = {
  '.js': [
    /^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/,
    /^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(?/,
    /^(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/,
  ],
  '.mjs': [
    /^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/,
    /^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(?/,
    /^(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/,
  ],
  '.cjs': [
    /^(?:module\.exports\s*=\s*)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/,
    /^(?:const\s+)?([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/,
  ],
  '.ts': [
    /^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/,
    /^(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/,
    /^(?:export\s+)?(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)/,
    /^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(?/,
  ],
  '.mts': [
    /^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/,
    /^(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/,
    /^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(?/,
  ],
  '.cts': [/^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/, /^(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/],
  '.jsx': [
    /^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/,
    /^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*\(/,
    /^(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/,
  ],
  '.tsx': [
    /^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/,
    /^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*\(/,
    /^(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/,
  ],
  '.py': [/^(?:async\s+)?def\s+([A-Za-z_][\w]*)/, /^class\s+([A-Za-z_][\w]*)/],
  '.java': [
    /public\s+(?:static\s+)?(?:final\s+)?[\w<>,\s]+?\s+([A-Za-z_][\w]*)\s*\(/,
    /^(?:public\s+)?class\s+([A-Za-z_][\w]*)/,
  ],
  '.go': [/^func\s+(?:\([^)]*\)\s+)?([A-Za-z_][\w]*)/, /^type\s+([A-Za-z_][\w]*)\s+struct/],
  '.rs': [
    /^(?:pub\s+)?fn\s+([A-Za-z_][\w]*)/,
    /^(?:pub\s+)?struct\s+([A-Za-z_][\w]*)/,
    /^(?:pub\s+)?enum\s+([A-Za-z_][\w]*)/,
  ],
};

function rel(root, p) {
  return path.relative(root, p).split(path.sep).join('/');
}
function esc(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractNames(ext, content) {
  const names = new Set();
  const res = SYMBOL_RES[ext] || [];
  for (const re of res) {
    const reG = new RegExp(re.source, 'gm');
    let m;
    while ((m = reG.exec(content))) {
      if (m[1]) names.add(m[1]);
    }
  }
  return names;
}

function walkFiles(root, maxFiles) {
  const out = [];
  let count = 0;
  (function walk(dir) {
    if (count >= maxFiles) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries = entries.filter(e => !IGNORED_DIRS.has(e.name)).sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (count >= maxFiles) return;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (SUPPORTED_EXTS.has(path.extname(ent.name).toLowerCase())) {
        try {
          const st = fs.statSync(full);
          if (st.size < 200000) out.push(full);
        } catch {
          /* ignore */
        }
        count++;
      }
    }
  })(root);
  return out;
}

export function buildCodeGraph(root, { maxFiles = 300 } = {}) {
  const files = walkFiles(root, maxFiles);
  const symbols = new Map(); // name -> [file]
  const fileSymbols = new Map(); // file -> Set(names)
  for (const f of files) {
    let content = '';
    try {
      content = fs.readFileSync(f, 'utf-8');
    } catch {
      continue;
    }
    const names = extractNames(path.extname(f).toLowerCase(), content);
    fileSymbols.set(f, names);
    for (const n of names) {
      if (!symbols.has(n)) symbols.set(n, []);
      if (!symbols.get(n).includes(f)) symbols.get(n).push(f);
    }
  }
  return { files, symbols, fileSymbols };
}

export function codeGraphQuery(root, query, opts = {}) {
  const g = buildCodeGraph(root, opts);
  const needle = String(query || '').trim();
  if (!needle) return { error: 'A symbol name is required.' };
  const defs = g.symbols.get(needle) || [];

  // Callees: identifiers called inside the definition file(s) that are known symbols.
  const callees = new Set();
  for (const f of defs) {
    let content = '';
    try {
      content = fs.readFileSync(f, 'utf-8');
    } catch {
      continue;
    }
    const callRe = /\b([A-Za-z_$][\w$]*)\s*\(/g;
    let m;
    while ((m = callRe.exec(content))) {
      const n = m[1];
      if (n !== needle && g.symbols.has(n)) callees.add(n);
    }
  }

  // Callers: files that reference the symbol but do not define it.
  const callers = [];
  const affectedTests = [];
  const needleRe = new RegExp(`\\b${esc(needle)}\\b`);
  for (const f of g.files) {
    if (defs.includes(f)) continue;
    let content = '';
    try {
      content = fs.readFileSync(f, 'utf-8');
    } catch {
      continue;
    }
    if (needleRe.test(content)) {
      callers.push(rel(root, f));
      if (/\.(test|spec)\./.test(path.basename(f))) affectedTests.push(rel(root, f));
    }
  }

  return {
    symbol: needle,
    definitions: defs.map(f => rel(root, f)),
    callees: [...callees].sort(),
    callers: callers.slice(0, 100),
    affectedTests,
    fileCount: g.files.length,
  };
}
