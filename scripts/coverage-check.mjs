/**
 * coverage-check.mjs — Statement/line coverage gate (Phase 4 · P4.4).
 *
 * Runs the self-contained unit suites with --experimental-test-coverage,
 * parses the lcov report scoped to public/src/ + protocol/, and enforces a
 * threshold (default 80%). Pass --report to print without failing.
 */
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const THRESHOLD = Number(process.argv[2] === '--report' ? process.argv[3] : process.argv[2]) || 80;
const REPORT_ONLY = process.argv.includes('--report');

const FIXED = [
  'tests/substrate-flags.test.js',
  'tests/api-client-auth.test.js',
  'tests/ws-compat.test.js',
  'tests/worker-core-bridge.test.js',
  'tests/transport-bus.test.js',
  'tests/protocol.test.js',
];

function collect(dir) {
  const full = path.join(ROOT, dir);
  let out = [];
  try {
    out = readdirSync(full)
      .filter(f => f.endsWith('.test.js'))
      .map(f => path.join(dir, f));
  } catch { /* dir may not exist */ }
  return out;
}

const files = [
  ...collect('tests/render'),
  ...collect('tests/shared'),
  ...collect('tests/server'),
  ...FIXED,
];

function isTarget(sf) {
  const n = sf.replace(/\\/g, '/');
  return n.includes('public/src/') || n.includes('protocol/');
}

const res = spawnSync(process.execPath, ['--test', '--experimental-test-coverage', '--test-reporter=lcov', ...files], {
  encoding: 'utf8',
  cwd: ROOT,
  timeout: 120000,
});

if (res.status !== 0) {
  console.error('coverage run failed (status ' + res.status + ')');
  process.exit(2);
}

const report = [];
let cur = null;
for (const line of res.stdout.split('\n')) {
  if (line.startsWith('SF:')) {
    if (cur) report.push(cur);
    cur = { sf: line.slice(3).trim(), lf: 0, lh: 0 };
  } else if (line.startsWith('LF:') && cur) {
    cur.lf += Number(line.slice(3)) || 0;
  } else if (line.startsWith('LH:') && cur) {
    cur.lh += Number(line.slice(3)) || 0;
  }
}
if (cur) report.push(cur);

const targets = report.filter(r => isTarget(r.sf));
const totLF = targets.reduce((a, r) => a + r.lf, 0);
const totLH = targets.reduce((a, r) => a + r.lh, 0);
const pct = totLF > 0 ? (totLH / totLF) * 100 : 100;

console.log(`Coverage gate (${targets.length} files in public/src/ + protocol/):`);
console.log(`  LH/LF = ${totLH}/${totLF} => ${pct.toFixed(1)}% (threshold ${THRESHOLD}%)`);

if (pct < THRESHOLD) {
  console.error(REPORT_ONLY ? '[REPORT ONLY] below threshold' : '[FAIL] below threshold');
  process.exit(REPORT_ONLY ? 0 : 1);
}
console.log('COVERAGE OK');
