// Tests for upstream feature-port triage (classifier + store/manifest).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  classifyPath,
  classifyCommit,
  summarizePorts,
  CATEGORY,
} from '../server/lib/upstreamTriage.js';
import { loadState, saveState, renderManifest, writeManifest } from '../server/lib/upstreamPortStore.js';

test('classifyPath: Android Kotlin source is port-worthy code (behavior, not file)', () => {
  const r = classifyPath('app/src/main/java/com/harness/Agent.kt');
  assert.equal(r.category, CATEGORY.ANDROID_CODE);
  assert.equal(r.portWorthy, true);
});

test('classifyPath: Android XML UI layout is not reusable as-is', () => {
  const r = classifyPath('app/src/main/res/layout/activity_main.xml');
  assert.equal(r.category, CATEGORY.ANDROID_UI);
  assert.equal(r.portWorthy, false);
});

test('classifyPath: Gradle build plumbing is irrelevant to the Node stack', () => {
  for (const p of ['build.gradle.kts', 'settings.gradle.kts', 'gradle.properties', 'gradlew', 'local_gpu/build.gradle.kts']) {
    const r = classifyPath(p);
    assert.equal(r.category, CATEGORY.ANDROID_BUILD, p);
    assert.equal(r.portWorthy, false, p);
  }
});

test('classifyPath: docs and schemas are high-value for feature discovery', () => {
  assert.equal(classifyPath('FEATURES.md').portWorthy, true);
  assert.equal(classifyPath('docs/configuration/settings.md').portWorthy, true);
  assert.equal(classifyPath('repowiki/agents.md').portWorthy, true);
  assert.equal(classifyPath('CHANGELOG.md').portWorthy, true);
});

test('classifyPath: CI workflows are port-worthy concepts', () => {
  const r = classifyPath('.github/workflows/ci.yml');
  assert.equal(r.category, CATEGORY.CI);
  assert.equal(r.portWorthy, true);
});

test('classifyCommit: aggregates categories and flags port-worthiness', () => {
  const c = classifyCommit({
    sha: 'abc123',
    title: 'Add MCP auth handling',
    files: [
      'app/src/main/java/com/harness/McpAuth.kt',
      'docs/configuration/mcp.md',
      'build.gradle.kts',
    ],
  });
  assert.equal(c.fileCount, 3);
  assert.equal(c.portWorthy, true);
  assert.equal(c.portWorthyCount, 2); // .kt + docs md
  assert.equal(c.docsCount, 1);
  assert.ok(c.relevance > 0 && c.relevance <= 100);
  assert.equal(c.categories[CATEGORY.ANDROID_CODE], 1);
  assert.equal(c.categories[CATEGORY.DOCS], 1);
});

test('classifyCommit: pure Android/Gradle commit is not port-worthy', () => {
  const c = classifyCommit({
    sha: 'def456',
    title: 'Update Gradle plugin version',
    files: ['build.gradle.kts', 'gradle/wrapper/gradle-wrapper.properties', 'settings.gradle.kts'],
  });
  assert.equal(c.portWorthy, false);
  assert.equal(c.portWorthyCount, 0);
});

test('summarizePorts: splits port-worthy vs android-only', () => {
  const commits = [
    classifyCommit({ sha: 'a1', title: 'feat docs', files: ['docs/configuration/x.md'] }),
    classifyCommit({ sha: 'a2', title: 'build bump', files: ['build.gradle.kts'] }),
    classifyCommit({ sha: 'a3', title: 'code', files: ['app/src/main/java/com/harness/X.kt'] }),
  ];
  const s = summarizePorts(commits);
  assert.equal(s.totalCommits, 3);
  assert.equal(s.portWorthyCommits, 2);
  assert.equal(s.androidOnlyCommits, 1);
  assert.equal(s.topRelevant.length, 3);
});

test('port store: save/load round-trips state', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-ports-'));
  const st = { lastTriageSha: 'deadbeef', commits: [{ sha: 'x', title: 'y' }], summary: { totalCommits: 1 } };
  const p = saveState(st, dir);
  assert.ok(fs.existsSync(p));
  const loaded = loadState(dir);
  assert.equal(loaded.lastTriageSha, 'deadbeef');
  assert.equal(loaded.commits.length, 1);
  assert.equal(loaded.summary.totalCommits, 1);
});

test('port store: manifest renders summary and notes non-destructive model', () => {
  const report = {
    reviewedSha: 'cafebabe',
    summary: {
      totalCommits: 5,
      portWorthyCommits: 3,
      androidOnlyCommits: 2,
      categoryTotals: { docs: 2, 'android-code': 1 },
      topRelevant: [{ sha: 'aaa111', title: 'feat X', relevance: 80, portWorthyFiles: ['app/...'] }],
    },
  };
  const md = renderManifest(report, { generatedAt: '2026-01-01T00:00:00Z' });
  assert.ok(md.includes('Upstream Feature-Port Backlog'));
  assert.ok(md.includes('cafebabe'));
  assert.ok(md.includes('non-destructive'));
  assert.ok(md.includes('feat X'));
});

test('port store: writeManifest writes to disk', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-manifest-'));
  const out = path.join(dir, 'REPORT.md');
  const { path: p } = writeManifest({ reviewedSha: 'z', summary: { totalCommits: 1 } }, out);
  assert.equal(p, out);
  assert.ok(fs.existsSync(out));
  assert.ok(fs.readFileSync(out, 'utf8').includes('Upstream Feature-Port Backlog'));
});
