import { exec } from 'child_process';
import util from 'util';
import path from 'path';
import fs from 'fs';
import { EventEmitter } from 'events';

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
          'Accept': 'application/vnd.github.v3+json'
        }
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
        htmlUrl: c.html_url || ''
      }));
    } catch (err) {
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
          'Accept': 'application/vnd.github.v3+json'
        }
      });
      clearTimeout(timeoutId);
      if (res.ok) {
        const release = await res.json();
        return {
          tagName: release.tag_name,
          name: release.name,
          publishedAt: release.published_at,
          body: release.body,
          htmlUrl: release.html_url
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
          offlineNotice: 'Using cached status (remote unreachable)'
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
        offlineNotice: 'Remote repository currently unreachable or rate limited'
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
      offline: false
    };

    return this.cachedStatus;
  }

  async syncUpstream() {
    if (!fs.existsSync(this.localRepoPath)) {
      throw new Error(`Local repo path ${this.localRepoPath} does not exist`);
    }

    try {
      const { stdout: fetchOut } = await execPromise('git fetch origin', { cwd: this.localRepoPath });
      const { stdout: pullOut } = await execPromise('git pull origin main --ff-only', { cwd: this.localRepoPath })
        .catch(async () => {
          // If default branch is master or detached
          return await execPromise('git pull origin HEAD', { cwd: this.localRepoPath });
        });

      const updatedSha = await this.getLocalCommitSha();
      const status = await this.checkUpdates();
      
      return {
        success: true,
        output: `${fetchOut}\n${pullOut}`.trim(),
        updatedSha,
        status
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
}

export const repoUpdater = new RepoUpdater();
