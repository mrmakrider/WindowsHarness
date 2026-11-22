# Windows Harness — Enhancement Plan for a Production-Grade Autonomous Agent

> Status: **Proposed** (audit output, not yet implemented)
> Scope: full-workspace audit of `Windows Harness` (a Node.js/Express + WebSocket autonomous
> coding agent for Windows, ported from Sanuu7/AndroidHarness). Goal per the owner: turn it
> into **a real, production-quality harness agent** and finish **Windows-readiness** (it was
> cloned from an Android codebase).

This plan is grounded in a read-only audit of the codebase (tag engine, tool registry, security,
LLM layer, memory/checkpoint, browser/MCP/skills, server/UI, CI). Every gap cites file:line
evidence. Severity is rated **Critical / High / Medium / Low**.

---

## 1. Executive summary

The project is a **feature-rich prototype**: 90+ agent tools, a working streaming agent loop with
approvals, DPAPI-encrypted provider keys, a real workspace sandbox, tiered/memory, browser
automation, MCP, skills, and a no-build web UI. The bones are good.

It is **not yet a production harness agent**. The biggest blockers, in order:

1. **Security surface** — most `/api` routes are unauthenticated, including `/api/tools/execute`
   (can run arbitrary tools, incl. shell) and `/api/settings` (returns decrypted provider keys).
   `/api/browser/proxy` is an open SSRF proxy. Shell/git commands are built by string
   interpolation → command injection. The workspace prefix check is bypassable; symlinks escape it.
2. **The agent loop is fragile** — no preemptive cancellation (a hung LLM stream is unstoppable),
   hardcoded 25-iteration cap, no run budget (duration/tokens/cost), no LLM retry/backoff (one
   provider throw aborts the whole run), "resume" is just a prompt string, and checkpoint/tool state
   are global singletons unsafe under concurrency.
3. **Observability & cost are disconnected** — the cost ledger is never wired into the loop, per-turn
   token/latency data aren't recorded, and there is no spend guardrail.
4. **Memory doesn't ground new sessions** — nothing auto-recalls memory; recall is lexical only; no
   cross-session episodic memory; no persistent project index.
5. **Windows-readiness is incomplete** — the system prompt still contains Android/mobile guidance,
   upstream sync is hardwired to the AndroidHarness GitHub repo, there's no self-contained packaging,
   and CI runs the test suite on Linux (not Windows).

Sections 3–5 give the full evidence and a phased remediation plan.

---

## 2. Strengths to preserve

These are solid and should be kept (don't regress them while changing things):

- **Permission modes & workspace sandbox** — `FULL_AUTO / CONFIRM_ALL / CONFIRM_RISKY / FULL_ACCESS`;
  `assertInsideWorkspace()` on file tools (`server/tools/index.js:135-144`), tested
  (`tests/tool-sandbox.test.js`).
- **Secrets at rest** — provider keys DPAPI-encrypted (`server/config.js:355-366,411-430`,
  `server/lib/dpapi.js`); `maskSecrets` on UI/terminal/WS streams (`server/index.js:2671,2707`).
- **Agent loop ergonomics** — `ask_user` auto-continue with recommendation and timeout
  (`server/agentEngine.js:609-680`); 3-strike self-correction directive (`:758-770`); tool output
  truncated with `read_tool_output` recovery hint (`server/lib/toolOutputStore.js:147-160`).
- **Context hygiene** — lossless tiered memory (cold archive + epoch summaries + fact ledger,
  auto-compaction) (`server/lib/tieredMemory.js`).
- **Checkpoint undo** — per-turn file snapshots, persistent across restart (`server/checkpoint.js`).
- **SSE/reasoning parsing** — robust, unified across OpenAI-compat/Anthropic/Gemini, incl. `<think>`
  and Gemini thoughtSignature (`server/llm/providers.js:673-787`).
- **Browser automation** — Playwright-core against Edge, single-flight launch, serialized screenshots,
  bounded DOM extraction, safe dialog-suppression default (`server/browser/browserController.js`).
- **MCP hardening** — per-server connect locks, HMAC sidecar, PKCE OAuth, workspace-approval gate
  (`server/mcpManager.js`, `server/lib/mcpClient.js`).
- **CI** — lint, format, tests, coverage, audit, secret scan, .NET launcher build
  (`.github/workflows/ci.yml`).

---

## 3. Risk register (by severity)

### Critical

| # | Finding | Evidence |
|---|---------|----------|
| C1 | **Unauthenticated tool-execution endpoint.** `/api/tools/execute` runs any tool (incl. `shell`)
    with **no auth** and no approval gating; under `FULL_ACCESS` it lifts the sandbox. Combined with
    permissive reflected CORS, any web page on the machine can drive it and read responses. | `server/index.js:1870-1898`, `:60`, `:85-90` |
| C2 | **Provider API keys returned to the client & held by the model.** `GET /api/settings` returns the
    live settings object, which includes decrypted provider keys (loaded into memory at startup); the
    agent receives the full provider config incl. the live key. | `server/index.js:266-268`, `server/config.js:359-377`, `server/agentEngine.js:350` |
| C3 | **Shell command injection via string interpolation.** git/composite commands are built with
    `"..."` string interpolation. In PowerShell a backslash does **not** escape a `"`; `git_commit`
    uses `.replace(/"/g,'\\"')` (`server/tools/index.js:2085`), so a crafted message can terminate the
    string and execute trailing command text. Other git params are unescaped, and `git_clone` also
    clones `file://`/internal URLs (SSRF). | `server/tools/index.js:2068,2080,2085,2126,2144,2163,2177,2194` |
| C4 | **Open SSRF/proxy.** `/api/browser/proxy` fetches any URL with no allowlist, strips target CSP,
    and serves it inline (can reach internal/loopback services). | `server/index.js:2245-2272` |
| C5 | **Workspace sandbox bypass.** `assertInsideWorkspace` uses `resolved.startsWith(root)` — prefix-
    confusable (`C:\proj` matches `C:\proj-other\...`) and **no symlink/junction resolution**, so an
    in-workspace symlink pointing outside escapes. `git_clone` destination is not routed through the
    check at all. | `server/tools/index.js:139`, `:135-144`, `:2123-2126` |
| C6 | **MCP OAuth tokens stored plaintext on disk** (`.harness-data/mcp-oauth.json`), contradicting the
    "DPAPI at runtime" claim. | `server/mcpManager.js:34,774-784` |

### High

| # | Finding | Evidence |
|---|---------|----------|
| H1 | **No preemptive cancellation.** `cancel()` only sets a flag; the LLM `fetch` has no
    `AbortController`/signal, so a stalled stream blocks the loop until network timeout. | `server/agentEngine.js:497-521,818-837`; `server/llm/providers.js:380-384` |
| H2 | **No run budget & hardcoded loop cap.** `maxIterations=25`; no max wall-clock, no output-token cap
    (`totalOutputTokens` tracked but never enforced), no cost ceiling — the cost ledger is never wired
    into the loop. | `server/agentEngine.js:451-453,517-519,804`; `server/lib/costLedger.js` |
| H3 | **Single LLM failure aborts the run.** No retry/backoff in the engine (only the off-path
    `llm_ask` tool uses `callResilient`); on error `workingMessages` is not persisted for resume.
    | `server/agentEngine.js:808-811`; `server/lib/llm-call.js:132-165` |
| H4 | **"Resume" is a prompt, not a state restore** (no replay of tool outputs/checkpoint/MCP state);
    **no pause** (only cancel). | `server/lib/runRecovery.js:20-28`; `server/index.js:2806-2819` |
| H5 | **Global singleton state is unsafe under concurrency.** `checkpointManager.currentCheckpoint`, the
    tool registry workspace, and tool output store are shared; two concurrent runs can clobber each
    other's edits/undo. Global `cancel()` (no sessionId) cancels all runs. | `server/checkpoint.js:60-66`; `server/agentEngine.js:24,347`; `server/index.js:1100-1101` |
| H6 | **Secrets can enter model context.** Tool results are written to `workingMessages`/toolOutputStore
    **without** `maskSecrets`; the model holds live keys and could exfiltrate them via shell/http. | `server/agentEngine.js:720-739`; `server/lib/security.js:105-112` |
| H7 | **Shell blocklist is a small regex set, trivially bypassed** (PowerShell aliases, `Invoke-
    Expression`, base64 `powershell -enc`), and only enforced when `!fullAccess`. | `server/lib/security.js:18-59`; `server/tools/index.js:1896-1904` |
| H8 | **No runtime MCP reconnect/backoff** (reconnect policy applies at startup only; a server dying mid-
    session stays "connected"); **no timeout/abort on the Streamable HTTP transport**. | `server/lib/mcpReconnectPolicy.js:61-69`; `server/lib/httpMcpClient.js:133-161` |
| H9 | **`shell_background` bypasses the safety guardrail** and spawns detached PowerShell with no TTL. | `server/tools/index.js:1936-2003` |
| H10 | **No SSRF control on `http_request`/`fetch_web_page`** (bare global `fetch` to any URL/host, incl.
     loopback/metadata). | `server/tools/index.js:2210-2249` |

### Medium

| # | Finding | Evidence |
|---|---------|----------|
| M1 | **No global error-handling middleware**; JSON-parse and async errors fall through to default HTML 500s. | `server/index.js` (no 4-arg handler) |
| M2 | **Rate-limiter `Map` never evicted** (unbounded memory growth); session store is read-modify-write without locking. | `server/index.js:115-131,980-1074` |
| M3 | **DPAPI silently falls back to plaintext** when unavailable — no warning surfaces. | `server/lib/dpapi.js:117-123,130-136` |
| M4 | **Memory is manual & lexical.** `agentMemory` is imported but never auto-recalled; recall is token-overlap; no semantic/vector recall; no cross-session episodic memory; no persistent project index. | `server/agentEngine.js:8,40-119`; `server/memory.js:156-211` |
| M5 | **Checkpoint disk growth unbounded** (file per commit, pruned only on rollback); rollback is non-atomic (sequential writes, partial failure). | `server/checkpoint.js:97-111,130-158` |
| M6 | **Cost not attributable** (single global ledger, no sessionId/user); **no session export**. | `server/lib/costLedger.js:93-100,155`; `server/index.js:1002-1074` |
| M7 | **Browser `navigate` has no retry**; headless toggle tears down the browser (loses sessions unless persistent profile). | `server/browser/browserController.js:521-544,910-928` |
| M8 | **Skills: no sandbox, no version/pinning, hand-rolled frontmatter parser; import executes arbitrary code later** (supply-chain risk). | `server/skills/index.js:103-221,608-758` |
| M9 | **Updater is Android-specific & fragile**: hardwired to AndroidHarness repo; `git pull origin main --ff-only` with no branch detection; "force" doesn't actually reset/destroy. | `server/updater.js:12-14,293-330` |
| M10 | **Tool registry maintainability**: 90 tools in one 3,187-line file with "add schema + add case" duplication, no registration table, no drift test; a duplicate `todo_write` case exists; `apply_patch` validates only the last header but `git apply` may touch other files. | `server/tools/index.js:149-1374,1590-3186,1665-1701,2251,2489` |
| M11 | **CI runs the Node suite on Linux** (`ubuntu-latest`), so Win32 behavior (PowerShell, paths, processes) isn't validated; `npm audit … || true` swallows failures; coverage has no threshold gate. | `.github/workflows/ci.yml:11,29,36` |
| M12 | **Docs/tech debt**: ARCHITECTURE.md stale ("app.js single file", "Puppeteer"); `server/lib/visitor.js` dead code; frontend is 20 partials but still classic scripts. | `docs/ARCHITECTURE.md:11`; `server/lib/visitor.js` |

### Low

| # | Finding | Evidence |
|---|---------|----------|
| L1 | Android/mobile guidance remains in the **system prompt's "Windows Knowledge Base"** (Activity/View lifecycle, "backbutton equivalents", ViewModels) — stale and confusing for a Windows agent. | `server/agentEngine.js:230-237` |
| L2 | `estimateTokens` = chars/4 (underestimates code/JSON) and excludes system prompt + tool schemas from the compact budget → risk of exceeding the real context window. | `server/lib/contextBudget.js:16-22`; `server/lib/tieredMemory.js:386-389,423` |
| L3 | No per-turn latency/token logs or structured LLM call traces; SSE parse errors are swallowed silently. | `server/llm/providers.js:763-765` |
| L4 | Compaction may drop the original first instruction (unlike `compactMessages` which pins turn 1). | `server/agentEngine.js:428-448`; `server/lib/contextBudget.js:90-108` |
| L5 | `.NET launcher` is a thin `node.exe` spawner — no self-contained packaging, no installer, depends on system Node. | `src-launcher/Program.cs` |

---

## 4. Enhancement plan

The work is organized into **six pillars**, each with an ordered backlog. Items are sequenced to
deliver security + reliability first (the "real harness" foundation), then continuity, observability,
and Windows-native polish.

### Pillar A — Security & sandbox hardening (Critical/High)
Guarding the attack surface is the prerequisite for everything else.

1. **Auth/loopback-gate every `/api` route.** Add a default `requireAuth`-style guard (or a
   loopback same-origin gate) app-wide; keep a small explicit allowlist for pre-auth routes
   (`/healthz`, `/api/auth/*`, static). Protect `/api/tools/execute` and `/api/settings`.
   - Ref: `server/index.js:85-90,266-268,1870-1898`.
2. **Stop returning decrypted keys.** `GET /api/settings` must redact provider keys (return
   `hasKey: true` instead). Keep the live key only server-side, and pass the agent a **redacted**
   provider config (no key) — add a `maskSecretsInObject` pass before tool results enter
   `workingMessages`/toolOutputStore.
   - Ref: `server/index.js:266-268`; `server/agentEngine.js:350,720-739`.
3. **Eliminate command injection.** Convert `shell` and every git tool to **spawn-with-args-array**
   (never string interpolation into `powershell`). Fix PowerShell quoting. Add base64/`-enc`/
   `Invoke-Expression` detection to the guardrail.
   - Ref: `server/tools/index.js:2068,2080,2085,2126,2144,2163,2177,2194`; `server/lib/security.js:18-59`.
4. **Close the sandbox bypasses.** Canonicalize paths (`path.relative` + reject `..`/different
   drive), resolve symlinks/junctions (`realpathSync`), enforce prefix-safe containment, and route
   `git_clone` targets through `assertInsideWorkspace`; deny `file://` and private/internal host
   ranges for clone/http.
   - Ref: `server/tools/index.js:135-144,2123-2126`.
5. **Scope `/api/browser/proxy`** to an explicit allowlist (or drop inline `<base>`/CSP-stripping
   and proxy only same-origin/dev URLs).
   - Ref: `server/index.js:2245-2272`.
6. **Add SSRF guards** to `http_request`/`fetch_web_page` (deny loopback/link-local/private ranges
   unless an approved allowlist).
   - Ref: `server/tools/index.js:2210-2249`.
7. **Encrypt MCP OAuth tokens** with DPAPI (reuse `server/lib/dpapi.js`); keep the file user-only.
   - Ref: `server/mcpManager.js:34,774-784`.
8. **Surface DPAPI fallback** as a hard warning (refuse to persist real keys if DPAPI unavailable).
   - Ref: `server/lib/dpapi.js:117-136`.
9. **Apply the shell guardrail to `shell_background`** and add a wall-clock TTL + auto-reap.
   - Ref: `server/tools/index.js:1936-2003`.
10. **Add a global error-handling middleware + JSON-parse handler; evict stale rate-limit buckets;
    serialize session writes.**
    - Ref: `server/index.js:115-131,980-1074`.

### Pillar B — Agent loop reliability (High)
Make the loop robust, bounded, resumable, and concurrency-safe.

1. **Preemptive cancellation**: create a per-run `AbortController`; pass `signal` into `streamChat`
   and every provider `fetch`; on cancel, abort the stream and kill spawned children. Also make
   `AnthropicProvider` honor `signal`.
   - Ref: `server/agentEngine.js:497-521`; `server/llm/providers.js:380-384`.
2. **Enforce run budgets**: configurable max iterations, max wall-clock, output-token cap, and an
   optional cost ceiling (tripwire) via the cost ledger. On soft-limit, persist and hand off
   gracefully instead of hanging.
   - Ref: `server/agentEngine.js:451-453,517-519`.
3. **Add LLM retry/backoff in the loop** (429 + transient errors) and persist partial state
   (`workingMessages` + tool outputs + checkpoint) after every iteration so a crash is resumable.
   - Ref: `server/lib/llm-call.js:132-165`; `server/agentEngine.js:808-811`.
4. **Real resume/replay**: persist a run snapshot (messages, tool outputs, checkpoint epoch, MCP
   state) and restore it on resume; add a proper `pause`/`resume` API.
   - Ref: `server/lib/runRecovery.js`; `server/index.js:2806-2819`.
5. **Isolate per-run state**: give each run its own checkpoint instance, tool-registry view, and a
   workspace lock; serialize concurrent runs on the same workspace; make `cancel()` scoped by default.
   - Ref: `server/checkpoint.js:60-66`; `server/agentEngine.js:24,347`.
6. **Harden loop detection** (match on canonical tool+error family, and also detect
   no-progress/same-tool churn) so the agent stops before wasting turns.

### Pillar C — Memory & continuity (High/Medium)
Give new runs real grounding; make memory self-maintaining.

1. **Auto-recall memory into every run** at start (call `agentMemory.recall`, scoped to workspace,
   recent/high-importance) and inject results into the system/resident context.
   - Ref: `server/agentEngine.js:8,40-119`.
2. **Add semantic recall** (embedding-backed vector index, or at least tokenize+stem + paraphrase
   expansion) to replace token-overlap; add a persistent per-workspace project index (cache the repo
   map / symbol graph and query across sessions).
   - Ref: `server/memory.js:156-211`; `server/agentEngine.js:70-77`.
3. **Add cross-session episodic memory**: on run finish, write a durable "episode summary" (tasks,
   decisions, files touched, lessons) to a store later runs can load.
4. **Make memory self-maintaining**: auto-capture high-signal facts/decisions after each turn
   (reuse tiered extraction cues) and schedule periodic `consolidate`.
   - Ref: `server/lib/tieredMemory.js:113-131`.
5. **Fix checkpoint hygiene**: prune persisted checkpoint files beyond the 25 cap; make rollback
   transactional (stage restores, then commit); capture binary checksums/git-level restore.
   - Ref: `server/checkpoint.js:97-158`.
6. **Attribute cost per session/user** (add `sessionId`/`userId` to ledger entries; move the ledger
   under the per-user dataDir) and add session export (Markdown/JSON).
   - Ref: `server/lib/costLedger.js:93-100,155`; `server/index.js:1002-1074`.

### Pillar D — Observability, cost & guardrails (High/Medium)
1. **Wire the cost ledger into the loop**: after each `streamChat`, record `{provider, model,
   inputTokens, outputTokens, costUsd}` using the usage event (accumulate **both** input and output
   tokens; add usage emission to Gemini, input tokens to Anthropic).
   - Ref: `server/agentEngine.js:517-519`; `server/llm/providers.js:454-461`; `server/lib/costLedger.js`.
2. **Add per-turn token/latency stats and structured LLM-call logs**; emit an OTel-compatible trace
   per run (open the door to LangFuse/AgentOps). Surface SSE parse errors instead of swallowing them.
   - Ref: `server/llm/providers.js:763-765`.
3. **Fix token budgeting**: include system prompt + tool schemas in the resident/context budget; use a
   code-aware token estimator or a real tokenizer for the active provider.
   - Ref: `server/lib/contextBudget.js:16-22`; `server/lib/tieredMemory.js:386-423`.
4. **Add spend guardrails** (per-session/per-run token/cost caps with a hard stop) and distinguish
   lifetime vs rolling-window totals in the ledger.

### Pillar E — Windows-readiness & de-Androidification (Medium/Low)
1. **Rewrite the "Windows Knowledge Base" section of the system prompt** to native Windows/architecture
   guidance (Win32, PowerShell, registry, ConPTY, FFI via `node-ffi-napi`, etc.); remove Android
   lifecycle/View references.
   - Ref: `server/agentEngine.js:230-237`.
2. **Decouple upstream sync from AndroidHarness** — point it at this repo (or make the target
   configurable), detect the default branch, and implement true `--reset` force semantics.
   - Ref: `server/updater.js:12-14,293-330`; `public/index.html:76,831,1374`; `public/js/workspace.js:511-515`.
3. **Self-contained packaging**: provide a real installer / bundled Node (e.g. pkg/Node SEA,
   Electron, or a WinGet/Inno Setup installer) so the app doesn't depend on system Node; add a
   system-tray + autostart option.
   - Ref: `src-launcher/Program.cs`.
4. **Run the Node test suite on Windows in CI** (`windows-latest`) in addition to Linux; turn on a
   coverage threshold and stop swallowing `npm audit` failures; add a server/route integration test
   (the suite currently covers lib modules, not routes).
   - Ref: `.github/workflows/ci.yml:11,29,36`.
5. **Clean tech debt**: update ARCHITECTURE.md/CAPABILITY docs; delete `server/lib/visitor.js`;
   optionally graduate frontend partials to ES modules.

### Pillar F — Tool architecture & capability (Medium)
1. **Refactor ToolRegistry into a registration table** (schema + handler per tool) with a drift test
   (every schema has a handler and vice-versa); remove the duplicate `todo_write` case; make
   `apply_patch` bound every file it touches.
   - Ref: `server/tools/index.js:149-1374,1590-3186,1665-1701,2251,2489`.
2. **Add a real PTY terminal tool** (Windows ConPTY-based, interactive) — the current `shell` is
   non-interactive and `shell_background` is detached with no stdin.
3. **Sandbox child processes** (`opencode_run`, `subagent_run`) — run them with reduced privilege / a
   workspace-only working dir and outbound allowlist, or gate them behind explicit consent.
   - Ref: `server/tools/index.js:2023-2045,2694-2716`.
4. **Browser reliability**: add retry to `navigate`; bound in-memory screencast state; surface the
   persistent-profile option before headless toggle.
   - Ref: `server/browser/browserController.js:521-544,282-287,910-928`.
5. **Skills safety**: add version/checksum pinning for imports; warn on unverified import; modernize
   the frontmatter parser.
   - Ref: `server/skills/index.js:608-758`.
6. **Longer-term (post-MVP)**: semantic code search (`semantic_search` tool with a local vector
   index), an evaluation harness (`tests/evals` replaying recorded sessions and scoring tool-call
   correctness/safety), and LSP-based edits.

---

## 5. "Real harness agent" — definition & acceptance criteria

A "real harness agent" here means **autonomous, bounded, resumable, observable, safe, and Windows-
native**. Suggested acceptance gates:

| Criterion | Gate |
|-----------|------|
| Autonomy | Completes a multi-tool task end-to-end without user intervention (except explicit approval gates). |
| Bounded | Every run has configurable iteration/duration/token/cost limits; a runaway run is stopped hard, not hung. |
| Cancellable | A user can preemptively stop a run (incl. a hung LLM stream) within ~1s, and it tears down child processes. |
| Resumable | A crashed/interrupted run can be resumed from its last persisted snapshot with full tool-output context. |
| Safe | Zero critical-severity findings from §3 remain; all `/api` routes gated; shell/git use arg arrays; sandbox is symlink-safe. |
| Observable | Per-turn tokens + latency + cost are recorded and visible; a run trace is exportable (OTel-compatible). |
| Grounded | A new session auto-recalls relevant prior memory/project index; recall is semantic. |
| Windows-native | Test suite passes on Windows CI; no Android/mobile guidance in prompts; installable without system Node. |

---

## 6. Suggested sequencing (MVP first)

1. **Sprint 1 — Security triage (Pillar A)**: auth gate on all routes, redact settings keys,
   spawn-with-args for shell/git, sandbox canonicalization + symlink fix, proxy allowlist, SSRF
   guard, MCP token encryption, global error middleware. (Clears C1–C6, H1/H6/H7/H10.)
2. **Sprint 2 — Loop reliability (Pillar B)**: AbortController cancellation, run budgets, retry/
   backoff + error persistence, per-run isolation, real resume.
3. **Sprint 3 — Observability & memory (Pillars C/D)**: wire cost ledger, per-turn stats, auto-
   recall + episodic/semantic memory, checkpoint hygiene, cost attribution.
4. **Sprint 4 — Windows-native & tooling (Pillars E/F)**: de-Androidify prompts/updater, Windows CI,
   packaging, tool registry refactor, PTY tool, child-process sandbox.
5. **Ongoing**: eval harness, semantic search, LSP, docs refresh.

---

*Generated from a read-only audit of the workspace at `D:\D\Windows Harness`. Evidence line
references are relative to the workspace root. No files were modified by the audit.*
