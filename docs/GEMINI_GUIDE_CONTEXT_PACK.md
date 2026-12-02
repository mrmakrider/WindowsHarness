# Gemini Guide — Context Pack (attach this, then ask it to guide)

You are now acting as the **architecture/refactor guide** for the agent below. Read this whole file, then take ownership of the "Remaining hard work" section: produce a step-by-step plan, and guide the agent through it one small verifiable step at a time. Do not start implementing yourself — you direct; the agent executes and reports back.

---

## 1. Who is speaking / where this runs

- Repo: **Windows Harness** (an autonomous AI coding agent for Microsoft Windows).
- Agent: **Mercury** (the coding agent doing the execution; has file edit, shell/PowerShell, node, git, test-runner, lint, browser tools).
- Mode: **CODE / full autonomous implementation**. Works strictly in the workspace; uses `node --test`, `eslint`, and a boot smoke to verify each step.
- Branch: `refactor/neon-audit`.
- Stack: Node 24 (ESM), Express, `node:sqlite` (DatabaseSync, WAL), plain JS (no TS). Windows/PowerShell.

---

## 2. What is already done (verified, tests green)

### Week 2 — Route extraction (server/index.js → server/routes/*)
- `routes/automations|agents|ai-utils|browser|files|mcp|media|sessions|settings|workspaces|tools.routes.js`
- `lib/image-models.js` (shared image-model catalogs)

### Week 3 · P0
- Server split: `app.js` (Express factory) + `main.js` (entrypoint) + `ws/gateway.js` + `ws/sessionRegistry.js` + `ws/protocol.js`.
- Tools split: `tools/policy.js` + `tools/executors/{cli,media}.tools.js`; `tools/index.js` is a thin aggregator.

### Week 3 · P1
- **P1-1** `lib/keyedLock.js` (keyed locks + timeout); `mcpManager.js` uses per-server locks; safe concurrent `connectEnabled`.
- **P1-2** `config.js` → `config/defaults.js` + `config/loader.js` + facade (public API unchanged).
- **P1-2 LLM** extracted from `llm/providers.js`: `llm/catalog.js` (`isImageModel/isVideoModel/isMediaModel`), `llm/format.js` (`formatOpenAiMessages`); `providers.js` re-exports (API unchanged).
- **P1-3** `lib/sqliteStore.js` (SQLite WAL); migrated `costLedger.js` + `tieredMemory.js` to it.

### agentEngine.js decomposition (guided so far)
`server/agentEngine.js`: ~1,378 → ~1,190 lines. Extracted pure modules (all re-exported from `agentEngine.js`):
- `lib/formatUtils.js`: `unwrapJsonToText`, `emptyArgumentsHint`, `formatJsonObjectToText`
- `agent/slashCommands.js`: `applySlashCommand(prompt)` → `{prompt, mode}|null`
- `agent/conversation.js`: `steerConversation(type, prompt)`
- `agent/toolSchema.js`: `buildToolSchemaMap(tools)` → `Map<name, parameters>`
- `agent/systemPromptBuilder.js`: `buildSystemPrompt({workspaceRoot, agentMode, permissionMode, configManager})`

Still in `agentEngine.js` (by design): `run()` orchestrator (~323–1070), `cancel`, `resolveApproval`, `resolveQuestion`, `injectUserMessage`, `askLive`, `activeRuns` map.

### Tests added
`tests/keyedLock.test.js`, `tests/sqliteStore.test.js`, `tests/costLedger.test.js`, `tests/tieredMemory.test.js`, `tests/custom-media-llm.test.js`, `tests/custom-settings-routes.test.js`, `tests/agent-seams.test.js`.

---

## 3. Constraints & guardrails (non-negotiable)

1. Keep `import { AgentEngine } from 'server/agentEngine.js'` **unchanged** (same for any re-exported helpers; external importers must keep working).
2. Plain ESM; **no new dependencies**, no TypeScript.
3. **No `emit()` inside pure modules** (event order stays in `agentEngine` / stateful helpers via an injected `ctx.emit`).
4. **No module-global mutable state**.
5. Don't extract a helper that closes over **>3 `run()` locals** — if it needs more, pass an explicit context object.
6. `RunContext` must be a **frozen plain object** (`createRunContext()`), not a class.
7. `activeRuns` ownership stays exclusively in `AgentEngine`.
8. One small, reviewable commit per step; each step must pass its own gate before moving on.
9. Verification gate per step: `node --check <files>` + target `node --test` suites + `eslint` (no new errors) + (for structural changes) boot smoke `GET /healthz` → 200.

---

## 4. The hard remaining work (this is what you guide)

### A. Finish the `agentEngine.js` decomposition (seam map already agreed)
| Step | Module | Exports | Type | Risk |
|---|---|---|---|---|
| 5 | `server/agent/memoryOrchestrator.js` | `recallMemory(agentMemory, tieredMemory, opts)`, `ingestMemory(tieredMemory, costLedger, opts)` | PURE-ISH (inject deps) | 🟡 |
| 6 | `server/agent/runContext.js` + `server/agent/approvalGate.js` | `createRunContext({...})`, `awaitApproval(ctx, toolCall)`, `awaitQuestion(ctx, question)` | STATEFUL (via RunContext) | 🟡 |
| 7 | `server/agent/toolExecutor.js` | `executeToolCall(ctx, toolCall, toolSchemaMap)` | STATEFUL (via RunContext) | 🟠 |
| 8 | **STOP** — keep `run()` loop, `cancel`, `askLive`, `injectUserMessage`, `activeRuns` in `agentEngine.js` | — | — | 🔴 |

Design for steps 6–7 (already specified): `createRunContext` returns `Object.freeze({ emit, abortController, runState, activeRuns, runId, toolRegistry, configManager, costLedger, tieredMemory, agentMemory, pluginHooks, checkpointDir, cancel, isCancelled })`. Pass it by value. `RunContext` has no methods besides `cancel`/`isCancelled` conveniences.

### B. LLM provider-class → adapters split
Move `HarnessKeylessProvider` / `OpenAiCompatProvider` / `AnthropicProvider` / `GeminiProvider` from `server/llm/providers.js` into `server/llm/adapters/*`; introduce `server/llm/router.js` as the factory that `getProviderInstance` uses. Keep the public `getProviderInstance` + provider classes importable from `providers.js` (re-export) so nothing downstream breaks. Verification: `tests/llm-provider-wire.test.js`, `tests/mai-llm-provider.test.js`, `tests/custom-media-llm.test.js`.

### C. Week 4 frontend
Modularize `public/js/agent.js`, `settings.js`, `composer.js`, `imagegen.js`, `bootstrap.js` and `public/css/*` (chat.css, modals.css, modern.css, themes.css). NOTE: the working tree already has substantial uncommitted frontend WIP — treat that separately, don't sweep it into the Neon commits.

---

## 5. Notes that affect your guidance

- **Pre-existing failing test (not ours):** `tests/openrouterGate.test.js` fails because the live upstream returns `fal submit HTTP 404` instead of the expected OpenRouter 403 gate. It fails identically on the pre-change HEAD. It is environment-dependent — don't chase it as a regression; either tolerate it or skip it.
- **Working tree WIP (separate):** `public/*`, `scratch/*`, `docs/ANDROID_FEATURE_MATRIX.md`, `.vscode/settings.json`, untracked `server/routes/diagnostics.routes.js` + `system.routes.js`, `scripts/auth-wabi.mjs`, `tests/custom-media-llm.test.js`, `tests/custom-settings-routes.test.js`.
- **Verification baseline:** consolidated sweep currently ~86 tests → 84 pass / 0 fail / 2 skipped; boot `/healthz` 200.

---

## 6. How to guide (protocol)

1. Pick ONE sub-task (e.g. "step 5 memoryOrchestrator").
2. Give the agent exact file paths, export signatures, injected params, and the verification gate.
3. Have the agent implement + test + commit, then report back (hashes, test counts, any lint warnings).
4. Review the report against the guardrails; only then green-light the next step.
5. If a gate fails, have the agent fix just that step (revert-only if needed) before proceeding.
6. Log each completed step (commit hash) so the record stays current.

## 7. First instruction to the agent (after you attach this)
> "Take ownership of §4A (agentEngine seams) starting with step 5. Read `server/agentEngine.js` around the tiered-memory ingest/buildResident + agentMemory recall block, extract `server/agent/memoryOrchestrator.js` with the signatures above, wire it in, add/update tests, and run the verification gate. Report back."
