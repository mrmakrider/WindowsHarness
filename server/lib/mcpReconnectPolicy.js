/**
 * mcpReconnectPolicy.js — startup auto-reconnect policy.
 *
 * Ported from upstream AndroidHarness `McpReconnectPolicy.kt`.
 *
 * A server that connected successfully at least once (via a connect, a
 * test, or an OAuth completion) records a marker. At startup the manager
 * reconnects exactly the enabled, previously-connected servers. A past
 * failure never disqualifies a server — networks come up after the app
 * does, and a fresh attempt each launch is the whole point.
 *
 * Only app-side (global) servers are recorded. Workspace `.harness/mcp.json`
 * servers stay lazy so a cloned repo's config never spawns commands at
 * startup (security).
 */
import fs from 'fs';
import path from 'path';

export class McpReconnectPolicy {
  /**
   * @param {object} opts
   * @param {string} opts.statusFile absolute path to the persisted status JSON
   */
  constructor({ statusFile }) {
    this.statusFile = statusFile;
  }

  load() {
    try {
      const raw = fs.readFileSync(this.statusFile, 'utf-8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      /* missing/corrupt -> empty */
    }
    return {};
  }

  save(stored) {
    try {
      const tmp = this.statusFile + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(stored, null, 2), 'utf-8');
      fs.renameSync(tmp, this.statusFile);
    } catch {
      /* best-effort */
    }
  }

  recordConnected(serverId, toolCount) {
    const stored = this.load();
    stored[serverId] = { toolCount, connectedAtMs: Date.now() };
    this.save(stored);
  }

  remove(serverId) {
    const stored = this.load();
    delete stored[serverId];
    this.save(stored);
  }

  /**
   * Enabled, previously-connected servers to reconnect at startup.
   * @param {Array} servers registered server configs (with .id/.enabled)
   * @returns {Array} candidate server configs
   */
  candidates(servers) {
    const stored = this.load();
    return servers.filter(s => s.enabled && Object.prototype.hasOwnProperty.call(stored, s.id));
  }
}

export function defaultStatusPath(dataDir) {
  return path.join(dataDir, 'mcp-status.json');
}
