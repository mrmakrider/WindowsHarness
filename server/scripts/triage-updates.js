// Upstream feature-port triage CLI.
//
// Non-destructive: fetches the upstream mirror (temp_repo/), classifies
// incoming commits, and writes a backlog state file + a Markdown manifest of
// features worth porting to Windows. It never modifies the Windows working tree.
//
// Usage:
//   node server/scripts/triage-updates.js           # show summary, save state
//   node server/scripts/triage-updates.js --write    # also write docs/UPSTREAM-SYNC.md
//   node server/scripts/triage-updates.js --json     # dump full classified list
import fs from 'fs';
import path from 'path';
import { repoUpdater } from '../updater.js';
import { loadState, saveState, writeManifest } from '../lib/upstreamPortStore.js';

const WORKSPACE = process.cwd();
const DATA_DIR = path.join(WORKSPACE, '.harness-data');
const REPORT_PATH = path.join(WORKSPACE, 'docs', 'UPSTREAM-SYNC.md');

async function main() {
  const args = process.argv.slice(2);
  const writeReport = args.includes('--write');
  const jsonOut = args.includes('--json');

  console.log('Triaging upstream commits (mirror only, non-destructive)...\n');

  const prevState = loadState(DATA_DIR);
  const report = await repoUpdater.triageIncoming();
  const summary = report.summary;

  const newState = {
    ...prevState,
    lastTriageSha: report.reviewedSha,
    updatedAt: new Date().toISOString(),
    commits: report.commits,
    summary,
    status: 'ok',
  };
  const statePath = saveState(newState, DATA_DIR);

  if (jsonOut) {
    process.stdout.write(JSON.stringify({ statePath, ...report }, null, 2) + '\n');
    return;
  }

  console.log('┌────────────────────────────────────────────────────────────┐');
  console.log('│  Upstream feature-port triage                             │');
  console.log('└────────────────────────────────────────────────────────────┘');
  console.log(`Mirror ref:            ${report.remoteRef}`);
  console.log(`Mirror reviewed at:    ${report.reviewedSha || 'unknown'}`);
  console.log(`Total incoming commits: ${summary.totalCommits}`);
  console.log(`Port-worthy (candidates): ${summary.portWorthyCommits}`);
  console.log(`Android-only (skip):     ${summary.androidOnlyCommits}`);
  console.log('');
  console.log('Highest-relevance port-worthy commits:');
  if (summary.topRelevant.length) {
    for (const c of summary.topRelevant.slice(0, 10)) {
      console.log(
        `  ${c.sha?.slice(0, 7)}  ${String(c.relevance).padStart(3)}%  ${c.title || ''}`,
      );
    }
  } else {
    console.log('  (none — mirror is up to date or all commits are Android-only)');
  }
  console.log('');
  console.log(`Backlog state saved to: ${statePath}`);

  if (writeReport) {
    const { path: rp } = writeManifest(report, REPORT_PATH, { generatedAt: newState.updatedAt });
    console.log(`Markdown manifest written to: ${rp}`);
  } else {
    console.log('(Tip: pass --write to also generate docs/UPSTREAM-SYNC.md)');
  }
  console.log('');
  console.log('Note: this is read-only against the Windows codebase. To port a feature,');
  console.log('re-implement its behavior in the Node/Windows stack.');
}

main().catch((err) => {
  console.error('Triage failed:', err.message);
  process.exit(1);
});
