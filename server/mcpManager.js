import fs from 'fs';
import path from 'path';
import { McpClient } from './lib/mcpClient.js';

/**
 * Model Context Protocol (MCP) Server Hub Manager.
 *
 * Extends the config-only hub with a real MCP client: enabled stdio
 * servers can be connected, their tools discovered and called. Inspired
 * by Cline and OpenHands MCP server integration.
 */

const DATA_DIR = path.join(process.cwd(), '.harness-data');
const MCP_FILE = path.join(DATA_DIR, 'mcp_servers.json');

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

export class McpManager {
  constructor() {
    this.ensureDataDir();
    // Live client instances: id -> { client: McpClient, tools: [] }
    this.liveClients = new Map();
  }

  ensureDataDir() {
    if (!fs.existsSync(DATA_DIR)) {
      try {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      } catch (e) {}
    }
    if (!fs.existsSync(MCP_FILE)) {
      try {
        fs.writeFileSync(MCP_FILE, JSON.stringify(DEFAULT_MCP_SERVERS, null, 2), 'utf-8');
      } catch (e) {}
    }
  }

  getServers() {
    this.ensureDataDir();
    try {
      const raw = fs.readFileSync(MCP_FILE, 'utf-8');
      const servers = JSON.parse(raw);
      // Overlay live status for servers that currently have a connection.
      for (const s of servers) {
        const live = this.liveClients.get(s.id);
        if (live && live.connected) {
          s.status = 'connected';
          s.toolsCount = live.tools ? live.tools.length : s.toolsCount;
        } else if (live && live.error) {
          s.status = 'error';
          s.error = live.error;
        } else if (s.enabled && s.type !== 'builtin') {
          s.status = s.status === 'connected' ? 'idle' : s.status;
        }
      }
      return servers;
    } catch (e) {
      return DEFAULT_MCP_SERVERS;
    }
  }

  saveServers(servers) {
    this.ensureDataDir();
    fs.writeFileSync(MCP_FILE, JSON.stringify(servers, null, 2), 'utf-8');
  }

  addServer(serverConfig) {
    const servers = this.getServers();
    const id = serverConfig.id || serverConfig.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    if (servers.find(s => s.id === id)) {
      throw new Error(`An MCP server with ID '${id}' already exists.`);
    }

    const newServer = {
      id,
      name: serverConfig.name || 'Custom MCP Server',
      type: serverConfig.type || 'stdio',
      command: serverConfig.command || '',
      args: Array.isArray(serverConfig.args) ? serverConfig.args : serverConfig.args ? [serverConfig.args] : [],
      env: serverConfig.env || {},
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
    const servers = this.getServers();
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
    }
    return servers[idx];
  }

  deleteServer(id) {
    const servers = this.getServers();
    const server = servers.find(s => s.id === id);
    if (server && server.type === 'builtin') {
      throw new Error(`Built-in MCP server '${id}' cannot be deleted.`);
    }
    this.disconnectServer(id).catch(() => {});
    const filtered = servers.filter(s => s.id !== id);
    this.saveServers(filtered);
    return { success: true, id };
  }

  toggleServer(id, enabled) {
    return this.updateServer(id, { enabled });
  }

  // ----------------------------------------------------------------
  // Live connection management (stdio MCP clients)
  // ----------------------------------------------------------------

  isSecondary(id) {
    const servers = this.getServers();
    const s = servers.find(x => x.id === id);
    return !!s && s.type !== 'builtin';
  }

  async connectServer(id) {
    const servers = this.getServers();
    const cfg = servers.find(s => s.id === id);
    if (!cfg) throw new Error(`MCP server '${id}' not found.`);
    if (cfg.type === 'builtin') {
      throw new Error(`Built-in server '${id}' does not use the MCP stdio transport.`);
    }

    const existing = this.liveClients.get(id);
    if (existing && existing.connected) {
      return { success: true, serverId: id, status: 'connected', toolsCount: existing.tools.length };
    }

    const client = new McpClient({
      id: cfg.id,
      name: cfg.name,
      command: cfg.command,
      args: cfg.args || [],
      env: cfg.env || {},
      cwd: process.cwd(),
    });

    try {
      await client.connect();
      const tools = await client.listTools();
      this.liveClients.set(id, { client, connected: true, tools, error: null });
      return { success: true, serverId: id, status: 'connected', toolsCount: tools.length, tools };
    } catch (err) {
      this.liveClients.set(id, { client, connected: false, tools: [], error: err.message });
      try {
        await client.close();
      } catch (e) {}
      throw new Error(`Failed to connect MCP server '${id}': ${err.message}`);
    }
  }

  async disconnectServer(id) {
    const live = this.liveClients.get(id);
    if (!live) return { success: true, serverId: id, status: 'idle' };
    try {
      await live.client.close();
    } catch (e) {}
    this.liveClients.delete(id);
    return { success: true, serverId: id, status: 'idle' };
  }

  async listAvailableTools() {
    const out = [];
    for (const [id, live] of this.liveClients.entries()) {
      if (live.connected && Array.isArray(live.tools)) {
        for (const t of live.tools) {
          out.push({ serverId: id, tool: t });
        }
      }
    }
    return out;
  }

  async callServerTool(serverId, toolName, args = {}) {
    const live = this.liveClients.get(serverId);
    if (!live || !live.connected) {
      throw new Error(`MCP server '${serverId}' is not connected. Call connect first.`);
    }
    return live.client.callTool(toolName, args);
  }

  async connectEnabled() {
    const servers = this.getServers();
    const results = [];
    for (const s of servers) {
      if (s.enabled && s.type !== 'builtin') {
        try {
          const r = await this.connectServer(s.id);
          results.push({ serverId: s.id, ok: true, ...r });
        } catch (err) {
          results.push({ serverId: s.id, ok: false, error: err.message });
        }
      }
    }
    return results;
  }

  async closeAll() {
    const ids = Array.from(this.liveClients.keys());
    for (const id of ids) {
      await this.disconnectServer(id);
    }
  }
}

export const mcpManager = new McpManager();
