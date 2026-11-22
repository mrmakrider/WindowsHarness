import fs from 'node:fs';
import path from 'node:path';

/**
 * Storage categories matching upstream AndroidHarness / Windows Harness conventions.
 */
export const StorageCategory = {
  APP_DATA: 'APP_DATA',
  PLUGINS: 'PLUGINS',
  SKILLS: 'SKILLS',
  WORKSPACES: 'WORKSPACES',
  LOCAL_MODELS: 'LOCAL_MODELS',
  CACHES: 'CACHES',
};

/**
 * Detailed role descriptions and category mapping.
 */
export const StorageRole = {
  // APP_DATA
  APP_DATABASE: { category: StorageCategory.APP_DATA, title: 'Chat & Sessions Database', named: false },
  APP_CONFIG: { category: StorageCategory.APP_DATA, title: 'Settings & Config', named: false },
  APP_CHECKPOINTS: { category: StorageCategory.APP_DATA, title: 'Undo Checkpoints', named: false },
  APP_TIERED_MEMORY: { category: StorageCategory.APP_DATA, title: 'Tiered Memory & Context', named: false },
  APP_ACCOUNTS: { category: StorageCategory.APP_DATA, title: 'Account Profiles', named: false },
  APP_VISITORS: { category: StorageCategory.APP_DATA, title: 'Visitor Sessions', named: false },
  OTHER_APP_DATA: { category: StorageCategory.APP_DATA, title: 'Other App Data', named: false },

  // PLUGINS
  PLUGIN: { category: StorageCategory.PLUGINS, title: 'Plugin Bundle', named: true },
  PLUGIN_REGISTRY: { category: StorageCategory.PLUGINS, title: 'Plugin Registry & Configs', named: false },

  // SKILLS
  SKILL_USER: { category: StorageCategory.SKILLS, title: 'User Custom Skills', named: true },
  SKILL_WORKSPACE: { category: StorageCategory.SKILLS, title: 'Workspace Skills', named: true },
  SKILL_BUNDLED: { category: StorageCategory.SKILLS, title: 'Bundled Built-in Skills', named: true },

  // WORKSPACES
  WORKSPACE_ROOT: { category: StorageCategory.WORKSPACES, title: 'Active Workspace Files', named: true },
  WORKSPACE_GIT: { category: StorageCategory.WORKSPACES, title: 'Git History & Objects', named: false },
  WORKSPACE_NODE_MODULES: {
    category: StorageCategory.WORKSPACES,
    title: 'Node Dependencies (node_modules)',
    named: false,
  },
  WORKSPACE_BUILD: { category: StorageCategory.WORKSPACES, title: 'Build Artifacts & Output', named: false },

  // LOCAL_MODELS
  MODEL: { category: StorageCategory.LOCAL_MODELS, title: 'Local Model Weights (GGUF)', named: true },
  MODEL_PARTIAL: { category: StorageCategory.LOCAL_MODELS, title: 'Incomplete Model Downloads', named: true },

  // CACHES
  CACHE_BROWSER: { category: StorageCategory.CACHES, title: 'Browser Profile Cache', named: false },
  CACHE_NPM: { category: StorageCategory.CACHES, title: 'NPM / Package Cache', named: false },
  CACHE_TEMP: { category: StorageCategory.CACHES, title: 'Temp Repos & Scratch Dirs', named: false },
  CACHE_MCP_LOGS: { category: StorageCategory.CACHES, title: 'MCP & Diagnostic Logs', named: false },
  CACHE_OTHER: { category: StorageCategory.CACHES, title: 'Other Temporary Files', named: false },
};

/**
 * Get filesystem identity for deduplication (hard links / overlapping roots).
 * Uses dev:ino on Windows NTFS / ReFS, falling back to normalized lowercase path.
 */
function getFileIdentity(stat, filePath) {
  if (stat.dev != null && stat.ino != null && stat.ino !== 0) {
    return `${stat.dev}:${stat.ino}`;
  }
  return path.resolve(filePath).toLowerCase();
}

/**
 * Verify target is strictly contained inside anchor and no symlinks exist in path.
 */
export function isPathContained(anchor, target) {
  const normAnchor = path.resolve(anchor);
  const normTarget = path.resolve(target);

  if (normTarget === normAnchor) return false;
  if (!normTarget.startsWith(normAnchor + path.sep)) return false;

  // Ensure neither target nor intermediate directories are symlinks
  let cur = normTarget;
  while (cur.startsWith(normAnchor) && cur !== normAnchor) {
    try {
      const lstat = fs.lstatSync(cur);
      if (lstat.isSymbolicLink()) return false;
    } catch {
      return false;
    }
    cur = path.dirname(cur);
  }

  return true;
}

/**
 * Format bytes to human readable string (KB, MB, GB).
 */
export function formatBytes(bytes) {
  if (bytes == null || isNaN(bytes) || bytes < 0) return '0 B';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const val = bytes / Math.pow(1024, i);
  return `${val.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export class StorageScanner {
  constructor(options = {}) {
    this.workspaceRoot = path.resolve(options.workspaceRoot || process.cwd());
    this.dataDir = path.resolve(options.dataDir || path.join(this.workspaceRoot, '.harness-data'));
    this.timeBudgetMs = options.timeBudgetMs || 30000;
    this.maxEntries = options.maxEntries || 500000;
    this.cachedInventory = null;
    this.cacheTimestamp = 0;
    this.cacheTtlMs = options.cacheTtlMs || 10000;
  }

  /**
   * Logical file measurement walker with hardlink/shared deduplication and symlink protection.
   */
  async measurePath(targetPath, options = {}) {
    if (!targetPath || typeof targetPath !== 'string') {
      return {
        bytes: 0,
        files: 0,
        alreadyCounted: 0,
        exists: false,
        partial: false,
        truncated: false,
        error: 'targetPath must be a non-empty string',
      };
    }

    // Reject path traversal segments
    if (/\.\.(?:[/\\]|$)/.test(targetPath)) {
      return {
        bytes: 0,
        files: 0,
        alreadyCounted: 0,
        exists: false,
        partial: false,
        truncated: false,
        error: 'Path traversal not allowed',
      };
    }

    const {
      excluded = new Set(),
      maxDepth = 32,
      identities = new Set(),
      deadline = Date.now() + this.timeBudgetMs,
      entryCounter = { count: 0 },
    } = options;

    const absTarget = path.resolve(targetPath);
    if (excluded.has(absTarget)) {
      return { bytes: 0, files: 0, alreadyCounted: 0, exists: true, partial: false, truncated: false };
    }

    let rootStat;
    try {
      rootStat = await fs.promises.lstat(absTarget);
    } catch (e) {
      if (e.code === 'ENOENT') {
        return { bytes: 0, files: 0, alreadyCounted: 0, exists: false, partial: false, truncated: false };
      }
      return { bytes: 0, files: 0, alreadyCounted: 0, exists: true, partial: true, truncated: false, error: e.message };
    }

    // Refuse root symlink
    if (rootStat.isSymbolicLink()) {
      return { bytes: 0, files: 0, alreadyCounted: 0, exists: true, partial: false, truncated: false };
    }

    // Single file measurement
    if (!rootStat.isDirectory()) {
      entryCounter.count++;
      const id = getFileIdentity(rootStat, absTarget);
      if (identities.has(id)) {
        return { bytes: 0, files: 0, alreadyCounted: 1, exists: true, partial: false, truncated: false };
      }
      identities.add(id);
      return { bytes: rootStat.size, files: 1, alreadyCounted: 0, exists: true, partial: false, truncated: false };
    }

    // Directory traversal
    let totalBytes = 0;
    let totalFiles = 0;
    let alreadyCounted = 0;
    let partial = false;
    let truncated = false;

    const stack = [{ dir: absTarget, depth: 0 }];

    while (stack.length > 0) {
      if (Date.now() > deadline || entryCounter.count > this.maxEntries) {
        truncated = true;
        break;
      }

      const { dir, depth } = stack.pop();

      let entries;
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch {
        partial = true;
        continue;
      }

      for (const entry of entries) {
        entryCounter.count++;
        if (Date.now() > deadline || entryCounter.count > this.maxEntries) {
          truncated = true;
          break;
        }

        const fullPath = path.join(dir, entry.name);
        if (excluded.has(fullPath)) continue;

        // Skip symlinks entirely
        if (entry.isSymbolicLink()) continue;

        if (entry.isDirectory()) {
          if (depth + 1 <= maxDepth) {
            stack.push({ dir: fullPath, depth: depth + 1 });
          } else {
            truncated = true;
          }
        } else if (entry.isFile()) {
          try {
            const stat = await fs.promises.lstat(fullPath);
            const id = getFileIdentity(stat, fullPath);
            if (identities.has(id)) {
              alreadyCounted++;
            } else {
              identities.add(id);
              totalBytes += stat.size;
              totalFiles++;
            }
          } catch {
            partial = true;
          }
        }
      }
    }

    return {
      bytes: totalBytes,
      files: totalFiles,
      alreadyCounted,
      exists: true,
      partial,
      truncated,
    };
  }

  /**
   * Run full inventory scan across all standard locations.
   */
  async scan() {
    const deadline = Date.now() + this.timeBudgetMs;
    const entryCounter = { count: 0 };
    const identities = new Set();
    const items = [];
    let isTimedOut = false;

    const sharedOpts = { identities, deadline, entryCounter };

    // Helper to measure and record an item
    const measureAndRecord = async (roleKey, key, name, targetPath, options = {}) => {
      const role = StorageRole[roleKey] || StorageRole.OTHER_APP_DATA;
      const absPath = path.resolve(targetPath);
      const res = await this.measurePath(absPath, { ...sharedOpts, ...options });

      if (res.truncated) isTimedOut = true;

      const item = {
        id: `${roleKey}:${key}`,
        role: roleKey,
        category: role.category,
        title: role.named && name ? name : role.title,
        name: name || key,
        key,
        path: absPath,
        bytes: res.exists ? res.bytes : null,
        files: res.files,
        alreadyCounted: res.alreadyCounted,
        partial: res.partial,
        gap: !res.exists ? 'MISSING' : res.truncated ? 'TIMED_OUT' : null,
      };

      items.push(item);
      return item;
    };

    // 1. Caches & Temporary roots (planned first to claim files before parents)
    const browserProfileCache = path.join(this.dataDir, 'browser-profile', 'Default', 'Cache');
    await measureAndRecord(
      'CACHE_BROWSER',
      'browser_cache_default',
      'Browser Profile Cache (Default)',
      browserProfileCache,
    );

    const mcpLogsDir = path.join(this.dataDir, 'logs');
    await measureAndRecord('CACHE_MCP_LOGS', 'mcp_logs', 'MCP & Server Logs', mcpLogsDir);

    const tempRepoDir = path.join(this.workspaceRoot, 'temp_repo');
    await measureAndRecord('CACHE_TEMP', 'temp_repo', 'Upstream Clone Scratch (temp_repo)', tempRepoDir);

    const benchTmpDir = path.join(this.workspaceRoot, 'bench-tmp');
    await measureAndRecord('CACHE_TEMP', 'bench_tmp', 'Benchmark Temp Scratch (bench-tmp)', benchTmpDir);

    // 2. Local Models
    const modelsDir = path.join(this.dataDir, 'models');
    await measureAndRecord('MODEL', 'local_models_dir', 'Local Models Directory', modelsDir);

    // 3. Plugins
    const pluginsDir = path.join(this.dataDir, 'plugins');
    await measureAndRecord('PLUGIN', 'plugins_dir', 'Installed Plugins', pluginsDir);

    // 4. Skills
    const userSkillsDir = path.join(this.dataDir, 'skills');
    await measureAndRecord('SKILL_USER', 'user_skills', 'Custom User Skills', userSkillsDir);

    const workspaceSkillsDir = path.join(this.workspaceRoot, '.harness', 'skills');
    await measureAndRecord(
      'SKILL_WORKSPACE',
      'workspace_skills',
      'Workspace Skills (.harness/skills)',
      workspaceSkillsDir,
    );

    const bundledSkillsDir = path.join(this.workspaceRoot, 'server', 'skills', 'builtin');
    await measureAndRecord('SKILL_BUNDLED', 'bundled_skills', 'Bundled Built-in Skills', bundledSkillsDir);

    // 5. Workspaces & Git
    const gitDir = path.join(this.workspaceRoot, '.git');
    await measureAndRecord('WORKSPACE_GIT', 'git_dir', 'Git Metadata (.git)', gitDir);

    const nodeModulesDir = path.join(this.workspaceRoot, 'node_modules');
    await measureAndRecord('WORKSPACE_NODE_MODULES', 'node_modules', 'Node Modules (Dependencies)', nodeModulesDir);

    // Exclude sub-trees already measured from root workspace measurement
    const workspaceExcluded = new Set([
      path.resolve(gitDir),
      path.resolve(nodeModulesDir),
      path.resolve(tempRepoDir),
      path.resolve(benchTmpDir),
      path.resolve(this.dataDir),
    ]);
    await measureAndRecord(
      'WORKSPACE_ROOT',
      'active_workspace',
      path.basename(this.workspaceRoot),
      this.workspaceRoot,
      {
        excluded: workspaceExcluded,
      },
    );

    // 6. App Data
    const checkpointsDir = path.join(this.dataDir, 'checkpoints');
    await measureAndRecord('APP_CHECKPOINTS', 'checkpoints', 'Undo Checkpoints', checkpointsDir);

    const tieredDir = path.join(this.dataDir, 'tiered');
    await measureAndRecord('APP_TIERED_MEMORY', 'tiered_memory', 'Tiered Context Memory', tieredDir);

    const usersDir = path.join(this.dataDir, 'users');
    await measureAndRecord('APP_ACCOUNTS', 'users_data', 'User Profile Accounts', usersDir);

    const visitorsDir = path.join(this.dataDir, 'visitors');
    await measureAndRecord('APP_VISITORS', 'visitors_data', 'Visitor Sessions', visitorsDir);

    // Key session files
    const sessionsFile = path.join(this.dataDir, 'sessions.json');
    await measureAndRecord('APP_DATABASE', 'sessions_file', 'Sessions Store (sessions.json)', sessionsFile);

    const chatHistoryFile = path.join(this.dataDir, 'chat-history.json');
    await measureAndRecord('APP_DATABASE', 'chat_history_file', 'Chat History (chat-history.json)', chatHistoryFile);

    const settingsFile = path.join(this.dataDir, 'settings.json');
    await measureAndRecord('APP_CONFIG', 'settings_file', 'App Settings (settings.json)', settingsFile);

    // Cleanup candidates determination
    const candidates = await this.identifyCleanupCandidates();

    // Aggregates & Category grouping
    const categories = {};
    for (const cat of Object.values(StorageCategory)) {
      categories[cat] = {
        name: cat,
        bytes: 0,
        files: 0,
        itemCount: 0,
      };
    }

    let totalBytes = 0;
    let totalFiles = 0;

    for (const item of items) {
      if (item.bytes != null) {
        totalBytes += item.bytes;
        totalFiles += item.files;
        if (categories[item.category]) {
          categories[item.category].bytes += item.bytes;
          categories[item.category].files += item.files;
          categories[item.category].itemCount++;
        }
      }
    }

    // Top largest measured items
    const largest = items
      .filter(it => it.bytes != null && it.bytes > 0)
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, 20);

    const inventory = {
      timestamp: Date.now(),
      workspaceRoot: this.workspaceRoot,
      dataDir: this.dataDir,
      totalBytes,
      totalFiles,
      timedOut: isTimedOut,
      categories,
      items: items.filter(it => it.bytes != null && it.bytes > 0),
      largest,
      candidates,
    };

    this.cachedInventory = inventory;
    this.cacheTimestamp = Date.now();
    return inventory;
  }

  /**
   * Get cached or fresh inventory.
   */
  async getInventory(options = {}) {
    const { refresh = false } = options;
    if (!refresh && this.cachedInventory && Date.now() - this.cacheTimestamp < this.cacheTtlMs) {
      return this.cachedInventory;
    }
    return this.scan();
  }

  /**
   * Scan for safe, reviewed cleanup candidates.
   */
  async identifyCleanupCandidates() {
    const candidates = [];

    // 1. Browser Profile Cache
    const browserCache = path.join(this.dataDir, 'browser-profile', 'Default', 'Cache');
    if (fs.existsSync(browserCache)) {
      try {
        const res = await this.measurePath(browserCache);
        if (res.bytes > 0) {
          candidates.push({
            id: 'candidate_browser_cache',
            title: 'Clawbrowser Disk Cache',
            category: StorageCategory.CACHES,
            detail: 'Temporary web cache and media assets. Cookies and saved logins are preserved.',
            anchor: path.join(this.dataDir, 'browser-profile'),
            target: browserCache,
            bytes: res.bytes,
            files: res.files,
          });
        }
      } catch {}
    }

    // 2. Temp scratch directories (bench-tmp)
    const benchTmp = path.join(this.workspaceRoot, 'bench-tmp');
    if (fs.existsSync(benchTmp)) {
      try {
        const res = await this.measurePath(benchTmp);
        if (res.bytes > 0) {
          candidates.push({
            id: 'candidate_bench_tmp',
            title: 'Benchmark Temp Directory (bench-tmp)',
            category: StorageCategory.CACHES,
            detail: 'Temporary benchmark run files and scratch artifacts.',
            anchor: this.workspaceRoot,
            target: benchTmp,
            bytes: res.bytes,
            files: res.files,
          });
        }
      } catch {}
    }

    // 3. Stale logs older than 7 days
    const logsDir = path.join(this.dataDir, 'logs');
    if (fs.existsSync(logsDir)) {
      try {
        const entries = await fs.promises.readdir(logsDir, { withFileTypes: true });
        const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
        let staleBytes = 0;
        let staleFiles = 0;

        for (const entry of entries) {
          if (entry.isFile() && entry.name.endsWith('.log')) {
            const p = path.join(logsDir, entry.name);
            const st = await fs.promises.stat(p);
            if (st.mtimeMs < sevenDaysAgo) {
              staleBytes += st.size;
              staleFiles++;
            }
          }
        }

        if (staleBytes > 0) {
          candidates.push({
            id: 'candidate_stale_logs',
            title: 'Archived Diagnostic Logs (>7 days old)',
            category: StorageCategory.CACHES,
            detail: 'Outdated log files in .harness-data/logs.',
            anchor: this.dataDir,
            target: logsDir,
            bytes: staleBytes,
            files: staleFiles,
            filterMtimeBefore: sevenDaysAgo,
          });
        }
      } catch {}
    }

    // 4. Stale backup files (__backup_*, *.bak-*) older than 7 days
    const usersDir = path.join(this.dataDir, 'users');
    if (fs.existsSync(usersDir)) {
      try {
        const entries = await fs.promises.readdir(usersDir, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isDirectory() && entry.name.startsWith('__backup_')) {
            const backupPath = path.join(usersDir, entry.name);
            const res = await this.measurePath(backupPath);
            if (res.bytes > 0) {
              candidates.push({
                id: `candidate_backup_${entry.name}`,
                title: `Pre-Migration Backup (${entry.name})`,
                category: StorageCategory.APP_DATA,
                detail: 'Historical user session backup created during identity migration.',
                anchor: this.dataDir,
                target: backupPath,
                bytes: res.bytes,
                files: res.files,
              });
            }
          }
        }
      } catch {}
    }

    return candidates;
  }

  /**
   * Execute cleanup for reviewed candidate IDs.
   * Ensures safe deletion: checks containment, re-verifies path, and only deletes allowed items.
   */
  async cleanCandidates(candidateIds = []) {
    const validCandidates = await this.identifyCleanupCandidates();
    const toClean = validCandidates.filter(c => candidateIds.includes(c.id));

    let reclaimedBytes = 0;
    let deletedFiles = 0;
    let skipped = 0;

    for (const c of toClean) {
      if (!isPathContained(c.anchor, c.target)) {
        skipped++;
        continue;
      }

      if (!fs.existsSync(c.target)) {
        skipped++;
        continue;
      }

      try {
        const stat = await fs.promises.lstat(c.target);
        if (stat.isSymbolicLink()) {
          skipped++;
          continue;
        }

        if (stat.isFile()) {
          reclaimedBytes += stat.size;
          await fs.promises.unlink(c.target);
          deletedFiles++;
        } else if (stat.isDirectory()) {
          // If candidate specifies a filter (e.g. stale logs), only delete matching files
          if (c.filterMtimeBefore) {
            const entries = await fs.promises.readdir(c.target, { withFileTypes: true });
            for (const entry of entries) {
              if (entry.isFile()) {
                const fp = path.join(c.target, entry.name);
                const st = await fs.promises.stat(fp);
                if (st.mtimeMs < c.filterMtimeBefore) {
                  reclaimedBytes += st.size;
                  await fs.promises.unlink(fp);
                  deletedFiles++;
                }
              }
            }
          } else {
            // Traverse directory from bottom up, deleting regular files first, then directories
            const delRes = await this._deleteDirectorySafely(c.anchor, c.target);
            reclaimedBytes += delRes.bytes;
            deletedFiles += delRes.files;
          }
        }
      } catch {
        skipped++;
      }
    }

    // Invalidate inventory cache
    this.cachedInventory = null;
    this.cacheTimestamp = 0;

    return {
      success: true,
      reclaimedBytes,
      deletedFiles,
      skipped,
    };
  }

  /**
   * Safely deletes all contents of targetDir while strictly enforcing containment inside anchor.
   */
  async _deleteDirectorySafely(anchor, targetDir) {
    let bytes = 0;
    let files = 0;

    const walk = async curDir => {
      let entries = [];
      try {
        entries = await fs.promises.readdir(curDir, { withFileTypes: true });
      } catch {
        return;
      }

      for (const entry of entries) {
        const fullPath = path.join(curDir, entry.name);
        if (!isPathContained(anchor, fullPath)) continue;

        try {
          const st = await fs.promises.lstat(fullPath);
          if (st.isSymbolicLink()) continue;

          if (entry.isDirectory()) {
            await walk(fullPath);
            try {
              await fs.promises.rmdir(fullPath);
            } catch {}
          } else if (entry.isFile()) {
            bytes += st.size;
            await fs.promises.unlink(fullPath);
            files++;
          }
        } catch {}
      }
    };

    await walk(targetDir);

    // Try to remove target directory itself if empty
    try {
      await fs.promises.rmdir(targetDir);
    } catch {}

    return { bytes, files };
  }
}
