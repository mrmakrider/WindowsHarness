// Persistent state + report generation for the upstream feature-port triage.
//
// This keeps a small, gitignored state file (in .harness-data/) recording the
// last upstream commit we triaged plus the classified backlog, and renders a
// human-readable Markdown manifest of features worth porting to Windows.
import fs from 'fs';
import path from 'path';

const DEFAULT_STATE = Object.freeze({
  lastTriageSha: null,
  updatedAt: null,
  commits: [],
  summary: {
    totalCommits: 0,
    portWorthyCommits: 0,
    androidOnlyCommits: 0,
    categoryTotals: {},
    topRelevant: [],
  },
  status: 'ok',
});

export function statePath(dataDir) {
  return path.join(dataDir || path.join(process.cwd(), '.harness-data'), 'upstream-ports.json');
}

export function loadState(dataDir) {
  try {
    const p = statePath(dataDir);
    if (fs.existsSync(p)) {
      const raw = fs.readFileSync(p, 'utf8');
      const parsed = JSON.parse(raw);
      return { ...DEFAULT_STATE, ...parsed };
    }
  } catch (err) {
    return { ...DEFAULT_STATE, status: 'error', error: err.message };
  }
  return { ...DEFAULT_STATE };
}

export function saveState(state, dataDir) {
  const p = statePath(dataDir);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(state, null, 2), 'utf8');
  return p;
}

// Render a Markdown manifest from a summarized triage report.
export function renderManifest(report, opts = {}) {
  const summary = report.summary || {};
  const lines = [];

  lines.push('# Upstream Feature-Port Backlog');
  lines.push('');
  lines.push(
    `> Source: [Sanuu7/AndroidHarness](https://github.com/Sanuu7/AndroidHarness) — reviewed at \`${report.reviewedSha || 'unknown'}\`.`,
  );
  lines.push('');
  lines.push(`Generated: ${opts.generatedAt || new Date().toISOString()}`);
  lines.push('');

  lines.push('## Summary');
  lines.push('');
  lines.push('| Metric | Count |');
  lines.push('| --- | --- |');
  lines.push(`| Total upstream commits reviewed | ${summary.totalCommits ?? 0} |`);
  lines.push(`| 🟢 Port-worthy (feature candidates) | ${summary.portWorthyCommits ?? 0} |`);
  lines.push(`| ⚪ Android-only (skip) | ${summary.androidOnlyCommits ?? 0} |`);
  lines.push('');

  const cats = summary.categoryTotals || {};
  if (Object.keys(cats).length) {
    lines.push('## Changed-file categories');
    lines.push('');
    lines.push('| Category | Files changed |');
    lines.push('| --- | --- |');
    for (const [cat, n] of Object.entries(cats)) {
      lines.push(`| ${cat} | ${n} |`);
    }
    lines.push('');
  }

  const relevant = summary.topRelevant || [];
  if (relevant.length) {
    lines.push('## 🟢 Port-worthy commits (highest relevance first)');
    lines.push('');
    lines.push('| Commit | Title | Relevance | Port-worthy files |');
    lines.push('| --- | --- | --- | --- |');
    for (const c of relevant) {
      const files = c.portWorthyFiles && c.portWorthyFiles.length ? c.portWorthyFiles.slice(0, 3).join(', ') : '';
      lines.push(
        `| \`${c.sha?.slice(0, 7)}\` | ${(c.title || '').replace(/\|/g, '\\|')} | ${c.relevance}% | ${files} |`,
      );
    }
    lines.push('');
  }

  lines.push('## Notes');
  lines.push('');
  lines.push(
    '- This report is **non-destructive**: the upstream repo is only ever mirrored to `temp_repo/`; no Android source is auto-applied to the Windows codebase.',
  );
  lines.push(
    '- To port a feature, re-implement its *behavior* in the Node.js/Windows stack (do not copy Kotlin/Gradle files).',
  );
  lines.push('');

  return lines.join('\n');
}

export function writeManifest(report, outPath, opts = {}) {
  const rendered = renderManifest(report, opts);
  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, rendered, 'utf8');
  }
  return { path: outPath || null, content: rendered };
}
