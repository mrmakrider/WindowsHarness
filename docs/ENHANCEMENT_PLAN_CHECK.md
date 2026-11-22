# Windows Harness — Second-Pass Completeness Audit & Feature Roadmap

> Addendum to `docs/ENHANCEMENT_PLAN.md`. This pass re-checks the plan against the
> actual code to confirm what is real, finds gaps the first pass missed, and layers a
> roadmap of additional features to push the harness further. Companion status:
> which Sprint-1 items are already implemented in this session.

---

## 1. What the first pass got right (confirmed against code)

| Plan item | Verified in code | Status |
|-----------|------------------|--------|
| Unauthenticated `/api/tools/execute` | `server/index.js:1870-1898` runs any tool; auth only gates `/api/sessions` + `/api/history` (`:85-90`) | ✅ confirmed |
| `/api/settings` returns decrypted keys | `server/config.js:440-442` returns in-memory settings; `loadSettings` decrypts keys via `secureLoad` (`:359-377`) | ✅ confirmed |
| No LLM timeout/abort in the loop | provider signatures accept `signal` but `agentEngine.run` never passes one (`server/agentEngine.js:497-521`); providers have **no** retry/backoff (no `setTimeout`/backoff anywhere in `server/llm/providers.js`) | ✅ confirmed |
| Shell blocklist regex-bypassable + only when `!fullAccess` | `server/lib/security.js:18-59`; `server/tools/index.js:1896-1904` | ✅ confirmed |
| `shell_background` unguarded | previously `server/tools/index.js:1936-2003` (no `assessCommandSafety` call) | ✅ confirmed → fixed |
| Prefix-confusable sandbox check | `server/tools/index.js:139` used `resolved.startsWith(root)` | ✅ confirmed → fixed |
| `git_clone` unbound + URL injection | destination not passed through `assertInsideWorkspace`; URL interpolated into `git clone "${url}"` (`:2126`) | ✅ confirmed → fixed |
| Open proxy /api/browser/proxy | `server/index.js:2245-2272` fetches any URL, strips CSP | ✅ confirmed → fixed |
| DPAPI plaintext fallback silent | `server/lib/dpapi.js:117-123,130-136` | ✅ confirmed → fixed (now warns) |

## 2. Newly discovered gaps (not in the first pass)

1. **`GET /api/settings` also leaks `searchKeys`** (Brave/Tavily API keys), decrypted,
   in the same response as provider keys. The fix must cover both.
   Evidence: `server/config.js:367-377,440-442`.
2. **Redacting `/api/settings` requires a paired frontend change.** The settings UI
   round-trips the provider object; if the server returns a placeholder instead of the
   real key, the save handler would overwrite the stored key unless it detects the
   placeholder. Must update the `public/js` settings module at the same time.
3. **No `signal` is ever threaded from the run into providers**, so the fix for H1 is
   purely additive in `agentEngine.run` (create `AbortController`, pass `signal` into
   `streamChat` and onward into each provider `fetch`). Providers already accept it.
4. **`shell` foreground already returns a `guardrail.risky` flag but never blocks on it**
   — it only blocks `blocked`; under `CONFIRM_RISKY` the engine gates `shell` as a whole
   tool, not by the per-command risky match. There is no per-command risky enforcement.
   Evidence: `server/tools/index.js:1994-1996`.
5. **The agent receives the live provider key** via `getActiveProviderConfig()` and the
   config object passed into `streamChat` (`server/agentEngine.js:350,499`). To keep keys
   out of the model context we must hand the loop a **redacted** config (no `apiKey`),
   while the server still uses the real key to sign requests.
6. **Session store is UI-pushed JSON with no server-side lock** (`server/index.js:980-1074`);
   concurrent writes can lose updates. Same class of race as the checkpoint singleton.
7. **`/api/history/undo` (and the global `cancel`) act on the shared singleton** — undoing
   one run can revert another run's file edits. Must be scoped per-session.

## 3. Additional features to take it further (roadmap)

Beyond the security/reliability backlog, these features would materially advance it toward a
true production harness. Ordered by leverage.

### A. Agent correctness & debugging
- **Run/event playback debugger** — record every WS event per run; allow replay/slow-motion,
  and a "step" view of tool calls + token counts. (Basis: `toolOutputStore` + `activity`.)
- **Per-run token/context meter** in the UI (live utilization vs. budget, compaction events).
- **Model comparison panel** — run one prompt across N providers/models; show tokens/latency/
  quality. (Basis: provider abstraction + cost ledger.)
- **Undo integrated into the loop** — on repeated tool failure, auto-offer `rollbackLastTurn`.

### B. Memory & knowledge
- **Semantic code search** (`semantic_search` tool + local vector index) — the largest known
  accuracy lever for coding agents (C++ research: ~+12.5%).
- **Visual repo/architecture map** the UI (surfaces the existing `repomap`/`code_graph`).
- **Memory editor UI** (inspect/edit importance & tags; prune).
- **Cross-session "lessons" feed** — durable what-worked/what-didn't entries.

### C. Integration & platform
- **GitHub/GitLab PR integration** — open a PR from a finished run with a summary diff
  (foundation exists: `create_pull_request`).
- **Issue-tracker link** (Linear/Jira) for "file bug from this run".
- **Offline-first** — detect no-network, recommend/drive local providers (Ollama/LM Studio).
- **Workspace templates + onboarding checklist** and a first-run setup wizard.
- **Backup & restore** of `.harness-data` (sessions, memory, checkpoints, ledger) with export.

### D. Policy, governance & UX
- **Per-tool permission matrix UI** (replace the global 4-mode enum with per-tool allow/ask/
  deny), incl. a network-allowlist editor.
- **Usage dashboard** (cost per session/user/model over time, token trends, alerts).
- **Keyboard shortcut & command-palette expansion**, accessibility pass, localization.
- **Opt-in telemetry** + OTel exporter so runs can be shipped to LangFuse/AgentOps.

### E. Safety & robustness (continued)
- **Spawn-with-args for all git tools** (kill the remaining string-interpolation class).
- **ConPTY interactive terminal tool** (real interactive shells, not detached background).
- **Sandbox/allowlist for `opencode_run`/`subagent_run`** child processes.
- **Evaluation harness** (`tests/evals` replaying recorded sessions and scoring correctness/safety).

## 4. Sprint 1 status (this session)

Implemented (contained, verified by inspection; **tests not executed** — the sandbox denies
PowerShell here):

- [x] Sandbox boundary fix: prefix-safe `path.relative` + symlink resolution when target
      exists (`server/tools/index.js` — `assertInsideWorkspace`).
- [x] `shell_background` now applies the destructive-command guardrail.
- [x] `git_clone`: URL character whitelist, scheme/private-host SSRF rejection, destination
      bounded to workspace.
- [x] `/api/browser/proxy`: http/https only + loopback allowed, other private/reserved
      ranges blocked (`isBlockedProxyHost` moved to `server/lib/security.js`).
- [x] DPAPI plaintext fallback now logs a warning (`server/lib/dpapi.js`).
- [x] CORS tightened to loopback-only — non-loopback `Origin` requests rejected
      (`server/index.js`).
- [x] `GET /api/settings` redacts provider keys **and** `searchKeys`; `saveSettings`
      preserves the existing stored secret when the client returns the placeholder
      (`server/config.js`, `server/index.js`).
- [x] Global error-handling middleware + JSON-parse handler (`server/index.js`).
- [x] Rate-limiter bucket eviction (no unbounded map growth; `server/index.js`).
- [x] MCP OAuth tokens encrypted at rest with DPAPI (`server/mcpManager.js`).
- [x] Secret-like tool output masked before entering model context / `toolOutputStore`
      (`server/agentEngine.js`).
- [x] Tests for the new guards added (`tests/security-hardening.test.js`; helpers exported
      for importability).

Remaining Sprint-1 items (next rounds, in priority order):

1. App-wide auth/loopback gate for sensitive `/api` routes (partially mitigated by the
   loopback CORS guard).
2. Hand the agent a redacted provider config (no live key text in the model's reach).
3. Spawn-with-args for git tools (kill remaining injection class) + per-command risky
   enforcement.
4. Session-write serialization / per-session undo scope.
5. Frontend polish to hide the redaction filler in the settings UI (`hasApiKey`).
6. **Verify on a Windows host**: `npm run lint && npm test` + smoke-test settings redaction,
   the proxy allowlist, sandbox escapes, and MCP OAuth load.

---

*Second-pass addendum. Companion to `docs/ENHANCEMENT_PLAN.md`. Line refs relative to
workspace root `D:\D\Windows Harness`.*
