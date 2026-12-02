import { exec } from 'child_process';
import util from 'util';
import path from 'path';
import fs from 'fs';
import { EventEmitter } from 'events';
import { classifyCommit, summarizePorts } from './lib/upstreamTriage.js';

const execPromise = util.promisify(exec);

export class RepoUpdater extends EventEmitter {
  constructor(options = {}) {
    super();
    this.repoOwner = 'Sanuu7';
    this.repoName = 'AndroidHarness';
    this.repoUrl = 'https://github.com/Sanuu7/AndroidHarness';
    this.localRepoPath = options.localRepoPath || path.join(process.cwd(), 'temp_repo');
    this.lastChecked = null;
    this.cachedStatus = null;
    this.timer = null;
  }

  startAutoPolling(intervalMinutes = 30) {
    this.stopAutoPolling();
    const ms = Math.max(intervalMinutes, 5) * 60 * 1000;
    this.timer = setInterval(async () => {
      try {
        const status = await this.checkUpdates();
        if (status.hasUpdate) {
          this.emit('update-available', status);
        }
      } catch (err) {
        console.error('Auto-update check failed:', err.message);
      }
    }, ms);
  }

  stopAutoPolling() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async getLocalCommitSha() {
    try {
      if (fs.existsSync(this.localRepoPath)) {
        const { stdout } = await execPromise('git rev-parse HEAD', { cwd: this.localRepoPath });
        return stdout.trim();
      }
    } catch (e) {
      console.warn('Unable to get local commit SHA:', e.message);
    }
    return null;
  }

  async fetchGitHubCommits() {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000);
      const url = `https://api.github.com/repos/${this.repoOwner}/${this.repoName}/commits?per_page=15`;
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'WindowsHarness-Agent/1.0',
          Accept: 'application/vnd.github.v3+json',
        },
      });
      clearTimeout(timeoutId);

      if (!res.ok) {
        console.warn(`GitHub API returned HTTP ${res.status}: ${res.statusText}`);
        return null;
      }

      const commits = await res.json();
      if (!Array.isArray(commits)) return null;
      return commits.map(c => ({
        sha: c.sha,
        shortSha: c.sha ? c.sha.substring(0, 7) : '',
        message: c.commit ? c.commit.message : '',
        title: c.commit && c.commit.message ? c.commit.message.split('\n')[0] : '',
        author: c.commit && c.commit.author ? c.commit.author.name : 'Unknown',
        date: c.commit && c.commit.author ? c.commit.author.date : '',
        htmlUrl: c.html_url || '',
      }));
    } catch (err) {
      if (err.message && (err.message.includes('fetch failed') || err.message.includes('ENOTFOUND'))) {
        // Offline or isolated network environment - silent graceful fallback
        return null;
      }
      console.warn('GitHub commits fetch failed:', err.message);
      return null;
    }
  }

  async fetchGitHubLatestRelease() {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      const url = `https://api.github.com/repos/${this.repoOwner}/${this.repoName}/releases/latest`;
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'WindowsHarness-Agent/1.0',
          Accept: 'application/vnd.github.v3+json',
        },
      });
      clearTimeout(timeoutId);
      if (res.ok) {
        const release = await res.json();
        return {
          tagName: release.tag_name,
          name: release.name,
          publishedAt: release.published_at,
          body: release.body,
          htmlUrl: release.html_url,
        };
      }
    } catch (e) {
      // Releases might not exist, timed out, or rate-limited
    }
    return null;
  }

  async checkUpdates() {
    const localSha = await this.getLocalCommitSha();
    let commits = null;
    let release = null;

    try {
      commits = await this.fetchGitHubCommits();
      release = await this.fetchGitHubLatestRelease();
    } catch (e) {
      console.warn('checkUpdates warning:', e.message);
    }

    if (!commits || !Array.isArray(commits) || commits.length === 0) {
      if (this.cachedStatus) {
        return {
          ...this.cachedStatus,
          offline: true,
          offlineNotice: 'Using cached status (remote unreachable)',
        };
      }
      return {
        repoUrl: this.repoUrl,
        repoOwner: this.repoOwner,
        repoName: this.repoName,
        localSha: localSha || 'Local',
        localShortSha: localSha ? localSha.substring(0, 7) : 'Local',
        latestRemoteSha: 'Offline',
        latestRemoteShortSha: 'Offline',
        hasUpdate: false,
        commitsBehind: 0,
        latestCommit: null,
        latestRelease: null,
        recentCommits: [],
        lastChecked: new Date().toISOString(),
        offline: true,
        offlineNotice: 'Remote repository currently unreachable or rate limited',
      };
    }

    const latestRemoteCommit = commits[0];
    const isUpToDate = localSha && latestRemoteCommit && localSha === latestRemoteCommit.sha;

    let commitsBehind = 0;
    if (localSha && commits.length > 0) {
      const idx = commits.findIndex(c => c.sha === localSha);
      commitsBehind = idx === -1 ? (isUpToDate ? 0 : commits.length) : idx;
    }

    this.lastChecked = new Date().toISOString();
    this.cachedStatus = {
      repoUrl: this.repoUrl,
      repoOwner: this.repoOwner,
      repoName: this.repoName,
      localSha: localSha || 'Unknown',
      localShortSha: localSha ? localSha.substring(0, 7) : 'Unknown',
      latestRemoteSha: latestRemoteCommit ? latestRemoteCommit.sha : 'Unknown',
      latestRemoteShortSha: latestRemoteCommit ? latestRemoteCommit.shortSha : 'Unknown',
      hasUpdate: !isUpToDate && commitsBehind > 0,
      commitsBehind,
      latestCommit: latestRemoteCommit || null,
      latestRelease: release,
      recentCommits: commits,
      lastChecked: this.lastChecked,
      offline: false,
    };

    return this.cachedStatus;
  }

  // Resolve the remote tracking ref (handles main/master defaults).
  async resolveRemoteRef() {
    try {
      const { stdout } = await execPromise('git symbolic-ref --short refs/remotes/origin/HEAD', {
        cwd: this.localRepoPath,
      });
      const ref = stdout.trim();
      if (ref) return ref;
    } catch {
      /* fall through */
    }
    for (const cand of ['origin/main', 'origin/master']) {
      try {
        await execPromise(`git rev-parse --verify ${cand}`, { cwd: this.localRepoPath });
        return cand;
      } catch {
        /* try next */
      }
    }
    return 'origin/main';
  }

  // Fresh ahead/behind counts vs the remote ref (must run after a fetch).
  async getDiverge(remoteRef) {
    try {
      const { stdout } = await execPromise(`git rev-list --left-right --count "${remoteRef}"...HEAD`, {
        cwd: this.localRepoPath,
      });
      const [left, right] = stdout.trim().split(/\s+/).map(Number);
      // left = commits only upstream (we don't have) => behind
      // right = commits only in HEAD (local-only) => ahead
      return { ahead: right || 0, behind: left || 0 };
    } catch {
      return { ahead: 0, behind: 0 };
    }
  }

  async getWorkingTreeStatus() {
    try {
      const { stdout } = await execPromise('git status --porcelain', { cwd: this.localRepoPath });
      const changes = stdout
        .split('\n')
        .filter(Boolean)
        .map(line => ({ status: line.substring(0, 2).trim(), path: line.substring(3).trim() }));
      return { dirty: changes.length > 0, changes };
    } catch {
      return { dirty: false, changes: [] };
    }
  }

  async fetchIncomingCommits(remoteRef) {
    try {
      const { stdout } = await execPromise(`git log --oneline -n 20 HEAD.."${remoteRef}"`, { cwd: this.localRepoPath });
      return stdout
        .split('\n')
        .filter(Boolean)
        .map(line => {
          const m = line.match(/^([0-9a-f]{7,40})\s+(.*)$/);
          return { shortSha: m ? m[1].substring(0, 7) : '', title: m ? m[2] : line };
        });
    } catch {
      return [];
    }
  }

  // Non-destructive preview: fetches remote-tracking refs only (never touches the
  // working tree) and reports divergence + what a sync would pull.
  async previewSync() {
    if (!fs.existsSync(this.localRepoPath)) {
      throw new Error(`Local repo path ${this.localRepoPath} does not exist`);
    }
    await execPromise('git fetch origin --quiet', { cwd: this.localRepoPath, timeout: 15000 }).catch(() => {});
    const remoteRef = await this.resolveRemoteRef();
    const diverge = await this.getDiverge(remoteRef);
    const incoming = await this.fetchIncomingCommits(remoteRef);
    const working = await this.getWorkingTreeStatus();
    return {
      remoteRef,
      ahead: diverge.ahead,
      behind: diverge.behind,
      diverged: diverge.ahead > 0 && diverge.behind > 0,
      canFastForward: diverge.behind > 0 && diverge.ahead === 0,
      upToDate: diverge.ahead === 0 && diverge.behind === 0,
      localOnly: diverge.ahead > 0 && diverge.behind === 0,
      incomingCount: incoming.length,
      incomingCommits: incoming,
      workingTreeDirty: working.dirty,
      workingTreeChanges: working.changes,
      workingTreeChangeCount: working.changes.length,
    };
  }

  async syncUpstream({ dryRun = false, force = false } = {}) {
    if (!fs.existsSync(this.localRepoPath)) {
      throw new Error(`Local repo path ${this.localRepoPath} does not exist`);
    }

    const preview = await this.previewSync();

    if (dryRun) {
      return { success: true, dryRun: true, preview };
    }

    // Safety guardrails — never let an upstream sync stomp on work we built.
    if (preview.workingTreeDirty && !force) {
      return {
        success: false,
        safeAbort: true,
        preview,
        error: 'Aborted: the local repo has uncommitted changes. Commit or stash them first, or re-sync with force.',
      };
    }
    if (preview.diverged && !force) {
      return {
        success: false,
        safeAbort: true,
        preview,
        error: `Aborted: local and upstream diverged (${preview.ahead} ahead / ${preview.behind} behind). Rebase, or explicitly force a sync.`,
      };
    }

    try {
      const { stdout: fetchOut } = await execPromise('git fetch origin', { cwd: this.localRepoPath });
      let pullOut = '';
      try {
        const pulled = await execPromise('git pull origin main --ff-only', { cwd: this.localRepoPath });
        pullOut = pulled.stdout;
      } catch (e) {
        // Fallback for differently-named default branches (still fast-forward safe).
        const pulled = await execPromise('git pull origin HEAD --ff-only', { cwd: this.localRepoPath });
        pullOut = pulled.stdout;
      }
      const updatedSha = await this.getLocalCommitSha();
      return {
        success: true,
        output: `${fetchOut}\n${pullOut}`.trim(),
        updatedSha,
        preview,
      };
    } catch (err) {
      throw new Error(`Sync failed: ${err.message}`);
    }
  }

  async getDiff() {
    if (!fs.existsSync(this.localRepoPath)) return '';
    try {
      const { stdout } = await execPromise('git diff HEAD~1 HEAD', { cwd: this.localRepoPath });
      return stdout;
    } catch (e) {
      return '';
    }
  }

  // ── Feature-port triage (non-destructive) ────────────────────────────
  // The upstream repo is Android; we never auto-merge it into the Windows
  // tree. Instead we classify incoming commits so a maintainer can decide
  // which feature is worth porting to the Windows stack.

  // List the files changed by a single commit.
  async fetchCommitFiles(sha) {
    try {
      const { stdout } = await execPromise(`git diff-tree --no-commit-id --name-only -r ${sha}`, {
        cwd: this.localRepoPath,
      });
      return stdout
        .split('\n')
        .map(l => l.trim())
        .filter(Boolean);
    } catch {
      return [];
    }
  }

  // Fetch detailed incoming commits (sha, title, files) since the local mirror HEAD.
  async fetchDetailedIncomingCommits(remoteRef) {
    try {
      const { stdout } = await execPromise(`git log --pretty=format:%H%x09%s HEAD.."${remoteRef}"`, {
        cwd: this.localRepoPath,
      });
      const lines = stdout.split('\n').filter(Boolean);
      const out = [];
      for (const line of lines) {
        const tab = line.indexOf('\t');
        if (tab === -1) continue;
        const sha = line.slice(0, tab).trim();
        const title = line.slice(tab + 1).trim();
        const files = await this.fetchCommitFiles(sha);
        out.push({ sha, title, files });
      }
      return out;
    } catch {
      return [];
    }
  }

  // Classify incoming commits and return a triage report.
  // @param {object} options - { remoteRef } (auto-resolved if omitted)
  async triageIncoming(options = {}) {
    if (!fs.existsSync(this.localRepoPath)) {
      throw new Error(`Local repo path ${this.localRepoPath} does not exist`);
    }
    await execPromise('git fetch origin --quiet', { cwd: this.localRepoPath, timeout: 15000 }).catch(() => {});
    const remoteRef = options.remoteRef || (await this.resolveRemoteRef());

    const incomingCommits = await this.fetchDetailedIncomingCommits(remoteRef);
    const classified = incomingCommits.map(c => classifyCommit(c));
    const summary = summarizePorts(classified);

    return {
      remoteRef,
      reviewedSha: await this.getLocalCommitSha(),
      commits: classified,
      summary,
    };
  }
}

export const repoUpdater = new RepoUpdater();
