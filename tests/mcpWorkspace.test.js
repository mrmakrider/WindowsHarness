import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'os';
import path from 'path';
import fs from 'fs';
import { parse, parsePaste, parseClaudeCommand, tokenizeCli } from '../server/lib/mcpConfigParser.js';

// Import McpManager lazily with auto-reconnect disabled so the singleton
// (and any test instances) never hit the network at construction time.
let _McpManager = null;
async function getMcpManager() {
  if (!_McpManager) {
    process.env.MCP_DISABLE_AUTORECONNECT = '1';
    const mod = await import('../server/mcpManager.js');
    _McpManager = mod.McpManager;
  }
  return _McpManager;
}

// ---------------------------------------------------------------------------
// McpConfigParser
// ---------------------------------------------------------------------------

test('parse: wrapper mcpServers shape (Claude Desktop/Code format)', () => {
  const out = parse(
    JSON.stringify({
      mcpServers: {
        github: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'], env: { GITHUB_TOKEN: 'x' } },
        db: { command: 'uvx', args: ['mcp-server-sqlite'] },
      },
    }),
  );
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], {
    name: 'github',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-github'],
    env: { GITHUB_TOKEN: 'x' },
    enabled: true,
    type: 'stdio',
    headers: {},
    url: '',
  });
  assert.equal(out[1].name, 'db');
  assert.equal(out[1].type, 'stdio');
});

test('parse: remote server carries type + headers', () => {
  const out = parse(
    JSON.stringify({
      mcpServers: {
        remote: { type: 'http', url: 'https://example.com/mcp', headers: { 'X-API-Key': 'abc' } },
      },
    }),
  );
  assert.equal(out.length, 1);
  assert.equal(out[0].type, 'http');
  assert.equal(out[0].url, 'https://example.com/mcp');
  assert.deepEqual(out[0].headers, { 'X-API-Key': 'abc' });
});

test('parse: legacy sse type is preserved', () => {
  const out = parse(JSON.stringify({ mcpServers: { old: { type: 'sse', url: 'https://e/sse' } } }));
  assert.equal(out[0].type, 'sse');
});

test('parse: disabled flag maps to enabled:false', () => {
  const out = parse(JSON.stringify({ mcpServers: { foo: { command: 'x', disabled: true } } }));
  assert.equal(out[0].enabled, false);
});

test('parse: single-server object and array shapes', () => {
  const single = parse(JSON.stringify({ name: 'db', command: 'sqlite3' }));
  assert.equal(single.length, 1);
  assert.equal(single[0].name, 'db');

  const arr = parse(
    JSON.stringify([
      { name: 'a', command: 'x' },
      { name: 'b', command: 'y' },
    ]),
  );
  assert.equal(arr.length, 2);
  assert.deepEqual(
    arr.map(s => s.name),
    ['a', 'b'],
  );
});

test('tokenizeCli: honors quoting and backslash escapes', () => {
  assert.deepEqual(tokenizeCli('a b c'), ['a', 'b', 'c']);
  assert.deepEqual(tokenizeCli('--header "X-Key: a b" --env K=V'), ['--header', 'X-Key: a b', '--env', 'K=V']);
  assert.deepEqual(tokenizeCli("say 'it\\'s'"), ['say', "it's"]);
});

test('parseClaudeCommand: stdio with flags and args', () => {
  const out = parseClaudeCommand(
    'claude mcp add --scope project --transport stdio --env GITHUB_TOKEN=abc github npx -y @modelcontextprotocol/server-github',
  );
  assert.equal(out.length, 1);
  assert.equal(out[0].name, 'github');
  assert.equal(out[0].type, 'stdio');
  assert.equal(out[0].command, 'npx');
  assert.deepEqual(out[0].args, ['-y', '@modelcontextprotocol/server-github']);
  assert.deepEqual(out[0].env, { GITHUB_TOKEN: 'abc' });
});

test('parseClaudeCommand: remote http with header', () => {
  const out = parseClaudeCommand('claude mcp add --transport http --header "X-Key: v" remote https://example.com/mcp');
  assert.equal(out[0].type, 'http');
  assert.equal(out[0].url, 'https://example.com/mcp');
  assert.deepEqual(out[0].headers, { 'X-Key': 'v' });
});

test('parsePaste: JSON first, then claude command', () => {
  const fromJson = parsePaste('{"mcpServers":{"a":{"command":"x"}}}');
  assert.equal(fromJson.length, 1);
  const fromCli = parsePaste('claude mcp add b npx -y pkg');
  assert.equal(fromCli.length, 1);
  assert.equal(fromCli[0].name, 'b');
  assert.equal(parsePaste('').length, 0);
  assert.equal(parsePaste('not a config').length, 0);
});

// ---------------------------------------------------------------------------
// Workspace approval gate (D1)
// ---------------------------------------------------------------------------

function makeTempWorkspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-mcp-ws-'));
  fs.mkdirSync(path.join(dir, '.harness'), { recursive: true });
  return dir;
}

function writeWorkspaceConfig(dir, text) {
  fs.writeFileSync(path.join(dir, '.harness', 'mcp.json'), text, 'utf-8');
}

test('isWorkspaceApproved returns true when no workspace config exists', async () => {
  const dir = makeTempWorkspace();
  const McpManager = await getMcpManager();
  const mcp = new McpManager({ autoReconnect: false });
  assert.equal(mcp.isWorkspaceApproved(dir), true);
});

test('workspace config is blocked until approved; approve then works', async () => {
  const dir = makeTempWorkspace();
  writeWorkspaceConfig(
    dir,
    JSON.stringify({
      mcpServers: { wsdb: { command: 'uvx', args: ['mcp-server-sqlite'] } },
    }),
  );
  const McpManager = await getMcpManager();
  const mcp = new McpManager({ autoReconnect: false });

  const unapproved = mcp.unapprovedWorkspaceServers(dir);
  assert.equal(unapproved.length, 1);
  assert.equal(unapproved[0].name, 'wsdb');
  assert.equal(mcp.isWorkspaceApproved(dir), false);

  const before = mcp.mergedServers(dir).find(s => s.source === 'workspace');
  assert.equal(before.status, 'blocked');
  assert.equal(before.needsApproval, true);

  mcp.approveWorkspace(dir);
  assert.equal(mcp.isWorkspaceApproved(dir), true);
  assert.equal(mcp.unapprovedWorkspaceServers(dir).length, 0);

  const after = mcp.mergedServers(dir).find(s => s.source === 'workspace');
  assert.equal(after.status, 'idle');
  assert.equal(after.needsApproval, false);
});

test('approval is invalidated when workspace config content changes', async () => {
  const dir = makeTempWorkspace();
  const McpManager = await getMcpManager();
  const mcp = new McpManager({ autoReconnect: false });
  writeWorkspaceConfig(dir, JSON.stringify({ mcpServers: { a: { command: 'x' } } }));
  mcp.approveWorkspace(dir);
  assert.equal(mcp.isWorkspaceApproved(dir), true);

  // Change content -> fingerprint changes -> approval invalidated.
  writeWorkspaceConfig(dir, JSON.stringify({ mcpServers: { a: { command: 'x' }, b: { command: 'y' } } }));
  assert.equal(mcp.isWorkspaceApproved(dir), false);
});

test('workspace servers are filtered out when they collide with a global name', async () => {
  const dir = makeTempWorkspace();
  // Global defaults include a server literally named "GitHub Server"; the same
  // name in a workspace config must be filtered out (workspace loses to global).
  writeWorkspaceConfig(dir, JSON.stringify({ mcpServers: { 'GitHub Server': { command: 'local-bin' } } }));
  const McpManager = await getMcpManager();
  const mcp = new McpManager({ autoReconnect: false });
  const ws = mcp.workspaceConfigs(dir);
  assert.equal(ws.length, 0);
});

test('revokeWorkspaceApproval clears the approval', async () => {
  const dir = makeTempWorkspace();
  writeWorkspaceConfig(dir, JSON.stringify({ mcpServers: { a: { command: 'x' } } }));
  const McpManager = await getMcpManager();
  const mcp = new McpManager({ autoReconnect: false });
  mcp.approveWorkspace(dir);
  assert.equal(mcp.isWorkspaceApproved(dir), true);
  mcp.revokeWorkspaceApproval(dir);
  assert.equal(mcp.isWorkspaceApproved(dir), false);
});
