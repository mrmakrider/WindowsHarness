# Windows Harness — Agent Guide

Windows Harness is a native Windows application that runs an autonomous AI coding agent
(ported from Sanuu7/AndroidHarness). It reads/edits files, runs PowerShell, manages git,
tests, and streams the process into a desktop UI.

## Layout

- `server/` — Node.js/Express + WebSocket backend (ESM, `"type": "module"`).
  - `server/index.js` — HTTP server, REST API, WebSocket gateway, static hosting.
  - `server/agentEngine.js` — autonomous agent loop, tool orchestration, permissions.
  - `server/tools/index.js` — ToolRegistry: native Windows tools (PowerShell, files, git, web).
  - `server/lib/` — helpers (context budget, security, dpapi, mcp client, activity).
- `public/` — browser UI (vanilla JS, no build step).
- `chatbridge/` — standalone continuity layer for multi-account LLM chat (separate npm pkg).
- `tests/` — Node test-runner tests (`node --test`).
- `docs/` — architecture, capability review/report, handoff.
- `MakProject/` — nested demo subproject.

## Commands

- `npm start` / `npm run app` — launch the harness server (default port 38888).
- `npm test` — run test suite. `npm run verify` — lint + test.
- `npm run lint` / `npm run format` — ESLint / Prettier.
- `npm run assess` — regenerate `docs/CAPABILITY_REPORT.md`.

## Conventions

- ESM everywhere. Use relative imports.
- New tool: add schema in `server/tools/index.js` (getToolSchemas) **and** a `case`
  in `executeTool`.
- Workspace root = `toolRegistry.workspaceRoot`; file tools enforce workspace bounds unless
  "Full Access" is enabled.
- Server default port `38888` (`process.env.PORT` override).
- Do not commit real secrets; provider keys are encrypted with DPAPI at runtime.
