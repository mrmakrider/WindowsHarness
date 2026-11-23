# Windows Harness — Neon Refactor Engagement Report

**Branch:** `refactor/neon-audit`
**Stack:** Node 24 (ESM), Microsoft Windows / PowerShell, Express, node:sqlite (DatabaseSync, WAL)
**Goal:** Decompose monolithic modules, harden security, and build verifiable, test-backed server architecture — done incrementally, one reviewable commit per step, each gated by tests/lint/boot.

---

## 1. Executive Summary

Delivered as a sequence of small, independently verifiable refactors across the server codebase:

- **Week 2 — AI media + tool routes extracted** out of the monolithic `server/index.js` into a `server/routes/` cluster with shared catalogs relocated to `server/lib/`.
- **Week 3 · P0** — server bootstrap split into `app.js` (Express factory) + `main.js` (entrypoint) + `ws/` gateway; tools registry split into `tools/policy.js` + `tools/executors/`.
- **Week 3 · P1-1** — MCP per-server keyed locks with timeout + safe concurrent `connectEnabled`.
- **Week 3 · P1-2** — `config.js` decomposed into `config/defaults.js` + `config/loader.js` + facade; LLM provider leaf helpers extracted to `llm/catalog.js` + `llm/format.js` (re-exported, API unchanged).
- **Week 3 · P1-3** — new `lib/sqliteStore.js` (SQLite WAL, `node:sqlite`); migrated `costLedger` and `tieredMemory` to it.
- **`agentEngine.js` decomposition** (guided step-by-step) — extracted pure sub-modules: `lib/formatUtils.js`, `agent/slashCommands.js`, `agent/conversation.js`, `agent/toolSchema.js`, `agent/systemPromptBuilder.js`. Core `run()` loop intentionally left monolithic for now (see §6).

**Verification:** every step passed its pre-existing test suites (plus new tests added), stayed lint-clean (no new errors), and the server boots with `/healthz` → HTTP 200. One pre-existing, environment-dependent test (`openrouterGate`) is red independent of any of this work (see §7).

---

## 2. Commit Index (oldest → newest, on `refactor/neon-audit`)

### Week 2 — Route extraction (foundation)
| Commit | Scope |
|---|---|
| `13bc987` | extract `automations` routes → `routes/automations.routes.js` |
| `321d467` | mount existing fs routes, remove broken inline duplicates |
| `1fa7903` | `sessions` + `chat-history` routes → `routes/sessions.routes.js` |
| `783fee3` | `cost` / `skills` / `tools` routes → `routes/tools.routes.js` |
| `3f699d3` | `settings` routes → `routes/settings.routes.js` |
| `fd0ba4b` | MCP hub routes → `routes/mcp.routes.js` |
| `14bb913` | `workspaces` routes → `routes/workspaces.routes.js` |
| `a4ddbdd` | `browser` routes → `routes/browser.routes.js` |
| `f36da2f` | `auth` + upstream routes |
| `4c95038` | file explorer / editor routes → `routes/files.routes.js` |
| `6bdff70` | `agents` + Aider-style git routes → `routes/agents.routes.js` |
| `f95d142` | AI utilities routes → `routes/ai-utils.routes.js` |
| `0626d0e` | relocate shared image-model catalogs → `lib/image-models.js` |
| `f5fac6c` | `img-models` route → `routes/media.routes.js` |
| `081d54b` | `generate-image` route → `routes/media.routes.js` |
| `17c3205` | `generate-video` route → `routes/media.routes.js` |
| `2bbabe6` | video/audio-models endpoints + relocate catalogs |
| `4834fe5` | `generate-audio` + `transcribe-audio` routes (media cluster complete) |
| `2ac3a59` | providers/catalog → `routes/ai-utils.routes.js` (API extraction complete) |

### Week 3 · P0
| Commit | Scope |
|---|---|
| `92a4a1d` | split `server/tools/index.js` → `tools/policy.js` + `tools/executors/*` |
| `ac2c1a8` | split `server/index.js` → `app.js` + `main.js` + `ws/gateway.js` |

### Week 3 · P1
| Commit | Scope |
|---|---|
| `2bef406` | MCP per-server keyed locks + concurrent `connectEnabled` (P1-1) |
| `37080ee` | decompose `config.js` → `config/defaults.js` + `config/loader.js` + facade (P1-2) |
| `5653b15` | SQLite WAL store (P1-3) + migrate `costLedger` |
| `0e6f309` | migrate `tieredMemory` to SQLite (P1-3) |
| `ae939ab` | LLM: extract `llm/catalog.js` + `llm/format.js` from `providers.js` (P1-2) |

### `agentEngine.js` decomposition (guided)
| Commit | Scope |
|---|---|
| `485e534` | extract `lib/formatUtils.js` (`unwrapJsonToText`, `emptyArgumentsHint`, `formatJsonObjectToText`) |
| `d2c3763` | extract `agent/slashCommands.js` (`applySlashCommand`) + `agent/conversation.js` (`steerConversation`) |
| `9cc180b` | extract `agent/toolSchema.js` (`buildToolSchemaMap`) |
| `54d9059` | extract `agent/systemPromptBuilder.js` (`buildSystemPrompt`) |

---

## 3. What changed in detail

### 3.1 Week 2 — Server route extraction
The monolithic `server/index.js` HTTP surface was progressively split into focused routers; shared model catalogs were hoisted into `server/lib/`. Resulting route modules:

- `server/routes/automations.routes.js`
- `server/routes/agents.routes.js`
- `server/routes/ai-utils.routes.js`
- `server/routes/browser.routes.js`
- `server/routes/files.routes.js`
- `server/routes/mcp.routes.js`
- `server/routes/media.routes.js`
- `server/routes/sessions.routes.js`
- `server/routes/settings.routes.js`
- `server/routes/workspaces.routes.js`
- `server/routes/tools.routes.js`
- `server/lib/image-models.js` (shared image-model catalogs)

### 3.2 Week 3 · P0-1 — Server bootstrap split
- `server/index.js` → **`server/app.js`** (Express app factory: middleware, route mounting, error handling) + **`server/main.js`** (process entrypoint: config load, server listen, shutdown hooks).
- **`server/ws/`** cluster extracted: `gateway.js`, `sessionRegistry.js`, `protocol.js` (WebSocket session lifecycle + protocol).

### 3.3 Week 3 · P0-2 — Tools registry split
- **`server/tools/policy.js`** — tool execution policy/guardrails (path & scope checks, e.g. `assertInsideWorkspace`, loopback host checks).
- **`server/tools/executors/`** — per-domain executors (e.g. `cli.tools.js`, `media.tools.js`).
- `server/tools/index.js` becomes a thin aggregator.

### 3.4 Week 3 · P1-1 — MCP concurrency hardening
- New **`server/lib/keyedLock.js`**: keyed async locks with timeout.
- `mcpManager.js` now uses per-server keyed locks; `connectEnabled` toggling is safe under concurrency (verified by `tests/keyedLock.test.js`).

### 3.5 Week 3 · P1-2 — Config + LLM decomposition
- **Config**: `server/config.js` → `server/config/defaults.js` + `server/config/loader.js`; `server/config.js` remains a compatible facade (public API unchanged).
- **LLM**: extracted pure helpers out of `server/llm/providers.js`:
  - `server/llm/catalog.js`: `isImageModel`, `isVideoModel`, `isMediaModel`
  - `server/llm/format.js`: `formatOpenAiMessages`
  - `providers.js` imports + re-exports them → public surface unchanged (verified by `tests/llm-provider-wire.test.js`, `tests/mai-llm-provider.test.js`, `tests/custom-media-llm.test.js`).

### 3.6 Week 3 · P1-3 — SQLite persistence
- New **`server/lib/sqliteStore.js`**: `node:sqlite` `DatabaseSync` store with WAL mode, atomic helpers.
- **`costLedger`** migrated from JSON-file persistence to the SQLite store.
- **`tieredMemory`** migrated to SQLite (cold archive / resident context).
- Verified by `tests/sqliteStore.test.js`, `tests/costLedger.test.js`, `tests/tieredMemory.test.js`.

### 3.7 `agentEngine.js` decomposition (guided seam-by-seam)
`server/agentEngine.js` went from **~1,378 → ~670 lines**. Pure, side-effect-free sub-pieces are extracted and re-exported from `agentEngine.js` (so `import { AgentEngine } from 'server/agentEngine.js'` is untouched); the two interactive gate helpers are stateful and use the frozen `RunContext` with `ctx.emit`:

| Module | Exports | What it encapsulates |
|---|---|---|
| `server/lib/formatUtils.js` | `unwrapJsonToText`, `emptyArgumentsHint`, `formatJsonObjectToText` | JSON→Markdown unwrapping, empty-arguments tool hints |
| `server/agent/slashCommands.js` | `applySlashCommand(prompt)` | `/test /review /plan /doctor /skill /research /image /video /help` rewriting + mode overrides (`REVIEWER`/`ARCHITECT`/`RESEARCHER`) |
| `server/agent/conversation.js` | `steerConversation(type, prompt)` | adaptive image/video/auto media routing (regexes byte-for-byte from original `run()`) |
| `server/agent/toolSchema.js` | `buildToolSchemaMap(tools)` | name → parameters Map for empty-arguments hints |
| `server/agent/systemPromptBuilder.js` | `buildSystemPrompt({ workspaceRoot, agentMode, permissionMode, configManager })` | the ~275-line system-prompt assembly (AGENTS.md/CLAUDE.md, references, repomap, skills summary, per-mode personas) |
| `server/agent/memoryOrchestrator.js` | `recallProjectMemory`, `createTieredMemory`, `maybeCompactResident`, `finalizeTieredMemory` | auto-recall, tiered sieve memory lifecycle, lossless archive (seam step 5) |
| `server/agent/runContext.js` | `createRunContext()` | frozen plain-object view of a run's shared deps, so per-seam helpers close over zero `run()` locals (seam step 6) |
| `server/agent/approvalGate.js` | `needsApproval`, `awaitApproval`, `awaitQuestion` | permission gating (CONFIRM_*) + `ask_user` pausing (upstream QuestionAutoContinue parity) (seam step 6) |
| `server/agent/toolExecutor.js` | `executeToolCalls(ctx, currentToolCalls)` | per-call execution loop: gates, plugin before/after hooks, `executeTool`, secret masking, empty-args hints, `toolOutputStore` persistence, truncation, loop detection / self-correction (seam step 7) |

The core `run()` orchestrator, `cancel`, `askLive`, `resolveApproval`, `resolveQuestion`, `injectUserMessage`, and the `activeRuns` map remain in `agentEngine.js` by design (see §7).

### 3.8 LLM provider-class → adapters/ split
`server/llm/providers.js` went from **~1,108 → 24 lines** (a pure re-export barrel). The provider implementations moved into `server/llm/adapters/` and the factory into `server/llm/router.js`:

| Module | Exports | What it encapsulates |
|---|---|---|
| `server/llm/adapters/base.js` | `LlmProvider` | base class + shared `handleImageGeneration` / `handleVideoGeneration` media helpers |
| `server/llm/adapters/parseSse.js` | `parseOpenAiSseStream` | universal OpenAI-compatible SSE parser (kilo/Pollinations + OpenAI-compat) |
| `server/llm/adapters/harness-keyless.js` | `HarnessKeylessProvider` | Kilo Gateway + Pollinations fallback |
| `server/llm/adapters/openai-compat.js` | `OpenAiCompatProvider` | OpenAI-compatible (Cloudflare, MAI/Foundry, OpenRouter, Kilo, local) |
| `server/llm/adapters/anthropic.js` | `AnthropicProvider` | Anthropic Messages API |
| `server/llm/adapters/gemini.js` | `GeminiProvider` | Gemini streamGenerateContent + thought-signature handling |
| `server/llm/adapters/index.js` | — | adapter barrel |
| `server/llm/router.js` | `getProviderInstance(providerType)` | factory mapping provider type → adapter instance |

All code moved **verbatim**. `providers.js` re-exports the full historical public surface, so `agentEngine.js`, `ai-utils.routes.js`, and the existing suites are unaffected (production importers were pointed at the canonical modules directly). Public `getProviderInstance` + provider classes remain importable from `providers.js`.

---

## 4. Tests added in this engagement

| Test file | Covers |
|---|---|
| `tests/keyedLock.test.js` | MCP keyed locks + concurrent `connectEnabled` |
| `tests/sqliteStore.test.js` | SQLite WAL store |
| `tests/costLedger.test.js` | costLedger migrations |
| `tests/tieredMemory.test.js` | tieredMemory migrations |
| `tests/custom-media-llm.test.js`, `tests/custom-settings-routes.test.js` | LLM media + settings routes |
| `tests/agent-seams.test.js` | `applySlashCommand` + `steerConversation` |
| `tests/approvalGate.test.js` | `needsApproval` matrix + `awaitApproval`/`awaitQuestion` (approved/denied/auto-continue/manual) |
| `tests/toolExecutor.test.js` | `executeToolCalls`: exec/events, fullAccess forwarding, deny-skip, approval grant, mid-loop cancellation |

Existing suites used as regression gates: `phase1-autonomy`, `stop-agent-action`, `questionAutoContinue`, `emptyArgumentsHint`, `tool-sandbox`, `security-hardening`, `ws-origin-policy`, `checkpoint`, `dpapi`, `file-history`, `llm-provider-wire`, `mai-llm-provider`, `mcp`, etc.

---

## 5. Verification evidence

- **Consolidated sweep** (post-seams-6/7): 29 suites → **146 pass, 0 fail**, 2 pre-existing skips (both `DPAPI not available on this machine` in `dpapi.test.js`).
- **Per-step gates:** each extraction ran its targeted suites + `node --check` + `eslint` (0 errors; one pre-existing `no-console` warning in `agentEngine.js`).
- **Boot smoke:** `server/main.js` starts; `GET /healthz` → **HTTP 200** (`{ok:true, uptime, version:"1.1.0"}`), no stderr.
- **Import smoke:** new modules import cleanly (e.g. `executeToolCalls` resolves and is callable).

**LLM provider split verification (3.8):**
- **New suite** `tests/llm-router.test.js` (6 cases): factory→adapter mapping, base-class inheritance + `streamChat` presence, barrel identity (re-exports identical class refs), factory/helper re-exports, classifier behavior via barrel. → **all pass**.
- **Regression gates** re-run against the barrel: `tests/llm-provider-wire.test.js`, `tests/mai-llm-provider.test.js`, `tests/custom-media-llm.test.js`, `tests/mediaSelfHealing.test.js` → **all pass** (only the known pre-existing `openrouterGate` env failure, see §6).
- **Agent seams** re-run (agentEngine imports now resolve from canonical modules): `agent-seams`, `approvalGate`, `toolExecutor`, `custom-settings-routes`, `verify` → **24/24 pass**.
- **Syntax/lint:** `node --check` on all 12 new/changed files (0 failures); `eslint` on `server/llm/`, `agentEngine.js`, `ai-utils.routes.js`, `tests/llm-router.test.js` → **0 errors** (only 2 pre-existing `no-console` warnings in `agentEngine.js`/`ai-utils.routes.js`).
- **Boot smoke (post-split):** `server/main.js` starts; `GET /healthz` → **HTTP 200** (`{ok:true, ...}`).

---

## 6. Known pre-existing failure (NOT caused by this work)

`tests/openrouterGate.test.js` asserts that an OpenRouter **403 agentic-harness gate** yields an actionable error. In the current environment the live upstream instead returns `fal submit HTTP 404: {"detail":"Application \"inkling:free\" not found"}`. **This fails identically on the pre-change HEAD** (`git show HEAD:server/llm/providers.js` swap test) — i.e. it is an environment/upstream-dependent failure, unrelated to the refactors.

---

## 7. Outstanding / remaining (recommended next steps)

1. ✅ **`agentEngine.js` — guided seams 5–7 are COMPLETE** (memory orchestration `89fa22a`, RunContext + approvalGate `fc46f71`, toolExecutor `c7f0aaa`). The core `run()` loop, `cancel`, `askLive`, `resolveApproval`, `resolveQuestion`, `injectUserMessage`, and the `activeRuns` map remain in `agentEngine.js` by design (**STOP rule**).
2. ✅ **LLM provider-class → adapters/ split is COMPLETE** — `HarnessKeylessProvider`/`OpenAiCompatProvider`/`AnthropicProvider`/`GeminiProvider` moved to `llm/adapters/*`; `llm/router.js` hosts the `getProviderInstance` factory; `providers.js` is now a thin re-export barrel (public surface unchanged; §3.8).
3. **Week 4 frontend** — modularize `public/js/agent.js|settings.js|composer.js|imagegen.js|bootstrap.js` + `public/css/*`.

## Anti-pattern guardrails (from the guide, to respect for all later steps)
- No `emit()` calls inside pure modules (event order must stay in `agentEngine` / stateful helpers via `ctx.emit`).
- No module-global mutable state.
- Don't extract a helper that closes over >3 `run()` locals.
- `RunContext` must be a frozen plain object (no hidden methods/state).
- `activeRuns` ownership stays exclusively in `AgentEngine`.
- Public `AgentEngine` export surface stays unchanged.

---

## 8. Notes on working-tree state
The working tree carries **unrelated, pre-existing/uncommitted WIP** that is deliberately **not** part of the Neon commits and should be handled separately:
- `public/js/*`, `public/css/*`, `public/index.html` (frontend work-in-progress)
- `scratch/*` scripts, `docs/ANDROID_FEATURE_MATRIX.md`, `.vscode/settings.json`
- Untracked `server/routes/diagnostics.routes.js`, `server/routes/system.routes.js`, `scripts/auth-wabi.mjs`
- Untracked tests `tests/custom-media-llm.test.js`, `tests/custom-settings-routes.test.js`

---

## 9. Quick reference

```bash
# targeted gates
node --test --test-force-exit tests/agent-seams.test.js tests/phase1-autonomy.test.js
node --test --test-force-exit tests/sqliteStore.test.js tests/costLedger.test.js tests/tieredMemory.test.js
node --test --test-force-exit tests/llm-provider-wire.test.js tests/mai-llm-provider.test.js

# lint
npx eslint server/agentEngine.js server/agent server/lib/formatUtils.js server/llm

# boot smoke
$env:PORT=38990; node server/main.js   # then GET /healthz
```
