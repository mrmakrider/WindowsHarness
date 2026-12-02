// Upstream feature-port triage for Windows Harness.
//
// The upstream repo (Sanuu7/AndroidHarness) is an Android/Kotlin application.
// A blind `git merge` of it into the Windows codebase would be destructive and
// meaningless. Instead we keep it as an isolated reference mirror (temp_repo/)
// and *classify* each incoming commit so a maintainer can decide which feature
// is worth porting to the Node.js/Windows stack — without ever auto-applying
// upstream files to the working tree.
//
// This module is deliberately pure and side-effect free so it is easy to unit
// test. All I/O (fetching commits, reading/writing state) lives in the updater
// and CLI script that consume these functions.

// Category weight: how strongly this kind of change signals a feature worth
// porting to Windows. Higher = more useful for a Windows port.
export const CATEGORY = Object.freeze({
  ANDROID_CODE: 'android-code', // Kotlin/Java implementation — port the behavior, not the file
  ANDROID_UI: 'android-ui', // Android XML/resources/layouts — not reusable as-is
  ANDROID_BUILD: 'android-build', // Gradle build plumbing — irrelevant to Node stack
  DOCS: 'docs', // Feature documentation — best source for WHAT to port
  CI: 'ci', // CI workflows — adapt concepts
  SCRIPTS: 'scripts', // helper scripts — review for platform-neutral logic
  SCHEMA: 'schema', // JSON schemas / config — often directly reusable
  OTHER: 'other', // uncategorized
});

export const CATEGORY_META = Object.freeze({
  [CATEGORY.ANDROID_CODE]: { weight: 3, label: 'Android code' },
  [CATEGORY.ANDROID_UI]: { weight: 1, label: 'Android UI' },
  [CATEGORY.ANDROID_BUILD]: { weight: 0, label: 'Android build' },
  [CATEGORY.DOCS]: { weight: 4, label: 'Docs' },
  [CATEGORY.CI]: { weight: 2, label: 'CI' },
  [CATEGORY.SCRIPTS]: { weight: 3, label: 'Scripts' },
  [CATEGORY.SCHEMA]: { weight: 4, label: 'Schema' },
  [CATEGORY.OTHER]: { weight: 1, label: 'Other' },
});

const ANDROID_EXT = /\.(kt|kts|java)$/i;
const XML_EXT = /\.xml$/i;
const MD_EXT = /\.md$/i;

/**
 * Classify a single upstream repo path into a port category.
 * @param {string} relPath path relative to upstream repo root (forward slashes)
 * @returns {{category: string, portWorthy: boolean, note: string}}
 */
export function classifyPath(relPath) {
  const p = String(relPath || '')
    .replace(/\\/g, '/')
    .trim();
  if (!p) return { category: CATEGORY.OTHER, portWorthy: false, note: 'Empty path' };

  const base = p.split('/').pop() || p;

  // Documentation — high value for feature discovery.
  if (
    MD_EXT.test(p) ||
    p.startsWith('docs/') ||
    p.startsWith('repowiki/') ||
    p === 'FEATURES.md' ||
    p === 'CHANGELOG.md' ||
    p === 'README.md'
  ) {
    return {
      category: CATEGORY.DOCS,
      portWorthy: true,
      note: 'Feature documentation — source of truth for what to port.',
    };
  }

  // JSON schemas / machine-readable config — often directly reusable.
  if (/\.json$/i.test(p) || /\.schema\./i.test(p) || p.startsWith('docs/')) {
    return {
      category: CATEGORY.SCHEMA,
      portWorthy: true,
      note: 'Machine-readable config/schema — often reusable as-is.',
    };
  }

  // Gradle build plumbing — irrelevant to the Windows Node stack.
  if (
    p === 'build.gradle.kts' ||
    p === 'settings.gradle.kts' ||
    p === 'gradle.properties' ||
    p.startsWith('gradle/') ||
    p.startsWith('gradlew') ||
    p.endsWith('.gradle.kts')
  ) {
    return {
      category: CATEGORY.ANDROID_BUILD,
      portWorthy: false,
      note: 'Gradle build config — not relevant to Node.js/Windows stack.',
    };
  }

  // CI workflows — adapt concepts (e.g. build/test matrix) to Windows.
  if (p.startsWith('.github/')) {
    return { category: CATEGORY.CI, portWorthy: true, note: 'CI workflow — adapt concepts to a Windows runner.' };
  }

  // Helper scripts — review for platform-neutral logic.
  if (p.startsWith('scripts/')) {
    return { category: CATEGORY.SCRIPTS, portWorthy: true, note: 'Helper script — review for platform-neutral logic.' };
  }

  // Android modules.
  if (p.startsWith('app/') || p.startsWith('local_gpu/')) {
    if (ANDROID_EXT.test(p)) {
      return {
        category: CATEGORY.ANDROID_CODE,
        portWorthy: true,
        note: 'Kotlin/Java source — port the *behavior* to the server, not the file.',
      };
    }
    if (XML_EXT.test(p) || p.startsWith('app/src/main/res/')) {
      return {
        category: CATEGORY.ANDROID_UI,
        portWorthy: false,
        note: 'Android resource/UI layout — not reusable as-is.',
      };
    }
    return { category: CATEGORY.ANDROID_CODE, portWorthy: true, note: 'Android module file — extract feature intent.' };
  }

  // Any Kotlin/Java anywhere is Android implementation.
  if (ANDROID_EXT.test(p)) {
    return {
      category: CATEGORY.ANDROID_CODE,
      portWorthy: true,
      note: 'Kotlin/Java source — port the behavior, not the file.',
    };
  }

  return { category: CATEGORY.OTHER, portWorthy: false, note: 'Uncategorized file.' };
}

/**
 * Classify a full commit (list of changed paths).
 * @param {string} sha commit id
 * @param {string} title commit subject
 * @param {string[]} files changed relative paths
 * @returns {object} classified commit record
 */
export function classifyCommit({ sha, title, files = [] }) {
  const classified = files.map(f => ({ path: f, ...classifyPath(f) }));

  const categoryCounts = {};
  for (const c of classified) {
    categoryCounts[c.category] = (categoryCounts[c.category] || 0) + 1;
  }

  const portWorthyFiles = classified.filter(c => c.portWorthy);
  const docsFiles = classified.filter(c => c.category === CATEGORY.DOCS);

  // Aggregate port-worthy-ness: any port-worthy file makes the commit a port candidate.
  let score = 0;
  for (const c of classified) {
    score += CATEGORY_META[c.category]?.weight || 0;
  }
  const maxPossible = classified.length * 4; // worst-case all weight-4
  const relevance = classified.length ? Math.round((score / maxPossible) * 100) : 0;

  return {
    sha,
    title,
    fileCount: classified.length,
    categories: categoryCounts,
    portWorthy: portWorthyFiles.length > 0,
    portWorthyCount: portWorthyFiles.length,
    portWorthyFiles: portWorthyFiles.slice(0, 20).map(c => c.path),
    docsCount: docsFiles.length,
    docsFiles: docsFiles.slice(0, 10).map(c => c.path),
    relevance, // 0-100 heuristic
  };
}

/**
 * Compute an aggregate port summary across a set of classified commits.
 * @param {object[]} commits classified commits
 * @returns {object} summary
 */
export function summarizePorts(commits = []) {
  const portWorthy = commits.filter(c => c.portWorthy);
  const androidOnly = commits.filter(c => !c.portWorthy);
  const categoryTotals = {};
  for (const c of commits) {
    for (const [cat, n] of Object.entries(c.categories || {})) {
      categoryTotals[cat] = (categoryTotals[cat] || 0) + n;
    }
  }
  return {
    totalCommits: commits.length,
    portWorthyCommits: portWorthy.length,
    androidOnlyCommits: androidOnly.length,
    categoryTotals,
    topRelevant: [...commits].sort((a, b) => b.relevance - a.relevance).slice(0, 15),
  };
}
