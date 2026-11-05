# Windows Harness — Capability Review & Roadmap

This living document captures a comprehensive self-assessment of the workspace: what
exists, what is missing, what is planned, and how to keep improving. Treat the browser
UI and `/api/diagnostics/overview` as the source of truth for "what is currently
available"; never assume a feature works just because it is listed here.

## 1. Current capabilities (verified)

| Area | What exists | Verified status |
| --- | --- | --- |
| Agent tools | 64 registered tools: file ops, shell (+background), git (status/diff/commit/log/pull/push/clone/branch/checkout/reset/stash), web (search/fetch/http), quality (tests/lint/symbols/secret scan/system info/dependency audit/doctor), collaboration (ask_user/todo), memory (store/recall/list/forget/stats), special (create_artifact/skill_execute/repomap) | ✅ `getToolSchemas()` enumerates 64 |
| Browser automation | Navigate, click (selector/coords), type, keys, scroll, select, DOM/text extraction, screenshot, eval, logs, wait-for, viewport, screencast | ✅ exposed via `/api/browser/*` and WS |
| Skills | `SkillsManager` with discovery, import, create, execution (180 skill manifests discovered in workspace scan) | ✅ `/api/skills`, hub UI |
| MCP | Server CRUD, connect/disconnect, tool discovery, call | ✅ `/api/mcp/*` |
| Memory | Persistent memory store with importance/tags (src: `server/memory.js`) | ✅ tools wired |
| Sessions/History | Save, resume, search, export, clear; cost ledger | ✅ `/api/sessions`, `/api/history`, `/api/cost` |
| Self-assessment | `/api/diagnostics/overview` + `/api/diagnostics/activity`; CLI `npm run assess` | ✅ newly added (verified live) |
| CI | GitHub Actions: lint, format check, tests, coverage, npm audit, .NET launcher build, secret scan | ✅ `.github/workflows/ci.yml` |

## 2. Gap analysis / opportunities

**High priority (recommended next):**
1. **Semantic code search** — Research (incl. Cursor's published findings) shows
   semantic search is one of the largest accuracy levers for agents (+12.5% in their
   eval). Today only regex/grep/symbol search exists. Plan: index functions/classes
   into a local vector store (e.g. SQLite + an embedding model or a lightweight
   local embedding service) and add a `semantic_search` tool.
2. **LLM tracing / observability** — Industry standard is OpenTelemetry GenAI conventions
   + tools like LangFuse/AgentOps. We added a lightweight activity tracker, but not
   full per-turn traces with token counts, latencies, and call graphs. Plan: emit an
   OTel-compatible trace per run; optionally ship to a self-hosted LangFuse.
3. **Evaluation harness** — No regression/eval suite for agent behavior (only unit tests
   for server helpers). Plan: add a `tests/evals` suite that replays recorded sessions
   and scores tool-call correctness, safety, and output format.
4. **Dependency/security posture** — `npm audit` exists in CI and now as a tool, but the
   sandbox had no network for it. Plan: run audit on a network-enabled CI only and gate
   on high/critical; add `secret_scan` to pre-commit hook.
5. **Frontend architecture** — ✅ **DONE**: `app.js` (8043 lines) was split into 16
   ordered classic `<script>` partials (`public/js/`); `style.css` (3385 lines) into 7
   ordered CSS partials (`public/css/`). Lossless (byte-identical reconstruction verified);
   `index.html` loads partials in original order; browser smoke test passes. A follow-up
   could graduate the partials to native ES modules for explicit import/export wiring.

**Medium priority:**
- Persistent, queryable **tool/activity telemetry** on disk (currently in-memory ring buffer).
- **Keyboard shortcuts / command palette** expansion (exists; widen coverage).
- **Workspace templates / onboarding** and a first-run checklist.
- **Localization / theme** toggles (only dark theme today).
- **Accessibility pass** (focus traps in modals, ARIA on new components).

**Low priority / nice-to-have:**
- Streaming workspace-wide diff preview; hot-reload of server on file change (dev mode);
- in-app PEP/security lint for generated code; usage dashboards.

## 3. External research summary

- **Agent tooling**: Claude Code / Cursor / Codex / Windsurf dominate 2025; differentiation
  is by workflow (terminal-first vs editor-first). Recommendation: keep our terminal-first
  agent model; adopt their "compact context" and checkpoint patterns (already present).
- **MCP**: MCP is now a mature standard with an official registry. Recommendation: add
  registry search/discovery to the Skills/Tools hub and an "install from registry" flow.
- **LLM observability**: LangFuse (self-hostable) and AgentOps are the clear open-source
  picks. Recommendation: emit OTel-compatible spans so any backend can be plugged in.
- **Semantic search**: self-hosted options (semidx, SQLite-vec + local embeddings) are
  viable for a desktop agent.

## 4. Verification log (this session)

- `node --check` passes for `server/index.js`, `server/tools/index.js`, `server/lib/activity.js`, `public/app.js`, `scripts/self-assessment.mjs`.
- `npx eslint` on touched files: 0 errors.
- `npm test`: 54 pass / 0 fail.
- Live `/api/diagnostics/overview`: returned 64 tools, 180 skills, 33 sessions, system info, branch, CPU.
- Live activity recording verified: an API tool execution produced `TOTAL=1 OK=1 rate=100%`.
- CLI `npm run assess` generates `docs/CAPABILITY_REPORT.md` (64 tools listed).

## 5. Continuous improvement process

1. **Cadence**: run `npm run assess` weekly and before each release; diff `docs/CAPABILITY_REPORT.md` against the previous run.
2. **Review trigger**: revisit this document whenever a new feature/tool is added or when
   `/api/diagnostics/overview` shows a material change (new tools, skills, deps).
3. **Verify, don't assume**: each claimed capability must be exercised (`npm test`,
   `curl` the endpoint, or drive it via the browser) before being marked done.
4. **Security**: run `secret_scan` (tool or CI) on every PR; keep secrets out of the repo.
5. **Track gaps**: issues with `enhancement` label; update section 2 as items ship.

## 6. Upstream (AndroidHarness 3.2) parity — added on `feat/upstream-integration`

Each landed as its own verified commit (unit tests + lint 0 errors).

| Capability | Tool(s) | Tests |
| --- | --- | --- |
| GitHub pull requests | `create_pull_request` | `tests/github.test.js` |
| Live context pill | composer UI (`#contextLivePill`) | — |
| Memory sections / configurable limit / consolidation | `memory_consolidate` | `tests/memory-upgrade.test.js` |
| Saved answers (bookmarks) | `bookmark_save` / `bookmark_list` / `bookmark_remove` | `tests/bookmarks.test.js` |
| Verification cards | `verify_change` | `tests/verify.test.js` |
| Workspace harness config (read-only, secret-redacted) | `harness_config` | `tests/harnessConfig.test.js` |
| Structural code graph (CodeGraph) | `code_graph` | `tests/codegraph.test.js` |
| Subagents (bounded) | `subagent_run` | — |

Tool count: 64 → 84. See commit history details branch for details.
