/**
 * routes/mcp.routes.js
 *
 * MCP (Model Context Protocol) Server Hub endpoints, extracted from server/index.js.
 * All dependencies are module-level singletons (mcpManager, parsePaste), so no
 * injection is required. Mounted at /api/mcp.
 */
import { Router } from 'express';
import { mcpManager } from '../mcpManager.js';
import { parsePaste } from '../lib/mcpConfigParser.js';

const router = Router();

router.get('/servers', (req, res) => {
  try {
    const servers = mcpManager.getServers();
    res.json(servers);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/presets', (req, res) => {
  res.json([
    {
      id: 'browser-use-mcp',
      name: 'Browser Use (MCP)',
      type: 'stdio',
      command: 'uvx',
      args: ['browser-use', '--cli-mcp'],
      env: {},
      enabled: false,
      description:
        'Browser Use CLI 3.0 MCP server (the browser automation layer OpenManus/Manus rely on). Gives canonical browser_exec / browser_screenshot tools and auto-attaches to local Chrome/Chromium. Requires uv (https://astral.sh/uv).',
    },
    {
      id: 'openmanus-mcp',
      name: 'OpenManus (MCP server mode)',
      type: 'stdio',
      command: 'python',
      args: ['run_mcp_server.py'],
      env: {},
      enabled: false,
      description:
        'Expose an OpenManus checkout (github.com/FoundationAgents/OpenManus) as an MCP server. Requires Python 3.12 + uv, a config/config.toml with LLM keys, and running from the repo root.',
    },
  ]);
});

router.post('/servers', (req, res) => {
  try {
    const created = mcpManager.addServer(req.body);
    res.json(created);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put('/servers/:id', (req, res) => {
  try {
    const updated = mcpManager.updateServer(req.params.id, req.body);
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/servers/:id/toggle', (req, res) => {
  try {
    const updated = mcpManager.toggleServer(req.params.id, req.body.enabled);
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/servers/:id', (req, res) => {
  try {
    const result = mcpManager.deleteServer(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/connect/:id', async (req, res) => {
  try {
    const result = await mcpManager.connectServer(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/disconnect/:id', async (req, res) => {
  try {
    const result = await mcpManager.disconnectServer(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/connect-all', async (req, res) => {
  try {
    const results = await mcpManager.connectEnabled();
    res.json({ results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/tools', async (req, res) => {
  try {
    const tools = await mcpManager.listAvailableTools();
    res.json({ tools });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/call', async (req, res) => {
  try {
    const { serverId, tool, args } = req.body || {};
    if (!serverId || !tool) {
      return res.status(400).json({ error: 'serverId and tool are required' });
    }
    const result = await mcpManager.callServerTool(serverId, tool, args || {});
    const content = result && result.content !== undefined ? result.content : result;
    res.json({ success: true, content });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/auth/start', async (req, res) => {
  try {
    const { id } = req.body || {};
    if (!id) return res.status(400).json({ error: 'id is required' });
    const url = await mcpManager.startAuthentication(id);
    res.json({ success: true, url });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/auth/complete', async (req, res) => {
  try {
    const { state, code } = req.body || {};
    if (!state || !code) return res.status(400).json({ error: 'state and code are required' });
    const serverName = await mcpManager.completeAuthentication(state, code);
    res.json({ success: true, serverName });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/workspace', (req, res) => {
  try {
    const workspaceRoot = req.query.path || process.cwd();
    const approved = mcpManager.isWorkspaceApproved(workspaceRoot);
    const trust = mcpManager.getWorkspaceTrustSnapshot(workspaceRoot);
    const trustByName = new Map(trust.items.map(it => [it.name.toLowerCase(), it]));
    const workspaceServers = mcpManager.workspaceConfigs(workspaceRoot).map(s => {
      const itemTrust = trustByName.get(String(s.name).toLowerCase());
      const isOk = itemTrust ? itemTrust.approved : approved;
      return {
        name: s.name,
        type: s.type,
        url: s.url || '',
        command: s.command || '',
        enabled: s.enabled,
        trustKey: itemTrust?.key || `server:${s.name}`,
        trustState: itemTrust?.state || (isOk ? 'approved' : 'new'),
        status: isOk ? (s.enabled ? 'idle' : 'disabled') : 'blocked',
      };
    });
    res.json({
      approved,
      mode: trust.mode,
      trustItems: trust.items,
      fingerprint: mcpManager.approvalFingerprint(workspaceRoot),
      hasConfig: workspaceServers.length > 0,
      servers: workspaceServers,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/workspace/trust-mode', (req, res) => {
  try {
    const workspaceRoot = (req.body && req.body.path) || process.cwd();
    const mode = req.body?.mode || 'ask_changes';
    res.json({ success: true, ...mcpManager.setWorkspaceTrustMode(workspaceRoot, mode) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/workspace/trust-items', (req, res) => {
  try {
    const workspaceRoot = (req.body && req.body.path) || process.cwd();
    const snap = mcpManager.updateWorkspaceTrustItems(workspaceRoot, {
      approveKeys: req.body?.approveKeys || [],
      declineKeys: req.body?.declineKeys || [],
      forgetKeys: req.body?.forgetKeys || [],
    });
    res.json({ success: true, ...snap });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/workspace/approve', (req, res) => {
  try {
    const workspaceRoot = (req.body && req.body.path) || process.cwd();
    mcpManager.approveWorkspace(workspaceRoot);
    res.json({ success: true, approved: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/workspace/revoke', (req, res) => {
  try {
    const workspaceRoot = (req.body && req.body.path) || process.cwd();
    mcpManager.revokeWorkspaceApproval(workspaceRoot);
    res.json({ success: true, approved: false });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/parse-paste', (req, res) => {
  try {
    const text = (req.body && req.body.paste) || '';
    const servers = parsePaste(text);
    if (!servers.length) {
      return res
        .status(400)
        .json({ error: 'Nothing parseable found. Paste JSON ({"mcpServers":{…}}) or a `claude mcp add …` command.' });
    }
    res.json({ success: true, servers });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

export default router;
