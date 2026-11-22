#!/usr/bin/env node
/**
 * bootstrap-mcp.mjs — provision the MCP setup from committed sources.
 *
 * Reads the two source-of-truth files and reproduces the runtime state in
 * `.harness-data/` (which is gitignored and machine-specific):
 *
 *   1. config/mcp/servers.json  -> global MCP server registry
 *      (mcp_servers.json) via McpManager, keeping the HMAC sidecar valid.
 *   2. memory/knowledge-base.json -> seeds the memory MCP server's
 *      knowledge graph (entities, observations, relations).
 *
 * Idempotent: safe to run any number of times. Existing servers/entities are
 * updated rather than duplicated.
 *
 * Usage: npm run mcp:bootstrap   (or: node scripts/bootstrap-mcp.mjs)
 */
import fs from 'fs';
import path from 'path';
import process from 'process';
import { mcpManager } from '../server/mcpManager.js';
import { McpClient, StdioMcpTransport } from '../server/lib/mcpClient.js';

const root = process.cwd();
const serversSrc = JSON.parse(fs.readFileSync(path.join(root, 'config', 'mcp', 'servers.json'), 'utf-8'));
const kb = JSON.parse(fs.readFileSync(path.join(root, 'memory', 'knowledge-base.json'), 'utf-8'));

const MEM_ID = 'memory';

function expand(value) {
  if (typeof value !== 'string') return value;
  return path.normalize(value.replaceAll('{{WORKSPACE}}', root));
}

// ---------------------------------------------------------------------------
// 1) Provision global MCP servers
// ---------------------------------------------------------------------------
console.log('== Provisioning global MCP servers ==');
const existing = mcpManager.getServers();

for (const def of serversSrc.servers ?? []) {
  const id = def.id || def.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const isRemote = def.type === 'http' || def.type === 'sse' || def.type === 'url';
  const payload = {
    name: def.name,
    type: isRemote ? (def.type === 'sse' ? 'sse' : 'http') : 'stdio',
    url: isRemote ? def.url : '',
    headers: def.headers || {},
    auth: def.auth || {},
    command: isRemote ? '' : def.command,
    args: isRemote ? [] : (def.args || []).map(expand),
    env: Object.fromEntries(Object.entries(def.env || {}).map(([k, v]) => [k, expand(v)])),
    description: def.description || 'Custom MCP server configuration.',
    enabled: def.enabled !== false,
  };

  if (existing.some((s) => s.id === id)) {
    mcpManager.updateServer(id, payload);
    console.log(`  [updated] ${id}`);
  } else {
    mcpManager.addServer({ ...payload, id });
    console.log(`  [added]   ${id}`);
  }
}

// ---------------------------------------------------------------------------
// 2) Seed memory knowledge graph
// ---------------------------------------------------------------------------
console.log('\n== Seeding memory knowledge graph ==');

const cfg = mcpManager.getServers().find((s) => s.id === MEM_ID);
if (!cfg) throw new Error(`Memory MCP server '${MEM_ID}' not found after provisioning.`);

// Use a dedicated client with a generous handshake timeout.
//
// The canonical config uses `node <local dist/index.js>` (the packages are
// vendored as dependencies), so the child is a real executable and spawns
// directly. We only route through `cmd.exe /c` for `.cmd`/`.bat` shims
// (e.g. if a config still uses `npx`), since child_process.spawn cannot exec
// those without a shell on Windows.
const isShim = process.platform === 'win32' && /\.(cmd|bat)$/i.test(cfg.command);
const transport = new StdioMcpTransport({
  command: isShim ? 'cmd.exe' : cfg.command,
  args: isShim ? ['/d', '/s', '/c', cfg.command, ...cfg.args] : cfg.args,
  env: cfg.env || {},
  cwd: root,
});

const client = new McpClient({
  id: cfg.id,
  name: cfg.name,
  transport,
  protocolVersion: '2024-11-05',
  handshakeTimeoutMs: 90000,
});

await client.connect();

async function call(tool, args) {
  const r = await client.callTool(tool, args);
  return r;
}

const graphRaw = await call('read_graph', {});
let graph = {};
try {
  graph = JSON.parse((graphRaw.content || []).map((c) => (c && c.text) || '').join(''));
} catch {
  graph = {};
}

const entNames = new Set((graph.entities || []).map((e) => e.name));
const relKeys = new Set((graph.relations || []).map((r) => `${r.from}|${r.to}|${r.relationType}`));

for (const e of kb.entities ?? []) {
  if (!entNames.has(e.name)) {
    await call('create_entities', {
      entities: [{ name: e.name, entityType: e.entityType, observations: e.observations || [] }],
    });
    console.log(`  [entity] created ${e.name}`);
    entNames.add(e.name);
  } else {
    const existingObs = (graph.entities || []).find((x) => x.name === e.name)?.observations || [];
    const newObs = (e.observations || []).filter((o) => !existingObs.includes(o));
    if (newObs.length) {
      await call('add_observations', {
        observations: [{ entityName: e.name, contents: newObs }],
      });
      console.log(`  [entity] added ${newObs.length} observation(s) to ${e.name}`);
    } else {
      console.log(`  [entity] ${e.name} already current`);
    }
  }
}

for (const r of kb.relations ?? []) {
  const key = `${r.from}|${r.to}|${r.relationType}`;
  if (!relKeys.has(key)) {
    await call('create_relations', { relations: [r] });
    console.log(`  [relation] created ${key}`);
    relKeys.add(key);
  }
}

await client.close();
console.log('\nBootstrap complete. Global servers + memory seeded from committed sources.');
