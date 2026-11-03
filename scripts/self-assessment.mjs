#!/usr/bin/env node
// scripts/self-assessment.mjs
// Standalone capability report generator for the Windows Harness environment.
// Usage:
//   node scripts/self-assessment.mjs          # print report to stdout
//   node scripts/self-assessment.mjs --write  # also write docs/CAPABILITY_REPORT.md
//
// This is the "continuous improvement" trigger: run it on a cadence (e.g. weekly
// or before a release) to get a fresh, structured snapshot of capabilities.

import fs from 'fs';
import path from 'path';
import os from 'os';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function sh(cmd, opts = {}) {
  try {
    return execSync(cmd, { cwd: opts.cwd || ROOT, timeout: opts.timeout || 15000, encoding: 'utf8' }).trim();
  } catch (e) {
    return '';
  }
}

async function tools() {
  try {
    const { ToolRegistry } = await import('../server/tools/index.js');
    const reg = new ToolRegistry(ROOT);
    const schemas = reg.getToolSchemas();
    return {
      ok: true,
      count: schemas.length,
      list: schemas.map(t => ({ name: t.name, readOnly: !!t.readOnly })),
    };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function skills() {
  const found = [];
  const scan = (dir, depth) => {
    if (depth > 4) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      try {
        if (ent.isDirectory()) {
          const full = path.join(dir, ent.name);
          const hasManifest = fs.existsSync(path.join(full, 'SKILL.md')) || fs.existsSync(path.join(full, 'AGENTS.md'));
          if (hasManifest) found.push(ent.name);
          else scan(full, depth + 1);
        }
      } catch {}
    }
  };
  for (const base of ['skills', 'server/skills', '.harness-data/skills', '.claude/skills']) {
    scan(path.join(ROOT, base), 0);
  }
  return { count: [...new Set(found)].length, names: [...new Set(found)].slice(0, 40) };
}

async function cost() {
  try {
    const { costLedger } = await import('../server/lib/costLedger.js');
    return { ok: true, status: costLedger.status() };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function dependencyAudit() {
  const out = sh('npm audit --json', { timeout: 90000 });
  if (!out) return { ok: false, error: 'npm audit produced no output (npm/package-lock unavailable?)' };
  try {
    const data = JSON.parse(out);
    return { ok: true, summary: data.metadata?.vulnerabilities || {} };
  } catch {
    return { ok: false, error: 'Could not parse npm audit output' };
  }
}

async function run() {
  const [toolInfo, skillInfo, costInfo, audit] = await Promise.all([tools(), skills(), cost(), dependencyAudit()]);

  const gitBranch = sh('git branch --show-current');
  const gitStatusClean = sh('git status --porcelain').length === 0;
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

  const sys = {
    platform: os.platform(),
    arch: os.arch(),
    hostname: os.hostname(),
    node: process.version,
    cpus: os.cpus().length,
    totalMemoryGB: (os.totalmem() / 1024 ** 3).toFixed(2),
    uptimeHours: (os.uptime() / 3600).toFixed(1),
  };

  const L = [];
  L.push('# Windows Harness — Capability Self-Assessment');
  L.push('');
  L.push(`> Generated: ${new Date().toISOString()}  \n> Workspace: \`${ROOT}\``);
  L.push('');
  L.push('## 1. Environment');
  L.push('');
  L.push(`| Metric | Value |`);
  L.push(`| --- | --- |`);
  L.push(`| OS | ${sys.platform} (${sys.arch}) |`);
  L.push(`| Host | ${sys.hostname} |`);
  L.push(`| Node | ${sys.node} |`);
  L.push(`| CPU | ${sys.cpus} cores |`);
  L.push(`| RAM | ${sys.totalMemoryGB} GB |`);
  L.push(`| Uptime | ${sys.uptimeHours} h |`);
  L.push(`| Git branch | ${gitBranch || 'n/a'} (${gitStatusClean ? 'clean' : 'dirty'}) |`);
  L.push(`| App version | ${pkg.version || 'n/a'} |`);
  L.push('');

  L.push('## 2. Agent Tools');
  L.push('');
  if (toolInfo.ok) {
    L.push(`**${toolInfo.count} registered tools:**`);
    L.push('');
    const names = toolInfo.list.map(t => t.name).join(', ');
    L.push(`\`\`\`\n${names}\n\`\`\``);
  } else {
    L.push(`Tool registry unavailable: ${toolInfo.error}`);
  }
  L.push('');

  L.push('## 3. Skills');
  L.push('');
  L.push(`Count: ${skillInfo.count}`);
  if (skillInfo.names.length) L.push(`Names: ${skillInfo.names.join(', ')}`);
  L.push('');

  L.push('## 4. Cost Ledger');
  L.push('');
  if (costInfo.ok) {
    L.push(`\`\`\`json\n${JSON.stringify(costInfo.status, null, 2)}\n\`\`\``);
  } else {
    L.push(`Cost ledger unavailable: ${costInfo.error}`);
  }
  L.push('');

  L.push('## 5. Dependency Security Audit');
  L.push('');
  if (audit.ok) {
    L.push(`| Severity | Count |`);
    L.push(`| --- | --- |`);
    for (const k of ['info', 'low', 'moderate', 'high', 'critical', 'total']) {
      L.push(`| ${k} | ${audit.summary[k] ?? 0} |`);
    }
  } else {
    L.push(`Audit failed: ${audit.error}`);
  }
  L.push('');

  L.push('## 6. Review Cadence & Next Steps');
  L.push('');
  L.push('- Re-run this report weekly or before each release; diff it against the previous run.');
  L.push('- Track open gaps in `docs/CAPABILITY_REVIEW.md` (semantic search, LLM tracing, MCP registry discovery, evals).');
  L.push('- Verify every claimed capability end-to-end; never assume an implementation works because it is documented.');

  const report = L.join('\n');
  return report;
}

const report = await run();
console.log(report);

if (process.argv.includes('--write')) {
  const dest = path.join(ROOT, 'docs', 'CAPABILITY_REPORT.md');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, report, 'utf8');
  console.error(`\nWrote ${dest}`);
}
