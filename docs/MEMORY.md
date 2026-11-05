# Memory & MCP Bootstrap

This repo is the **source of truth** for the harness's MCP servers and the agent's
long-lived knowledge graph. The runtime copies live in `.harness-data/` (gitignored,
machine-specific) and are **regenerated from the committed sources below**.

## Committed sources

| File | Purpose |
|---|---|
| `config/mcp/servers.json` | Canonical definitions of the free MCP servers (`filesystem`, `memory`). The `{{WORKSPACE}}` placeholder is resolved to the repo root at bootstrap time, so no absolute path is committed. |
| `memory/knowledge-base.json` | Seed knowledge graph: entities, observations, and relations. This is the durable "immune system" memory. |
| `scripts/bootstrap-mcp.mjs` | Idempotent provisioner: registers the global MCP servers (keeping the HMAC sidecar valid) and seeds the memory graph. Safe to run repeatedly. |

## How to provision

```powershell
npm run mcp:bootstrap
```

This will:
1. Add/update the `filesystem` and `memory` servers in the **global** MCP registry
   (`.harness-data/mcp_servers.json`), so they show in the MCP panel and auto-start on boot.
2. Seed the memory knowledge graph (entities/observations/relations) via the `memory`
   MCP server, persisted to `.harness-data/memory-mcp.json`.

## The immune-system convention

> Whenever the agent solves a problem or finds something new/useful, it records the
> lesson (problem → root cause → fix) into memory, so the same issue is never
> encountered twice.

Two stores are used:
- **MCP memory server** (`mcp__memory__...`) — queryable knowledge graph, cross-session.
- **Agent memory** (`memory_store` / `memory_recall`) — agent-level recall.

To add durable knowledge, extend `memory/knowledge-base.json` and re-run the bootstrap,
or use the memory MCP server directly while it is connected.

## GitHub MCP token

The GitHub MCP server (`github-mcp`) needs a Personal Access Token. Enter it
securely (never through chat) via the local Secret Box:

```powershell
node scripts/secret-box-github.mjs    # open http://127.0.0.1:8731
```

It runs a local-only server and writes the token into the GitHub MCP server's
runtime config (`.harness-data/mcp_servers.json`), keeping the HMAC sidecar valid.
The token is never logged, echoed, or sent anywhere else.

## Notes

- `.harness-data/` is intentionally gitignored; the bootstrap regenerates it.
- Because the servers are seeded into the **global** registry as enabled + recorded
  connections, they automatically start each time the harness boots.
