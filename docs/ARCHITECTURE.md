# Windows Harness — Architecture Overview

This document describes how the Windows Harness workspace is structured. It is a
companion to `docs/CAPABILITY_REVIEW.md` (self-assessment & roadmap).

## Runtime layout

```
public/      Browser UI (vanilla JS, no build step)
  index.html  Static markup: panels, modals, composer, sidebar
  app.js      Frontend logic (~270KB, single file)
  style.css   All styling (~98KB)
server/      Node.js backend (Express + WebSocket)
  index.js       HTTP server, REST API, WebSocket gateway, static hosting
  agentEngine.js Agent loop: streaming, tool orchestration, thinking, approvals
  terminal.js    PowerShell terminal session helper
  memory.js      Persistent agent memory store
  repomap.js     Workspace symbol/repo map generator
  config.js      Settings, provider config, DPAPI-backed secrets
  updater.js     Upstream (AndroidHarness) repo sync
  checkpoint.js  Turn-level rollback/undo
  mcpManager.js  Model Context Protocol server management
  tools/index.js ToolRegistry: all native agent tools + execution switch
  lib/          helpers (context budget, cost ledger, security, dpapi, mcp client, activity)
  skills/       Skills manager (discovery, import, execution)
  browser/      Puppeteer/Edge automation controller
scripts/        Dev/ops scripts (updates, self-assessment, secret entry)
tests/          Node test-runner test suite
src-launcher/  .NET launcher that starts the Node server
.github/        CI workflow (lint, format, tests, coverage, audit, secret scan)
```

## Data flow

1. Browser opens `http://127.0.0.1:38888` (port from `PORT` env, default 38888).
2. The UI talks to the backend over:
   - **REST** for one-shot actions (files, git, settings, sessions, diagnostics, browser).
   - **WebSocket** for agent runs (`start_run`), streaming text/thinking/tool events,
     and approvals.
3. The agent loop (`agentEngine.run`) calls `ToolRegistry.executeTool(...)` for each
   native tool. Tools are declared as JSON schemas in `getToolSchemas()` and
   implemented in a big switch in `executeTool`.
4. Web tools (`web_search`, `fetch_web_page`, `http_request`) and browser tools are
   implemented by the backend and proxied to the agent as needed.
5. External tool servers are integrated via **MCP** (`mcpManager`).

## Key conventions

- ESM modules everywhere (`"type": "module"`).
- Tools: add a schema entry in `getToolSchemas()` **and** a `case` in `executeTool`.
- Server default port `38888` (`process.env.PORT` override).
- Workspace root is `toolRegistry.workspaceRoot`; file tools enforce workspace bounds
  unless Full Access is enabled.
- Observability: `server/lib/activity.js` records tool executions; the cost ledger in
  `server/lib/costLedger.js` tracks spend. Both feed `/api/diagnostics/*`.

## Tools / endpoints

See `/api/diagnostics/overview` for a live inventory of tools, skills, system info,
git state, activity stats, and cost. Run `npm run assess` to regenerate
`docs/CAPABILITY_REPORT.md` from the CLI.
