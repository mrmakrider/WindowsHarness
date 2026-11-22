# Windows Harness — Deep Architecture Audit (Gemini 4 Neon via browser)

> Generated live through the browser session against gemini.google.com (Neon mode, Pro account).
> Model: Gemini 4 'Neon' (deeper analysis). This is the advanced-model review the API free tier could not provide.

## 1. Severity-Ranked Architecture Findings

| ID | Severity | Area | Exact File(s) & Inferred Symbols | Core Architectural Defect |
|---|---|---|---|---|
| P0-1 | P0 | Backend Core | server/index.js (~160KB) | Monolithic god-file coupling HTTP routing, WebSocket session management, automation scheduler, and process lifecycle hooks. Zero fault isolation; untestable in isolation. |
| P0-2 | P0 | Tooling & Execution | server/tools/index.js (~151KB) | In-process execution of arbitrary Windows CLI commands, file I/O, binary image header parsers, and MCP glue in the same Node.js event loop and privilege context as the web server and DPAPI secrets. |
| P0-3 | P0 | Frontend Monolith | public/index.html (~184KB), public/js/settings.js (~83KB), agent.js (~55KB), browser.js (~57KB), history.js (~52KB), rendering.js | Unbundled vanilla JS with implicit global state, 184KB DOM template, and no schema/type contract with the backend. High XSS surface and brittle cross-module coupling. |
| P1-1 | P1 | Concurrency & MCP | server/mcpManager.js (~29KB), server/lib/httpMcpClient.js, server/lib/mcpOAuth.js | Coarse-grained mutex locks in a centralized hub create head-of-line blocking and deadlock risks when slow or hung MCP servers stall tool discovery or concurrent agent runs. |
| P1-2 | P1 | Config & LLM Routing | server/config.js (~27KB), server/llm/providers.js (~43KB), public/js/settings.js | Hardcoded provider/model catalogs coupled to runtime defaults and fallback logic; high drift risk between backend config.js and the 83KB frontend settings.js form state. |
| P1-3 | P1 | State & Recovery | server/lib/runRecovery.js, tieredMemory.js, toolOutputStore.js, costLedger.js | Fragmented persistence across independent stores without a shared transactional boundary; susceptible to torn writes, orphaned artifacts, and inaccurate cost ledgers on crash. |
| P2-1 | P2 | UI Styling | public/css/ (10 files: base, layout, modern, themes, responsive, etc.) | Unscoped global CSS with legacy + modern.css overlay drift; high specificity wars and layout regressions. |
| P2-2 | P2 | Provider Boundary | chatbridge/, server/llm/providers.js | Ambiguous responsibility split between chatbridge/ and providers.js; likely duplicating streaming parsers, auth headers, and retry/backoff logic. |

## 2. Concrete Refactor Plans (P0 & P1)

### P0-1: Decompose server/index.js (~160KB)

**Target Module Layout:**
```
server/
  app.js                  # Pure Express app factory (middleware + route mounting, no listen())
  main.js                 # Process entrypoint: signals, DPAPI bootstrap, HTTP/WS server bind
  ws/
    gateway.js            # WS upgrade auth (Origin + token check), heartbeat, backpressure
    sessionRegistry.js    # Active runId <-> socket mapping, abort controllers
    protocol.js           # Zod/JSON-Schema validation for inbound/outbound WS frames
  routes/
    agent.routes.js       # /api/runs, /api/cancel
    files.routes.js       # /api/files, workspace reads
    settings.routes.js    # /api/config, provider keys
    mcp.routes.js         # /api/mcp server lifecycle
    media.routes.js       # /api/media, imagegen
  scheduler/
    engine.js             # Isolated job runner with per-job timeout & concurrency cap
```

**Why It Is Better:** Separating app.js from main.js allows node --test to boot the Express app in-memory (via supertest or ephemeral ports) without triggering the automation scheduler or binding real sockets. Moving the scheduler out of the HTTP lifecycle prevents a runaway cron job from starving API requests or crashing the WebSocket server.

**Trade-offs:** Requires explicit dependency injection (passing `{ mcpManager, toolRegistry, store, config }` into route and WS factories) instead of relying on module-level singletons. Slightly more boilerplate at startup in main.js, which is a net win for testability.
### P0-2: Split and Isolate server/tools/index.js (~151KB)

**Target Module Layout:**
```
server/tools/
  registry.js             # Tool schema registry, permission tier lookup, dispatch pipeline
  policy.js               # Path traversal guard (Windows UNC/drive-letter aware), command allow/deny
  executors/
    fs.tools.js           # File read/write/patch (async fs/promises, size caps)
    cli.tools.js          # Spawns isolated child processes (stripped env, Job Object timeout/kill)
    media.tools.js        # Binary image header parsers (moved to worker_threads)
    mcp.adapter.js        # Thin bridge to mcpManager
  sandbox/
    envSanitizer.js       # Explicitly strips DPAPI-decrypted keys & server secrets before child_process.spawn
```

**Why It Is Better:**
- Event-loop protection: Moving binary header parsing to worker_threads and enforcing strict byte-read limits prevents malformed files from freezing the Node.js event loop.
- Privilege hygiene: Routing all CLI execution through cli.tools.js + envSanitizer.js ensures child processes (cmd.exe / powershell.exe) never inherit the Express server's secret environment variables, and Windows process trees are cleanly terminated on timeout (preventing orphan node/python processes).
- Modular testing: Each tool category can be fuzzed and unit-tested independently.

**Trade-offs:** worker_threads introduces ~15-30ms startup/serialization overhead for image parsing (mitigated by a small 2-worker pool). Stripping child environments may break user scripts that implicitly rely on inherited env vars; you must expose an explicit opt-in allowlist in config.js.

### P0-3: Modularize Frontend & Enforce Contracts (public/index.html + public/js/)

**Target Module Layout:** Keep the zero-framework philosophy if desired, but introduce ES Modules + esbuild (or Vite) and JSDoc/TypeScript checkJs - no need to rewrite in React.
```
shared/
  contracts/              # Shared JSON Schemas / Zod types for HTTP + WS frames
public/
  index.html              # Slim shell (<5KB): root containers + <script type="module">
  src/
    state/store.js        # Single reactive event-target store (replaces implicit globals)
    api/client.js         # Typed HTTP + WS client with CSRF token & reconnect backoff
    ui/
      sanitizer.js        # Strict DOMPurify wrapper; ban raw innerHTML across codebase
      settings/           # Split 83KB settings.js into providers, mcp, security, general tabs
      agent/              # Split 55KB agent.js into streamRenderer, toolCallCard, runControls
      browser/            # Split 57KB browser.js into viewport, controls, sessionState
      history/            # Split 52KB history.js into list, search, virtualScroller
```

**Why It Is Better:** Eliminates the 184KB HTML monolith (which blocks initial parse and makes diffs unreadable) and kills implicit global-variable coupling between core.js, settings.js, and agent.js. A single sanitizer.js choke point eliminates DOM XSS regressions when rendering LLM/tool output.

**Trade-offs:** Introduces a minimal build step (esbuild takes <100ms) for bundling and dead-code elimination. Developers can no longer edit a single HTML file and hit F5 without running a watcher (npm run dev).
### P1-1: Replace Coarse Mutexes in server/mcpManager.js

**Target Module Layout:**
```
server/mcp/
  manager.js              # Orchestrator; holds Map<serverId, ServerConnection>
  connection.js           # Per-server state machine (DISCONNECTED -> CONNECTING -> READY -> DEGRADED)
  locks.js                # Per-server keyed async lock (not global) + AbortSignal timeout
  transports/
    stdio.js              # Child process lifecycle + stderr ring buffer
    http.js               # Existing httpMcpClient.js + mcpOAuth.js token refresh lock
```

**Why It Is Better:** A single mutex in mcpManager.js means a hung OAuth refresh or slow stdio MCP server blocks every other MCP server. Per-server keyed locks + AbortSignal.timeout() isolate failures to the misbehaving server while keeping the rest of the agent responsive.

**Trade-offs:** Slightly more complex state transitions when reloading the entire MCP config (requires draining or cancelling in-flight calls per server rather than grabbing one global lock).

### P1-2: Decouple server/config.js & server/llm/providers.js

**Target Module Layout:**
```
server/config/
  schema.js               # Strict schema (Zod) for user settings + validation on load/save
  defaults.json           # Pure data: default settings
  catalog.json            # Pure data: provider/model capabilities, context windows, pricing
  loader.js               # Merges defaults.json + user config + DPAPI secrets
server/llm/
  router.js               # Pure fallback/circuit-breaker/retry state machine
  adapters/               # One file per provider (openai.js, anthropic.js, google.js, local.js)
```

**Why It Is Better:** Separating catalog.json from providers.js lets you update model pricing, context budgets (contextBudget.js), and endpoints without touching routing code. Serving schema.js metadata to the frontend lets settings/ render provider forms dynamically instead of hardcoding them in an 83KB settings.js.

**Trade-offs:** Requires a schema migration function (migrateConfig(v1 -> v2)) whenever defaults.json structure changes.

### P1-3: Unify Persistence Under SQLite WAL (server/lib/)

**Target Module Layout:**
```
server/storage/
  db.js                   # node:sqlite (or better-sqlite3) in WAL mode, foreign keys ON
  migrations/             # Versioned SQL migrations
  repositories/
    runs.repo.js          # Replaces ad-hoc runRecovery.js state files
    ledger.repo.js        # Atomic costLedger.js updates tied to run_id + turn_id
    memory.repo.js        # Replaces/backs tieredMemory.js
  blobStore.js            # Content-addressed disk store for large toolOutputStore.js payloads (referenced by hash in SQLite)
```

**Why It Is Better:** Gives ACID transactions across run state, tool outputs, and cost accounting. If Windows reboots or the agent crashes mid-tool-call, runRecovery.js reads a guaranteed-consistent SQLite snapshot instead of reconciling partially written JSON files.

**Trade-offs:** Adds a native dependency if using better-sqlite3 (or requires Node 22.5+ for built-in node:sqlite). Large binary/text tool outputs must stay on disk (blobStore.js) with only metadata/hashes in SQLite to avoid bloating the DB file.
## 3. Top 3 Correctness & Security Risks

### Risk 1: Indirect Prompt Injection -> Host RCE & DPAPI Secret Exfiltration
**Components involved:** server/tools/index.js, server/lib/dpapi.js, public/js/browser.js, server/mcpManager.js

**How it manifests:** Windows DPAPI (dpapi.js) decrypts secrets bound to the current Windows user session. Because server/tools/index.js executes Windows CLI commands under that same user account, an indirect prompt injection hidden in a GitHub issue (github.js), a web page (browser.js), or an MCP tool response can instruct the agent to run a PowerShell command that either reads the DPAPI-encrypted files and calls ProtectedData.Unprotect directly, or dumps the Node.js process environment/memory. middleware/auth.js and loopback.js provide zero protection here because the attack originates inside an authenticated agent turn.

**Mitigation:** Strip secrets from child process environments (envSanitizer.js), enforce a strict human-in-the-loop (HITL) approval gate for non-read-only CLI commands, and isolate DPAPI decryption to a dedicated helper that only injects API keys into outbound fetch headers - never into tool execution contexts.

### Risk 2: Cross-Site WebSocket Hijacking (CSWSH) & DOM XSS -> Local RCE
**Components involved:** server/index.js (WS manager), server/middleware/loopback.js, server/middleware/csrf.js, public/js/rendering.js

**How it manifests:** loopback.js and csrf.js protect Express HTTP routes, but WebSocket upgrade handlers attached directly to the HTTP server in server/index.js routinely bypass Express middleware. Any malicious website open in the user's browser can open ws://127.0.0.1:<port> (browsers do not enforce SOP on WS upgrades) and issue agent commands unless the server strictly validates the Origin header and requires a cryptographically random per-session token on upgrade. Simultaneously, a single unsanitized innerHTML in rendering.js when displaying markdown or tool output turns a prompt injection into full UI takeover.

**Mitigation:** Enforce strict Origin === http://127.0.0.1:<port> + Sec-WebSocket-Protocol (or query-free auth handshake) token validation in ws/gateway.js, set a strict Content-Security-Policy in securityHeaders.js (script-src 'self', no 'unsafe-inline'), and ban raw innerHTML.

### Risk 3: Mutex Deadlock & Torn Recovery State Under Concurrent Runs
**Components involved:** server/index.js (automation scheduler), server/mcpManager.js, server/lib/runRecovery.js, server/lib/costLedger.js

**How it manifests:** When a scheduled automation job fires while a user is running an interactive session, both contend for mcpManager.js locks and write to runRecovery.js / costLedger.js. If an MCP tool triggers a re-entrant call or hangs waiting on mcpOAuth.js token refresh while holding a global mutex, the entire agent deadlocks. If the user kills the process to recover, non-transactional writes leave runRecovery.js pointing to a toolOutputStore.js file that was never flushed, causing a crash-loop on next startup.

**Mitigation:** Keyed per-server locks with mandatory timeouts (AbortSignal.timeout), plus SQLite WAL transactions for all run/ledger state transitions.

## 4. Phased 4-Week Refactoring Roadmap

### Week 1: Safety Net, Security Hardening & Contracts
- Scope: Harden WebSocket upgrade auth (Origin + token) and add strict CSP in securityHeaders.js. Add envSanitizer.js to strip secrets from CLI child processes in server/tools/index.js. Introduce shared/contracts/ (Zod schemas) for HTTP/WS payloads and jsconfig.json with checkJs: true for static type checking without a full TS rewrite. Add ESLint with no-restricted-properties banning .innerHTML outside sanitizer.js.
- Invariants: Zero behavioral changes to existing API/WS payloads; all existing tests/ pass unmodified.
- Verification Gate: node --test (100% pass) + new security regression tests (CSWSH origin rejection, env-var leak test in child process) + eslint clean.

### Week 2: Backend Core & Tooling Decomposition (P0-1, P0-2)
- Scope: Extract server/app.js, routes/*, ws/*, and scheduler/engine.js out of server/index.js. Target: server/main.js < 150 LOC. Split server/tools/index.js into registry.js, policy.js, executors/{fs,cli,media,mcp}.js. Move binary image header parsing to worker_threads. Enforce Windows path normalization (path.resolve + case-insensitive prefix check + UNC path block) in policy.js.
- Invariants: Every route and tool preserves its exact external contract; no file in server/ exceeds 400 LOC.
- Verification Gate: node --test + new unit tests for policy.js (Windows traversal edge cases: ..\, C:\, \\?\?, drive-relative paths) + worker-thread fuzz test on malformed image headers.

### Week 3: Concurrency, Config & Transactional Storage (P1-1, P1-2, P1-3)
- Scope: Refactor server/mcpManager.js to per-server state machines and keyed locks with AbortSignal.timeout(). Extract server/config/catalog.json and defaults.json; split server/llm/providers.js into router.js + adapters/*. Migrate runRecovery.js, costLedger.js, and tieredMemory.js to SQLite WAL (server/storage/db.js) with a one-time startup migration for existing user data.
- Invariants: A hung MCP server cannot block calls to other MCP servers; killing the process mid-run (SIGKILL / taskkill /F) leaves SQLite recoverable with zero crash-loops.
- Verification Gate: Concurrency stress test (5 parallel runs + 1 deliberately hung mock MCP server) + crash-recovery integration test + tsc --noEmit (via checkJs) clean.

### Week 4: Frontend Modularization & CSS Cleanup (P0-3, P2-1, P2-2)
- Scope: Add esbuild pipeline; slim public/index.html from 184KB to < 5KB shell. Split settings.js, agent.js, browser.js, and history.js into ES modules backed by public/src/state/store.js. Route all LLM/tool rendering in rendering.js through sanitizer.js. Consolidate public/css/ (merge modern.css into base.css/themes.css using CSS custom properties) and reconcile chatbridge/ with server/llm/adapters/.
- Invariants: Zero global window.* state mutations; zero raw innerHTML calls; full feature parity in UI.
- Verification Gate: esbuild production bundle succeeds with zero warnings + Playwright/headless smoke test (boot app, run mock agent turn, verify XSS payload is inert in DOM, save settings) + full node --test suite green.
