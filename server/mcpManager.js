import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { McpClient } from './lib/mcpClient.js';
import { McpAuthRequiredError } from './lib/httpMcpClient.js';
import * as oauth from './lib/mcpOAuth.js';
import { McpReconnectPolicy, defaultStatusPath } from './lib/mcpReconnectPolicy.js';
import { sanitizeComponent, toolName, resolveRawToolName } from './lib/mcpNames.js';
import { parse } from './lib/mcpConfigParser.js';
import { secureStore, secureLoad } from './lib/dpapi.js';
import { KeyedLock } from './lib/keyedLock.js';
import {
  TRUST_MODE,
  collectTrustItems,
  createEmptyTrustRecord,
  getTrustItemState,
  isTrustItemApproved,
  approveTrustItems,
  declineTrustItems,
  forgetTrustItems,
} from './lib/workspaceTrust.js';

export { sanitizeComponent, toolName, resolveRawToolName };

/**
 * Model Context Protocol (MCP) Server Hub Manager.
 *
 * Extends the config-only hub with a real MCP client: enabled stdio
 * servers can be connected, their tools discovered and called. Inspired
 * by Cline and OpenHands MCP server integration, and hardened to match
 * upstream AndroidHarness's `McpManager.kt`:
 *
 *   - 15s handshake timeout + process-liveness (in `McpClient`)
 *   - startup auto-reconnect for previously-connected servers
 *   - per-server mutex so a reconnect and a manual connect never double-spawn
 *   - one automatic retry on cold-start failure
 *   - tool namespace `mcp__<server>__<tool>` (sanitized)
 *   - config integrity HMAC sidecar (anti-tamper)
 *   - OAuth 2.1 flow for remote servers (401 -> discovery -> PKCE -> tokens)
 *
 * @class
 */
const DATA_DIR = path.join(process.cwd(), '.harness-data');
const MCP_FILE = path.join(DATA_DIR, 'mcp_servers.json');
const HMAC_KEY_FILE = path.join(DATA_DIR, 'mcp-hmac.key');
const OAUTH_FILE = path.join(DATA_DIR, 'mcp-oauth.json');
const APPROVALS_FILE = path.join(DATA_DIR, 'mcp-approvals.json');
const WORKSPACE_TRUST_FILE = path.join(DATA_DIR, 'workspace-trust.json');
const WORKSPACE_CONFIG_REL = path.join('.harness', 'mcp.json');

const DEFAULT_MCP_SERVERS = [
  {
    id: 'windows-powershell',
    name: 'Windows PowerShell Native',
    type: 'builtin',
    command: 'powershell.exe',
    args: ['-NoProfile', '-ExecutionPolicy', 'Bypass'],
    env: {},
    enabled: true,
    description: 'Native Windows execution, background jobs, process manager, and build toolchains.',
    status: 'connected',
    toolsCount: 4,
  },
  {
    id: 'edge-browser-automation',
    name: 'Microsoft Edge Browser',
    type: 'builtin',
    command: 'msedge.exe',
    args: ['--remote-debugging-port=9222'],
    env: {},
    enabled: true,
    description: '12 dedicated browser tools: DOM inspection, click, type, screenshot, network, and live view.',
    status: 'connected',
    toolsCount: 12,
  },
  {
    id: 'github-mcp',
    name: 'GitHub Server',
    type: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-github'],
    env: { GITHUB_PERSONAL_ACCESS_TOKEN: '' },
    enabled: false,
    description: 'Model Context Protocol server for GitHub issues, pull requests, branches, and code search.',
    status: 'disabled',
    toolsCount: 0,
  },
  {
    id: 'sqlite-mcp',
    name: 'SQLite Database Hub',
    type: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-sqlite', '--db-path', './workspace.db'],
    env: {},
    enabled: false,
    description: 'Query, analyze, and introspect local SQLite relational databases.',
    status: 'disabled',
    toolsCount: 0,
  },
  {
    id: 'fetch-mcp',
    name: 'Web Fetch & Scraper',
    type: 'stdio',
    command: 'uvx',
    args: ['mcp-server-fetch'],
    env: {},
    enabled: false,
    description: 'HTML extraction, documentation scraping, and HTTP fetching for agent context.',
    status: 'disabled',
    toolsCount: 0,
  },
];

/** Sanitize a component for tool names: mcp__<server>__<tool>. */
// (see ./lib/mcpNames.js — re-exported above)

function sha256(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex');
}

export class McpManager {
  constructor({ autoReconnect = true } = {}) {
    this.ensureDataDir();
    // Live client instances: id -> { client: McpClient, tools: [], connected, error }
    this.liveClients = new Map();
    // Per-server keyed lock (timeout-aware) to prevent duplicate spawns and to
    // isolate a hung server/refresh so it cannot block other servers.
    this.locks = new KeyedLock();
    // OAuth challenges from last 401 (serverId -> resource_metadata url)
    this.authChallenges = new Map();
    // Pending OAuth handshake (serverName, state, verifier, context)
    this.pendingAuth = null;
    this.reconnect = new McpReconnectPolicy({ statusFile: defaultStatusPath(DATA_DIR) });
    this._configTampered = false;
    // Workspace .harness/mcp.json approval gate (security-battery D1):
    // workspace: server id -> approval fingerprint (sid256 of config text).
    this._workspaceApprovals = this._loadApprovals();

    // Auto-reconnect previously-connected enabled servers at startup. Can be
    // disabled for tests or clean boot (also via env guard).
    const noAuto = process.env.MCP_DISABLE_AUTORECONNECT === '1';
    if (autoReconnect && !noAuto) {
      this._autoReconnect();
    }
  }

  ensureDataDir() {
    if (!fs.existsSync(DATA_DIR)) {
      try {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      } catch {}
    }
    if (!fs.existsSync(MCP_FILE)) {
      try {
        fs.writeFileSync(MCP_FILE, JSON.stringify(DEFAULT_MCP_SERVERS, null, 2), 'utf-8');
      } catch {}
    }
  }

  // ------------------------------------------------------------------
  // Config integrity (HMAC sidecar)
  // ------------------------------------------------------------------

  _hmacKey() {
    try {
      if (fs.existsSync(HMAC_KEY_FILE)) {
        return fs.readFileSync(HMAC_KEY_FILE, 'utf-8').trim();
      }
      const key = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(HMAC_KEY_FILE, key, 'utf-8');
      return key;
    } catch {
      return null;
    }
  }

  _computeHmac(text) {
    const key = this._hmacKey();
    if (!key) return null;
    return crypto.createHmac('sha256', key).update(text).digest('base64');
  }

  _verifyHmac(fileText) {
    try {
      const sidecar = `${MCP_FILE}.hmac`;
      if (!fs.existsSync(sidecar)) {
        // First run: adopt current file.
        const sig = this._computeHmac(fileText);
        if (sig) fs.writeFileSync(sidecar, sig, 'utf-8');
        return true;
      }
      const stored = fs.readFileSync(sidecar, 'utf-8').trim();
      const expected = this._computeHmac(fileText);
      if (!expected) return true; // no key -> degrade to accept
      return stored === expected;
    } catch {
      return true;
    }
  }

  _writeHmac(fileText) {
    const sig = this._computeHmac(fileText);
    if (sig) {
      try {
        fs.writeFileSync(`${MCP_FILE}.hmac`, sig, 'utf-8');
      } catch {}
    }
  }

  getServers() {
    this.ensureDataDir();
    try {
      const raw = fs.readFileSync(MCP_FILE, 'utf-8');
      if (!this._verifyHmac(raw)) {
        this._configTampered = true;
        // Refuse tampered contents: return built-in defaults only, marked.
        return this._withTamperedFlag(DEFAULT_MCP_SERVERS);
      }
      this._configTampered = false;
      const servers = JSON.parse(raw);
      for (const s of servers) {
        const live = this.liveClients.get(s.id);
        if (live && live.connected) {
          s.status = 'connected';
          s.toolsCount = live.tools ? live.tools.length : s.toolsCount;
        } else if (this.authChallenges.has(s.id)) {
          // A pending OAuth challenge outranks a stale connection error so the
          // UI surfaces the Authenticate action (otherwise a one-off 401 would
          // leave the server stuck in an error state with no way to authorize).
          s.status = 'auth';
          s.error = 'Authorization required. Tap Authenticate to connect your account.';
          s.needsAuth = true;
        } else if (live && live.error) {
          s.status = 'error';
          s.error = live.error;
        } else if (s.enabled && s.type !== 'builtin') {
          s.status = s.status === 'connected' ? 'idle' : s.status;
        }
      }
      return servers;
    } catch {
      return DEFAULT_MCP_SERVERS;
    }
  }

  _withTamperedFlag(servers) {
    try {
      return servers.map(s => ({ ...s, tampered: true }));
    } catch {
      return servers;
    }
  }

  get configTampered() {
    return this._configTampered;
  }

  saveServers(servers) {
    this.ensureDataDir();
    const text = JSON.stringify(servers, null, 2);
    fs.writeFileSync(MCP_FILE, text, 'utf-8');
    this._writeHmac(text);
  }

  addServer(serverConfig) {
    const servers = this.getServers().filter(s => !s.tampered);
    const id = serverConfig.id || serverConfig.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    if (servers.find(s => s.id === id)) {
      throw new Error(`An MCP server with ID '${id}' already exists.`);
    }

    const type = serverConfig.type || 'stdio';
    const urlPattern = new RegExp('^https?://');
    if ((type === 'url' || type === 'http' || type === 'sse') && !urlPattern.test(serverConfig.url || '')) {
      throw new Error(`${type.toUpperCase()}-type MCP servers require a valid http(s):// URL.`);
    }

    const newServer = {
      id,
      name: serverConfig.name || 'Custom MCP Server',
      type,
      url: type === 'url' || type === 'http' || type === 'sse' ? serverConfig.url : serverConfig.url || '',
      command: type === 'url' || type === 'http' || type === 'sse' ? '' : serverConfig.command || '',
      args: Array.isArray(serverConfig.args) ? serverConfig.args : serverConfig.args ? [serverConfig.args] : [],
      env: serverConfig.env || {},
      headers: serverConfig.headers || {},
      auth: serverConfig.auth || {},
      enabled: serverConfig.enabled !== false,
      description: serverConfig.description || 'Custom MCP server configuration.',
      status: serverConfig.enabled === false ? 'disabled' : 'idle',
      toolsCount: 0,
    };

    servers.push(newServer);
    this.saveServers(servers);
    return newServer;
  }

  updateServer(id, updates) {
    const servers = this.getServers().filter(s => !s.tampered);
    const idx = servers.findIndex(s => s.id === id);
    if (idx === -1) {
      throw new Error(`MCP server '${id}' not found.`);
    }

    servers[idx] = {
      ...servers[idx],
      ...updates,
      id: servers[idx].id, // Protect ID
    };

    if (updates.enabled !== undefined) {
      servers[idx].status = updates.enabled ? (servers[idx].type === 'builtin' ? 'connected' : 'idle') : 'disabled';
    }

    this.saveServers(servers);
    // If the server is disabled while live, tear down the connection.
    if (updates.enabled === false) {
      this.disconnectServer(id).catch(() => {});
      this.authChallenges.delete(id);
    }
    return servers[idx];
  }

  deleteServer(id) {
    const servers = this.getServers().filter(s => !s.tampered);
    const server = servers.find(s => s.id === id);
    if (server && server.type === 'builtin') {
      throw new Error(`Built-in MCP server '${id}' cannot be deleted.`);
    }
    this.disconnectServer(id).catch(() => {});
    this.authChallenges.delete(id);
    this.reconnect.remove(id);
    this._removeOAuthState(id);
    const filtered = servers.filter(s => s.id !== id);
    this.saveServers(filtered);
    return { success: true, id };
  }

  toggleServer(id, enabled) {
    return this.updateServer(id, { enabled });
  }

  // ------------------------------------------------------------------
  // Per-server lock
  // ------------------------------------------------------------------

  _lockFor(id) {
    // Compatibility shim — exposes the current lock chain promise for `id`.
    return this.locks.withLock(id, () => Promise.resolve()).catch(() => undefined);
  }

  /**
   * Exclusive per-server work, with a safety timeout so a hung operation (e.g.
   * a wedged OAuth refresh or slow stdio server) cannot hold a server's lock
   * forever and block later connect attempts.
   */
  _withLock(id, fn, { timeoutMs = 30000 } = {}) {
    return this.locks.withLock(id, fn, { timeoutMs });
  }

  // ------------------------------------------------------------------
  // Live connection management
  // ------------------------------------------------------------------

  isSecondary(id) {
    const servers = this.getServers();
    const s = servers.find(x => x.id === id);
    return !!s && s.type !== 'builtin';
  }

  /**
   * Resolve auth config for a remote (URL) MCP server into a bearer-token
   * string (or null). Supports:
   *   - OAuth state (from a completed OAuth flow), refreshed if expired
   *   - a literal static token: { kind: 'bearer', token: '...' }
   *   - a token loaded from a JSON file: { kind: 'bearer', tokenFile, tokenPath }
   */
  async _resolveAuthHeader(cfg) {
    const oauthState = this._loadOAuthState(cfg.id);
    if (oauthState && oauth.accessTokenValid(oauthState)) {
      return `Bearer ${oauthState.accessToken}`;
    }
    if (oauthState && oauthState.refreshToken) {
      const refreshed = await this._tryRefreshOAuth(cfg.id, oauthState);
      if (refreshed) return `Bearer ${refreshed}`;
    }
    const a = cfg.auth || {};
    if (a.token) return `Bearer ${a.token}`;
    if (a.tokenFile) {
      try {
        const raw = fs.readFileSync(path.resolve(process.cwd(), a.tokenFile), 'utf-8');
        const parsed = JSON.parse(raw);
        const parts = String(a.tokenPath || '')
          .split('.')
          .filter(Boolean);
        let cur = parsed;
        for (const p of parts) {
          if (cur == null) break;
          cur = cur[p];
        }
        if (typeof cur === 'string' && cur) return `Bearer ${cur}`;
      } catch {
        /* token file missing/unreadable -> fall through */
      }
    }
    return null;
  }

  async _tryConnect(cfg) {
    const opts = { id: cfg.id, name: cfg.name };
    const isRemote = cfg.type === 'url' || cfg.type === 'http' || cfg.type === 'sse';
    if (isRemote) {
      opts.url = cfg.url;
      opts.transportType = cfg.type === 'sse' ? 'sse' : 'http';
      opts.protocolVersion = '2025-06-18';
      // Static request headers (e.g. manually supplied API keys) always apply.
      if (cfg.headers && typeof cfg.headers === 'object') {
        opts.headers = { ...cfg.headers };
      }
      const bearer = await this._resolveAuthHeader(cfg);
      if (bearer) {
        opts.auth = { kind: 'bearer', token: bearer.replace(/^Bearer\s+/i, '') };
        opts.headers = { ...opts.headers, Authorization: `Bearer ${opts.auth.token}` };
      }
    } else {
      opts.command = cfg.command || '';
      opts.args = cfg.args || [];
      opts.env = cfg.env || {};
      opts.cwd = process.cwd();
      opts.protocolVersion = '2024-11-05';
    }

    const client = new McpClient(opts);
    try {
      await client.connect();
      const tools = await client.listTools();
      this.liveClients.set(cfg.id, { client, connected: true, tools, error: null });
      // Record a successful connection for startup auto-reconnect.
      this.reconnect.recordConnected(cfg.id, tools.length);
      return { client, tools };
    } catch (err) {
      const isAuth =
        err instanceof McpAuthRequiredError || /401|authorization required|oauth/i.test(String(err.message));
      if (isAuth) {
        this.authChallenges.set(cfg.id, err instanceof McpAuthRequiredError ? err.resourceMetadataUrl : null);
      }
      this.liveClients.set(cfg.id, { client, connected: false, tools: [], error: err.message });
      try {
        await client.close();
      } catch {}
      const e = new Error(`Failed to connect MCP server '${cfg.id}': ${err.message}`);
      e.isAuth = isAuth;
      throw e;
    }
  }

  async connectServer(id, workspaceRoot = process.cwd()) {
    let servers = this.getServers();
    let cfg = servers.find(s => s.id === id);
    let isWorkspace = false;
    if (!cfg) {
      const merged = this.mergedServers(workspaceRoot);
      cfg = merged.find(s => s.id === id || (s.name && s.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') === id));
      isWorkspace = !!cfg && cfg.source === 'workspace';
    }
    if (!cfg) throw new Error(`MCP server '${id}' not found.`);
    if (cfg.type === 'builtin') {
      throw new Error(`Built-in server '${id}' does not use an MCP transport.`);
    }
    if (isWorkspace && !this.isWorkspaceApproved(workspaceRoot)) {
      throw new Error(`Workspace MCP server '${id}' needs approval before it can run.`);
    }

    return this._withLock(id, async () => {
      const existing = this.liveClients.get(id);
      if (existing && existing.connected && existing.client.isAlive) {
        return {
          success: true,
          serverId: id,
          status: 'connected',
          toolsCount: existing.tools.length,
          tools: existing.tools,
        };
      }

      let attempt = await this._tryConnect(cfg).catch(() => null);
      if (!attempt) {
        // One retry: server binaries sometimes crash once on a cold start.
        attempt = await this._tryConnect(cfg).catch(() => null);
      }
      if (!attempt) {
        const live = this.liveClients.get(id);
        throw new Error(
          live && live.error
            ? `Failed to connect MCP server '${id}': ${live.error}`
            : `Failed to connect MCP server '${id}'`,
        );
      }

      this.authChallenges.delete(id);
      return {
        success: true,
        serverId: id,
        status: 'connected',
        toolsCount: attempt.tools.length,
        tools: attempt.tools,
      };
    });
  }

  async disconnectServer(id) {
    const live = this.liveClients.get(id);
    if (!live) return { success: true, serverId: id, status: 'idle' };
    try {
      await live.client.close();
    } catch {}
    this.liveClients.delete(id);
    return { success: true, serverId: id, status: 'idle' };
  }

  async listAvailableTools() {
    const out = [];
    for (const [id, live] of this.liveClients.entries()) {
      if (live.connected && Array.isArray(live.tools)) {
        for (const t of live.tools) {
          out.push({
            serverId: id,
            tool: t,
            namespacedName: toolName(id, t && t.name),
          });
        }
      }
    }
    return out;
  }

  /** Resolve a namespaced or raw tool name to the raw server tool name. */
  _resolveToolName(serverId, toolNameOrRaw) {
    return resolveRawToolName(toolNameOrRaw);
  }

  async callServerTool(serverId, tool, args = {}) {
    const live = this.liveClients.get(serverId);
    if (!live || !live.connected) {
      throw new Error(`MCP server '${serverId}' is not connected. Call connect first.`);
    }
    const rawName = this._resolveToolName(serverId, tool);
    const content = await live.client.callTool(rawName, args);
    return { content };
  }

  async connectEnabled(workspaceRoot = process.cwd()) {
    const servers = this.mergedServers(workspaceRoot);
    const tasks = [];
    for (const s of servers) {
      if (!s.enabled) continue;
      if (s.source === 'workspace' && !this.isWorkspaceApproved(workspaceRoot)) {
        tasks.push(Promise.resolve({ serverId: s.id, ok: false, blocked: true, error: s.blockedReason }));
        continue;
      }
      if (s.type === 'builtin') continue;
      // Run connects concurrently (each guarded by its own keyed lock + timeout)
      // so a hung server cannot block the connects of every other server.
      tasks.push(
        this.connectServer(s.id)
          .then(r => ({ serverId: s.id, ok: true, ...r }))
          .catch(err => ({
            serverId: s.id,
            ok: false,
            error: err.message,
            isAuth: err.isAuth === true,
          })),
      );
    }
    return (await Promise.all(tasks)).filter(Boolean);
  }

  // ------------------------------------------------------------------
  // Startup auto-reconnect
  // ------------------------------------------------------------------

  _autoReconnect() {
    const servers = this.getServers();
    const candidates = this.reconnect.candidates(servers.filter(s => s.type !== 'builtin'));
    for (const cfg of candidates) {
      this._withLock(cfg.id, () => this._tryConnect(cfg).catch(() => null));
    }
  }

  // ------------------------------------------------------------------
  // Workspace .harness/mcp.json + approval gate (security-battery D1)
  // ------------------------------------------------------------------

  /** Path to the workspace-level MCP config file. */
  _workspaceConfigPath(workspaceRoot = process.cwd()) {
    return path.join(workspaceRoot, WORKSPACE_CONFIG_REL);
  }

  _loadApprovals() {
    try {
      if (!fs.existsSync(APPROVALS_FILE)) return {};
      const parsed = JSON.parse(fs.readFileSync(APPROVALS_FILE, 'utf-8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  _saveApprovals() {
    try {
      fs.writeFileSync(APPROVALS_FILE, JSON.stringify(this._workspaceApprovals, null, 2), 'utf-8');
    } catch {}
  }

  /**
   * Content used for the approval fingerprint: the raw workspace file text
   * plus a hash of the resolved global transports, so changing a workspace
   * or global server definition invalidates a prior approval (mirrors the
   * upstream `workspaceConfigText` binding).
   */
  _workspaceConfigText(workspaceRoot = process.cwd()) {
    const node = this._workspaceConfigPath(workspaceRoot);
    const legacy = fs.existsSync(node) && fs.statSync(node).isFile() ? fs.readFileSync(node, 'utf-8') : null;
    if (legacy == null) return null;
    const globalText = JSON.stringify(this.getServers().filter(s => s.type !== 'builtin'));
    return legacy + '\nHarness configuration\n' + sha256(globalText);
  }

  /** Stable key for a workspace's current config: path + content hash. */
  approvalKey(workspaceRoot = process.cwd()) {
    const text = this._workspaceConfigText(workspaceRoot);
    if (text == null) return null;
    return `${path.resolve(workspaceRoot)}:${sha256(text)}`;
  }

  /**
   * Workspace servers defined in `<workspace>/.harness/mcp.json`, filtering out
   * servers on name collisions (case-insensitive) with globals.
   */
  workspaceConfigs(workspaceRoot = process.cwd()) {
    const node = this._workspaceConfigPath(workspaceRoot);
    if (!fs.existsSync(node) || !fs.statSync(node).isFile()) return [];
    const parsed = parse(fs.readFileSync(node, 'utf-8'));
    const globals = this.getServers().filter(s => s.type !== 'builtin');
    const globalNames = new Set(globals.map(s => String(s.name).toLowerCase()));
    return parsed.filter(s => !globalNames.has(String(s.name || '').toLowerCase()));
  }

  /** True when this exact workspace config was approved by the user. */
  isWorkspaceApproved(workspaceRoot = process.cwd()) {
    const key = this.approvalKey(workspaceRoot);
    if (key == null) return true; // no workspace config -> nothing to gate
    if (Object.prototype.hasOwnProperty.call(this._workspaceApprovals, key)) return true;
    const snap = this.getWorkspaceTrustSnapshot(workspaceRoot);
    if (snap.mode === TRUST_MODE.TRUST_ALL) return true;
    if (snap.mode === TRUST_MODE.BLOCK_ALL) return false;
    return snap.items.length > 0 && snap.items.every(it => it.state === 'approved');
  }

  approvalFingerprint(workspaceRoot = process.cwd()) {
    const text = this._workspaceConfigText(workspaceRoot);
    return text == null ? '' : sha256(text);
  }

  approveWorkspace(workspaceRoot = process.cwd()) {
    const key = this.approvalKey(workspaceRoot);
    if (key == null) return;
    this._workspaceApprovals[key] = Date.now();
    this._saveApprovals();
    // Also mark current workspace servers approved per-item (#136)
    const items = collectTrustItems({ servers: this.workspaceConfigs(workspaceRoot) });
    const records = this._loadWorkspaceTrustRecords();
    const wsKey = path.resolve(workspaceRoot);
    records[wsKey] = approveTrustItems(records[wsKey], items);
    this._saveWorkspaceTrustRecords(records);
  }

  revokeWorkspaceApproval(workspaceRoot = process.cwd()) {
    const key = this.approvalKey(workspaceRoot);
    if (key != null) {
      delete this._workspaceApprovals[key];
      this._saveApprovals();
    }
    const records = this._loadWorkspaceTrustRecords();
    const wsKey = path.resolve(workspaceRoot);
    if (records[wsKey]) {
      records[wsKey] = forgetTrustItems(records[wsKey], null);
      this._saveWorkspaceTrustRecords(records);
    }
  }

  _loadWorkspaceTrustRecords() {
    try {
      if (!fs.existsSync(WORKSPACE_TRUST_FILE)) return {};
      const parsed = JSON.parse(fs.readFileSync(WORKSPACE_TRUST_FILE, 'utf-8'));
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  _saveWorkspaceTrustRecords(records) {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(WORKSPACE_TRUST_FILE, JSON.stringify(records, null, 2), 'utf-8');
    } catch {}
  }

  getWorkspaceTrustSnapshot(workspaceRoot = process.cwd()) {
    const wsKey = path.resolve(workspaceRoot);
    const records = this._loadWorkspaceTrustRecords();
    const record = records[wsKey] || createEmptyTrustRecord(TRUST_MODE.ASK_CHANGES);
    const rawItems = collectTrustItems({ servers: this.workspaceConfigs(workspaceRoot) });
    const legacyApproved = (() => {
      const k = this.approvalKey(workspaceRoot);
      return k ? Object.prototype.hasOwnProperty.call(this._workspaceApprovals, k) : false;
    })();
    const effectiveRecord = legacyApproved && Object.keys(record.items || {}).length === 0
      ? approveTrustItems(record, rawItems)
      : record;
    const items = rawItems.map(it => ({
      ...it,
      state: getTrustItemState(it, effectiveRecord),
      approved: isTrustItemApproved(it, effectiveRecord),
    }));
    return {
      workspaceRoot: wsKey,
      mode: effectiveRecord.mode || TRUST_MODE.ASK_CHANGES,
      items,
      updatedAt: effectiveRecord.updatedAt || null,
    };
  }

  setWorkspaceTrustMode(workspaceRoot = process.cwd(), mode = TRUST_MODE.ASK_CHANGES) {
    const wsKey = path.resolve(workspaceRoot);
    const records = this._loadWorkspaceTrustRecords();
    const cur = records[wsKey] || createEmptyTrustRecord();
    records[wsKey] = {
      ...cur,
      mode: Object.values(TRUST_MODE).includes(mode) ? mode : TRUST_MODE.ASK_CHANGES,
      updatedAt: Date.now(),
    };
    this._saveWorkspaceTrustRecords(records);
    return this.getWorkspaceTrustSnapshot(workspaceRoot);
  }

  updateWorkspaceTrustItems(workspaceRoot = process.cwd(), { approveKeys = [], declineKeys = [], forgetKeys = [] } = {}) {
    const wsKey = path.resolve(workspaceRoot);
    const records = this._loadWorkspaceTrustRecords();
    let rec = records[wsKey] || createEmptyTrustRecord();
    const allItems = collectTrustItems({ servers: this.workspaceConfigs(workspaceRoot) });
    const byKey = new Map(allItems.map(i => [i.key, i]));

    const toApprove = approveKeys.map(k => byKey.get(k)).filter(Boolean);
    const toDecline = declineKeys.map(k => byKey.get(k)).filter(Boolean);
    if (toApprove.length) rec = approveTrustItems(rec, toApprove);
    if (toDecline.length) rec = declineTrustItems(rec, toDecline);
    if (Array.isArray(forgetKeys) && forgetKeys.length) rec = forgetTrustItems(rec, forgetKeys);

    records[wsKey] = rec;
    this._saveWorkspaceTrustRecords(records);
    return this.getWorkspaceTrustSnapshot(workspaceRoot);
  }

  /** Workspace servers that would run but have not been approved yet. */
  unapprovedWorkspaceServers(workspaceRoot = process.cwd()) {
    const snap = this.getWorkspaceTrustSnapshot(workspaceRoot);
    const approvedNames = new Set(snap.items.filter(i => i.approved).map(i => i.name.toLowerCase()));
    return this.workspaceConfigs(workspaceRoot).filter(s => s.enabled && !approvedNames.has(String(s.name).toLowerCase()));
  }

  /**
   * Full merged server list (global + approved workspace). Workspace servers
   * are gated per item (#136): unapproved ones are reported but never offered for connect.
   */
  mergedServers(workspaceRoot = process.cwd()) {
    const globals = this.getServers().filter(s => s.type !== 'builtin');
    const snap = this.getWorkspaceTrustSnapshot(workspaceRoot);
    const stateByName = new Map(snap.items.map(i => [i.name.toLowerCase(), i]));
    const ws = this.workspaceConfigs(workspaceRoot);
    const out = [...globals];
    for (const w of ws) {
      const trust = stateByName.get(String(w.name).toLowerCase());
      const itemApproved = trust ? trust.approved : this.isWorkspaceApproved(workspaceRoot);
      out.push({
        ...w,
        id: w.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        source: 'workspace',
        trustState: trust?.state || (itemApproved ? 'approved' : 'new'),
        status: itemApproved ? (w.enabled ? 'idle' : 'disabled') : 'blocked',
        blockedReason: itemApproved
          ? undefined
          : 'Project tools need per-item approval in chat or MCP settings before they can run.',
        needsApproval: !itemApproved,
      });
    }
    return out;
  }

  // ------------------------------------------------------------------
  // OAuth
  // ------------------------------------------------------------------

  async startAuthentication(name) {
    const servers = this.getServers();
    const cfg = servers.find(s => s.id === name);
    if (!cfg) throw new Error(`Unknown MCP server '${name}'`);
    const isRemote = cfg.type === 'url' || cfg.type === 'http' || cfg.type === 'sse';
    if (!isRemote || !cfg.url) {
      throw new Error(
        'Only remote (http/sse/url) MCP servers can be authenticated; stdio servers get credentials from their env config.',
      );
    }
    const challenge = this.authChallenges.get(name);
    const ctx = await oauth.discover({
      fetchFn: fetch,
      challengeMetadataUrl: challenge,
      serverUrl: cfg.url,
    });
    if (!ctx) {
      throw new oauth.McpOAuthException(
        'The server did not advertise an OAuth provider. If it uses a static token instead, add it as a header (e.g. "Authorization: Bearer …") in the server\'s edit dialog.',
      );
    }
    const receiver = await oauth.startLoopbackReceiver();
    const registered = await oauth.registerClient({ fetchFn: fetch, ctx, redirectUri: receiver.redirectUri });
    const state = oauth.createState();
    const verifier = oauth.createVerifier();
    this.pendingAuth = { serverName: name, state, verifier, context: registered, receiver };
    receiver.onCallback(({ code, state: cbState, error }) => {
      if (cbState !== state) return;
      this.completeAuthentication(state, error ? null : code).catch(() => {});
    });
    return oauth.authorizationUrl(registered, state, oauth.codeChallenge(verifier), receiver.redirectUri);
  }

  async completeAuthentication(stateParam, code) {
    const pending = this.pendingAuth;
    if (!pending) {
      throw new Error('No MCP authentication is in progress.');
    }
    if (stateParam !== pending.state) {
      throw new Error(
        'The authentication response did not match this app (state mismatch). Start over with Authenticate.',
      );
    }
    if (!code) {
      throw new Error('The provider returned no authorization code (access was likely denied).');
    }
    try {
      const tokens = await oauth.exchangeCode({
        fetchFn: fetch,
        ctx: pending.context,
        code,
        verifier: pending.verifier,
      });
      this._saveOAuthState(pending.serverName, { context: pending.context, ...tokens });
      this.pendingAuth = null;
      pending.receiver?.close();
      // Reconnect eagerly so the status reflects success.
      await this.disconnectServer(pending.serverName);
      await this.connectServer(pending.serverName).catch(() => {});
      return pending.serverName;
    } catch (err) {
      this.pendingAuth = null;
      pending.receiver?.close();
      throw err;
    }
  }

  async _tryRefreshOAuth(id, state) {
    try {
      const tokens = await oauth.refreshTokens({
        fetchFn: fetch,
        ctx: state.context,
        refreshToken: state.refreshToken,
      });
      this._saveOAuthState(id, { context: state.context, ...tokens });
      return tokens.accessToken;
    } catch {
      return null;
    }
  }

  _loadOAuthState(id) {
    try {
      if (!fs.existsSync(OAUTH_FILE)) return null;
      const parsed = JSON.parse(fs.readFileSync(OAUTH_FILE, 'utf-8'));
      const state = parsed[id] || null;
      if (state) {
        if (typeof state.accessToken === 'string') state.accessToken = secureLoad(state.accessToken);
        if (typeof state.refreshToken === 'string') state.refreshToken = secureLoad(state.refreshToken);
      }
      return state;
    } catch {
      return null;
    }
  }

  _saveOAuthState(id, state) {
    try {
      let all = {};
      if (fs.existsSync(OAUTH_FILE)) {
        try {
          all = JSON.parse(fs.readFileSync(OAUTH_FILE, 'utf-8'));
        } catch {}
      }
      // Encrypt bearer tokens at rest with DPAPI (CurrentUser scope).
      const toSave = { ...state };
      if (typeof toSave.accessToken === 'string' && toSave.accessToken) {
        toSave.accessToken = secureStore(toSave.accessToken);
      }
      if (typeof toSave.refreshToken === 'string' && toSave.refreshToken) {
        toSave.refreshToken = secureStore(toSave.refreshToken);
      }
      all[id] = toSave;
      fs.writeFileSync(OAUTH_FILE, JSON.stringify(all, null, 2), 'utf-8');
    } catch {}
  }

  _removeOAuthState(id) {
    try {
      if (!fs.existsSync(OAUTH_FILE)) return;
      const all = JSON.parse(fs.readFileSync(OAUTH_FILE, 'utf-8'));
      delete all[id];
      fs.writeFileSync(OAUTH_FILE, JSON.stringify(all, null, 2), 'utf-8');
    } catch {}
  }

  async closeAll() {
    const ids = Array.from(this.liveClients.keys());
    for (const id of ids) {
      await this.disconnectServer(id);
    }
  }
}

export const mcpManager = new McpManager();
