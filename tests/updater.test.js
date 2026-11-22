// Tests for RepoUpdater (upstream sync safety): preview / diverge / safe-abort.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { RepoUpdater } from '../server/updater.js';

function sh(cwd, cmd) {
  return execSync(cmd, { cwd, encoding: 'utf8' }).trim();
}

// Build a local repo wired to a bare origin, both seeded with one commit.
function setupFixture() {
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-upstream-bare-'));
  const local = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-upstream-local-'));
  sh(bare, 'git init --bare -b main');

  sh(local, 'git init -b main');
  sh(local, 'git config user.email test@example.com');
  sh(local, 'git config user.name Test');
  fs.writeFileSync(path.join(local, 'f.txt'), 'one\n');
  sh(local, 'git add . && git commit -m "initial"');
  sh(local, `git remote add origin "${bare}"`);
  sh(local, `git push -u origin main`);

  return { local, bare };
}

// Push one extra commit to the bare origin from a throwaway clone.
function pushRemoteCommit(bare) {
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-upstream-other-'));
  sh(other, `git clone "${bare}" "${other}"`);
  sh(other, 'git config user.email other@example.com');
  sh(other, 'git config user.name Other');
  fs.appendFileSync(path.join(other, 'f.txt'), 'two\n');
  sh(other, 'git add . && git commit -m "upstream change"');
  sh(other, 'git push origin HEAD:main');
}

test('RepoUpdater: initial fixture is up to date and clean', async () => {
  const { local } = setupFixture();
  const updater = new RepoUpdater({ localRepoPath: local });
  const p = await updater.previewSync();

  assert.equal(p.upToDate, true);
  assert.equal(p.ahead, 0);
  assert.equal(p.behind, 0);
  assert.equal(p.diverged, false);
  assert.equal(p.workingTreeDirty, false);
  assert.deepEqual(p.incomingCommits, []);
});

test('RepoUpdater: preview detects upstream commits (behind) without touching the working tree', async () => {
  const { local, bare } = setupFixture();
  pushRemoteCommit(bare);

  const updater = new RepoUpdater({ localRepoPath: local });
  const p = await updater.previewSync();

  assert.equal(p.behind, 1);
  assert.equal(p.ahead, 0);
  assert.equal(p.upToDate, false);
  assert.equal(p.canFastForward, true);
  assert.equal(p.incomingCount, 1);
  assert.ok(p.incomingCommits[0].title.includes('upstream change'));

  // Working tree untouched (still contains the original file, still clean).
  assert.equal(fs.readFileSync(path.join(local, 'f.txt'), 'utf8'), 'one\n');
  assert.equal(p.workingTreeDirty, false);
});

test('RepoUpdater: sync aborts safely when the working tree is dirty unless force', async () => {
  const { local, bare } = setupFixture();
  pushRemoteCommit(bare);
  // Dirty the working tree without committing.
  fs.appendFileSync(path.join(local, 'f.txt'), 'local uncommitted\n');

  const updater = new RepoUpdater({ localRepoPath: local });
  const preview = await updater.previewSync();
  assert.equal(preview.workingTreeDirty, true);

  const aborted = await updater.syncUpstream({ force: false });
  assert.equal(aborted.success, false);
  assert.equal(aborted.safeAbort, true);
  assert.ok(aborted.error.includes('uncommitted'));
  // File must be unchanged by the abort (still has our uncommitted content).
  assert.ok(fs.readFileSync(path.join(local, 'f.txt'), 'utf8').includes('local uncommitted'));

  const dry = await updater.syncUpstream({ dryRun: true });
  assert.equal(dry.success, true);
  assert.equal(dry.dryRun, true);
  assert.ok(dry.preview);
});

test('RepoUpdater: triageIncoming classifies mixed upstream commits (non-destructive)', async () => {
  const { local, bare } = setupFixture();

  // Push two upstream commits: one doc-feature (port-worthy), one Gradle-only (skip).
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-upstream-other2-'));
  sh(other, `git clone "${bare}" "${other}"`);
  sh(other, 'git config user.email other2@example.com');
  sh(other, 'git config user.name Other2');

  fs.mkdirSync(path.join(other, 'docs/configuration'), { recursive: true });
  fs.writeFileSync(path.join(other, 'docs/configuration/mcp.md'), '# MCP auth\n');
  sh(other, 'git add . && git commit -m "feat: document MCP auth"');

  fs.writeFileSync(path.join(other, 'build.gradle.kts'), 'plugins {}\n');
  sh(other, 'git add . && git commit -m "chore: bump gradle plugin"');

  sh(other, 'git push origin HEAD:main');

  const updater = new RepoUpdater({ localRepoPath: local });
  const report = await updater.triageIncoming();

  assert.equal(report.summary.totalCommits, 2);
  assert.equal(report.summary.portWorthyCommits, 1);
  assert.equal(report.summary.androidOnlyCommits, 1);

  const docsCommit = report.commits.find((c) => c.title.includes('MCP auth'));
  assert.ok(docsCommit);
  assert.equal(docsCommit.portWorthy, true);
  assert.equal(docsCommit.docsCount, 1);

  const gradleCommit = report.commits.find((c) => c.title.includes('gradle'));
  assert.ok(gradleCommit);
  assert.equal(gradleCommit.portWorthy, false);

  // Non-destructive: local working tree still has the original file, untouched.
  assert.equal(fs.readFileSync(path.join(local, 'f.txt'), 'utf8'), 'one\n');
  assert.equal(sh(local, 'git status --porcelain'), '');
});

test('RepoUpdater: preview reports local-only commits (ahead)', async () => {
  const { local } = setupFixture();
  // Commit locally without pushing.
  fs.appendFileSync(path.join(local, 'f.txt'), 'local commit\n');
  sh(local, 'git add . && git commit -m "local feature"');

  const updater = new RepoUpdater({ localRepoPath: local });
  const p = await updater.previewSync();

  assert.ok(p.ahead >= 1);
  assert.equal(p.localOnly, true);
  assert.equal(p.behind, 0);
  assert.equal(p.canFastForward, false);
});
