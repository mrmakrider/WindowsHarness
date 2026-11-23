# Windows Harness — Frontend Architecture & Modernization Plan (Complete)

> **Status:** Complete. Coordinated with the Gemini-authored blueprint (`gemini.google.com/app/b2413521d1ce58c0`, "Elevating IDE and Agent Runtime" → "Windows Harness — Frontend Architecture & Modernization Plan") and merged with the local audit (`docs/FRONTEND_ARCHITECTURE.md`).
> **Scope:** the `public/` web frontend served by `server/main.js` → `server/app.js`, plus the shared wire-protocol contract in `protocol/` (new).

---

## Table of contents

- **Part I — Current-State Audit**: Executive summary · Delivery & build model · Application shell & DOM layout · Script inventory & load order · State & identity model · Real-time & REST API layer · Rendering pipeline · Styling & theming architecture · Reusable UI primitives · Security & accessibility posture · Pain points & technical debt
- **Part II — Target Architecture & Modernization Requirements**: Target architecture & innovative substrate · Modernization requirements (B, A, R, T, Q, S, I)
- **Part III — Comprehensive Task-Based Execution Plan**: Phased task-based roadmap (Phase 0 → 5) · Risk register & migration safeguards

---

# Part I — Current-State Audit

## 1. Executive summary

The Windows Harness frontend is a **server-rendered, vanilla-JavaScript single-page application**. There is **no framework, no bundler, and no module system**: every feature module is a classic `<script>` tag sharing one global namespace, and the UI is assembled by direct DOM manipulation against a single large `public/index.html` (~184 KB, 3,578 lines).

It is feature-rich and already functions as a local-first agent IDE (agent chat with streaming, tool-call cards, permission gating, browser automation preview, files/git/diffs, terminal via xterm.js, upstream sync, MCP manager, settings with per-provider config, image/video generation, history, skills hub). However, the engineering substrate is legacy, which blocks safe, scalable feature development and causes main-thread contention under high-frequency streaming workloads:

| Dimension | Current State |
|---|---|
| Build / tooling | None. Plain `<script>` tags, `?v=6.x` manual cache-busting query strings |
| Modules | Classic scripts, shared global scope (no ESM, no exports/imports) |
| State | Mutable module-level globals + localStorage/sessionStorage; no store, no FSM, no subscriptions |
| Rendering | Direct DOM + innerHTML templates on the main thread; custom Markdown renderer |
| Real-time | Single text WebSocket (`{type, payload}` JSON); central `handleServerEvent` switch |
| Styling | 10 CSS partials (~200 KB) with custom properties; dark/light/high-contrast body-class themes |
| Tests | Zero frontend tests |
| Accessibility | Good bones (skip link, focus trap, ARIA on dialogs) but inconsistent keyboard/live-region support |

This blueprint preserves the product's local-first feel and feature breadth while replacing the substrate with a high-performance, worker-backed, testable architecture designed specifically for an agent runtime.
## 2. Delivery & build model

- **No bundler / transpiler.** The frontend is served verbatim by Express static middleware: `server/app.js:212` → `express.static(path.join(rootDir, 'public'))`, with `etag:false`, `maxAge:0`, and `Cache-Control: no-cache, no-store, must-revalidate`.
- **No HTML templating / view splitting.** `public/index.html` is a hand-authored monolith containing all layout, panels, tabs, dialogs, and inline SVG. Scripts are loaded in strict order at the bottom of `<body>` (`index.html:3550-3574`).
- **Cache-busting:** manual query strings (`css/themes.css?v=6.0`, `js/core.js?v=6.0`, …).
- **Third-party frontend deps** are vendored into `public/vendor/xterm/` (xterm.js + addon-fit).
- **External fonts:** preconnects to Google Fonts (`Inter`, `JetBrains Mono`).

**Consequence:** every edit risks global-name collisions, load-order regressions, and stale assets — with no compiler, tree-shaker, or automated test suite to catch failures.

## 3. Application shell & DOM layout

`index.html` defines a fixed app skeleton (`<div id="app" class="app-layout">`):

```mermaid
flowchart TB
    APP["app-layout"]
    APP --> HEADER["app-header (title bar)"]
    APP --> SIDE["app-sidebar (nav tabs)"]
    APP --> MAIN["main"]
    MAIN --> PANEL_CHAT["panel-chat (active)"]
    MAIN --> PANEL_HISTORY["panel-history"]
    MAIN --> PANEL_FILES["panel-files"]
    MAIN --> PANEL_TERMINAL["panel-terminal (xterm)"]
    MAIN --> PANEL_DIFFS["panel-diffs"]
    MAIN --> PANEL_PREVIEW["panel-preview (browser)"]
    MAIN --> PANEL_UPSTREAM["panel-upstream"]
    MAIN --> PANEL_DOCTOR["panel-doctor"]
    MAIN --> PANEL_MCP["panel-mcp"]
    MAIN --> PANEL_SKILLS["panel-skills"]
    APP --> FOOTER["statusbar"]
```

- **Sidebar navigation** is data-driven via `data-tab` attributes (`index.html:321-502`); tab switching lives in `public/js/connection.js` (`setupNavigation`).
- **Panels:** each tab is a `<section class="tab-panel" id="panel-{tab}">`; only one can be `.active` at a time.
- **Composer:** in `panel-chat` (`index.html:614-728`) — folder path, conversation-type bar, mode toggle, `#composerInput`, history button.
- **Statusbar:** (`index.html:1722-1743`) engine dot, workspace, model, port (`:38888`).
- **Modals / overlays:** `.modal-overlay`, `.auth-overlay`, `.drawer-overlay`; global Escape handler in `modalManager.js`.
- **Toasts:** rendered into `#toastContainer` (`core.js` `showToast`).
- **Conversation tabs:** background sessions managed by `tabs.js` (`convTabs`, `ensureTab`).
## 4. Script inventory & load order

Load order at the bottom of `index.html` is fragile — later scripts rely on globals created by earlier ones.

| Order | File | Size | Role |
|---|---|---|---|
| 1 | `vendor/xterm/xterm.js` | 515 KB | Terminal emulator |
| 2 | `js/core.js` | 9 KB | Core state globals, toast/confirm/prompt, theme switcher, identity |
| 3 | `js/auth.js` | 6 KB | Auth; wraps `globalThis.fetch` to inject credentials |
| 4 | `js/bootstrap.js` | 1.5 KB | `DOMContentLoaded` orchestrator (~28 `setup*()` calls) |
| 5 | `js/composer.js` | 37 KB | Composer UI, conversation types, message queue, sub-agents |
| 6 | `js/files.js` | 12 KB | Files tree |
| 7 | `js/sysinfo.js` | 25 KB | System info / diagnostics |
| 8 | `js/workspace.js` | 32 KB | Workspace picker, welcome card |
| 9 | `js/history.js` | 52 KB | Conversation history, code-snippet copy |
| 10 | `js/media-library.js` | 6 KB | Generated-media library |
| 11 | `js/browser.js` | 57 KB | Browser automation preview/screencast |
| 12 | `js/liveMode.js` | 12 KB | Live-mode client |
| 13 | `js/agent.js` | 55 KB | Agent chat runtime: `handleServerEvent`, WS send, tool cards, approval/question boxes |
| 14 | `js/app-extra.js` | 44 KB | Upstream sync, doctor, split mode, diff, git header, command palette |
| 15 | `js/settings.js` | 83 KB | Settings modal, provider config, permission modes |
| 16 | `js/diff.js` | 4 KB | Diff rendering |
| 17 | `js/lightbox.js` | 13 KB | Image lightbox |
| 18 | `js/modalManager.js` | 3 KB | Unified modal open/close/Escape |
| 19 | `js/mcp-manager.js` | 15 KB | MCP servers UI + OAuth |
| 20 | `js/rendering.js` | 13 KB | Markdown renderer, link previews |
| 21 | `js/tabs.js` | 19 KB | Conversation tabs |
| 22 | `js/imagegen.js` | 21 KB | Image/video/audio generation UI |

**Current page boot sequence (`bootstrap.js`):** `DOMContentLoaded` → `loadIdentity()` → `setupAuth()` → ~28 `setup*()` registrations → `restoreQueue()` → `connectWebSocket()` → `Promise.allSettled` (settings, history, upstream, git, workspace, context, skills).

## 5. State & identity model

- **Identity** (`core.js`): `loadIdentity()` fetches `/api/identity` → `identityUserId`, then selects the active session ID from per-tab `sessionStorage` (`harness_tab_session_id`), falling back to user-scoped `localStorage`.
- **Key scoping** (`hsScopeKey`): all `localStorage` keys are prefixed `harness_{userId}_...` to isolate OS users.
- **Mutable globals:** `ws`, `currentSettings`, `chatHistory`, `isAgentRunning`; `currentSessionId`, `runningSessionIds` (Set), `allCachedSessions`; agent-run DOM refs (`currentAssistantRow`, `currentBubbleBody`, `currentToolCard`, `currentThinking*`); feature state (`currentViewportWidth/Height`, `messageQueue`).
- **Persistence:** `localStorage`/`sessionStorage` for UI prefs and cached state; server endpoints for durable domain data.

**Consequence:** no single source of truth, no reactive change notifications, synchronous `localStorage` bottlenecks (~5 MB ceiling), and fragile cross-feature hooks on `window.*`.
## 6. Real-time & REST API layer

### WebSocket (primary channel)

- `public/js/connection.js` (`connectWebSocket()`): `ws(s)://host`, fixed 2 s auto-reconnect.
- **Framing:** `{ type, payload }` JSON over a single text socket.
- **Inbound** → single giant `switch` in `handleServerEvent(type, payload)` (`agent.js:1028`):
  - Agent: `agent_text`, `agent_thinking`, `agent_tool_start`, `agent_tool_finish`, `agent_run_finished`, `agent_error`, `cancelled`, `agent_approval_needed`, `agent_question_needed`, `agent_question_auto_continued`, `message_injected`, `context_compacted`, `context_usage`
  - Browser: `browser_frame`, `browser_state_changed`, `browser_console_log`, `browser_viewport_ack`, `browser_tab_switched/opened/closed`
  - Terminal: `term_output` · System: `upstream_update_available`
  - Background sessions: non-current `sessionId` events are diverted into `allCachedSessions`.
- **Outbound:** `ws.send(JSON.stringify({ type, payload }))` for `run_message`/`send`, `cancel_run`, `resolve_approval`, `resolve_question`, `term_input`, `term_restart`, and `browser_*` events.

### REST (secondary channel)

Mounted in `server/app.js` (`/api/*`), consumed via the monkey-patched `fetch` in `auth.js`:

| Prefix | Purpose |
|---|---|
| `/api/identity`, `/api/auth` | User ID, login, tokens |
| `/api/settings` | Settings CRUD, providers, image/video/audio gen config |
| `/api/sessions`, `/api/history` | Conversation sessions and history |
| `/api/workspaces`, `/api/fs`, `/api/files`, `/api/git` | Workspace switching, FS ops, file tree, git status/diff/commit |
| `/api/upstream`, `/api/backup`, `/api/automations` | Upstream sync, backup, scheduler |
| `/api/browser`, `/api/mcp`, `/api/agents` | Browser control, MCP servers + OAuth, agent engine controls |
| `/api/cost`, `/api/skills`, `/api/tools` | Cost ledger, skills hub, tools |
| `/api/artifacts`, `/generated-images`, `/.harness/screenshots` | Static generated assets |
| `/chatbridge`, `/healthz` | Hosted-LLM continuity layer, health check |

## 7. Rendering pipeline

- **Chat streaming:** `agent_text` → `appendAssistantText` → direct `innerHTML`/`insertAdjacentHTML` mutations on the main thread.
- **Markdown:** `rendering.js` (`renderMarkdown(md)`) handles tables (with CSV export), SVG charts (bar/line/pie), images/video, GitHub callouts, task lists, math, code blocks, `<think>` extraction, and link previews.
- **Sanitization:** inconsistent `escapeHtml` usage; rich HTML paths (SVG charts, media, link previews) bypass a unified sanitizer.
- **Interactive cards:** collapsible tool cards (`handleToolStart`/`handleToolFinish`) and blocking cards (`showApprovalBox`, `showQuestionBox`).

## 8. Styling & theming architecture

- **CSS partials** (`index.html:21-31`): `base` → `themes` → `layout` → `chat` → `files` → `browser` → `modals` → `responsive` → `modern` → `media-library` → `xterm`.
- **Design tokens:** CSS custom properties (`--accent`, `--bg-input`, `--border-strong`, `--text-1`, `--radius-xs`) in `themes.css`/`base.css`.
- **Themes:** `dark-theme`, `light-theme`, `high-contrast-theme` body classes (`core.js` `applyTheme`), persisted in `localStorage` (`harness_theme`).
- **Responsive:** sidebar drawer with backdrop (`mobile-open`, `responsive.css`).

## 9. Reusable UI primitives

Current shared helpers are **imperative DOM functions** rather than encapsulated, testable components: Toast (`core.js` `showToast`/`dismissToast`); Confirm/Prompt (`showConfirm`/`showPrompt`); Modal manager (`modalManager.js` `window.ModalManager`); Lightbox (`lightbox.js`); Conversation tabs (`tabs.js` `window.convTabs`); Command palette (`app-extra.js` `openCommandPalette`); Agent/permission mode (`settings.js` `toggleAgentMode`/`cyclePermissionMode`).

## 10. Security & accessibility posture

**Security gaps:** global `fetch` monkey-patch (`auth.js:29`); XSS surface via `innerHTML` interpolation without a single allow-list boundary; secrets written into the DOM by `settings.js`/`imagegen.js`; no CSP / SRI (external Google Fonts + vendored xterm.js).

**Accessibility:** good bones (skip link, modal focus-trap, `aria-modal`/`aria-labelledby`, `role="alert"` on toasts, `aria-selected` on nav tabs) but missing arrow-key nav for `role="tab"`, WCAG AA contrast verification, `prefers-reduced-motion`, `aria-live` stream announcements, and labels on icon-only buttons.

## 11. Pain points & technical debt

1. Global scope & load-order coupling — no import graph, no dead-code elimination.
2. Zero frontend tests — regressions caught only manually.
3. Monolithic `index.html` (184 KB) — slow parse, uncacheable, hard to maintain.
4. Scattered mutable state & race conditions — no single source of truth or run-lifecycle FSM.
5. Main-thread contention — token streaming, Markdown parsing, browser screencasts, and xterm all compete with UI interaction.
6. Inconsistent `innerHTML` sanitization — growing XSS risk as rich rendering expands.
7. Giant `handleServerEvent` switch (`agent.js`) — high merge-conflict and coupling hotspot.
8. No routing / deep-linking — refresh resets view to chat.
9. Manual `?v=` cache-busting — prone to stale assets.
10. Monolithic CSS (~200 KB) — specificity fights and dead rules.
11. No i18n — hardcoded English strings.
12. No performance budgets or lazy loading — xterm.js (515 KB) loads eagerly on every boot.
---

# Part II — Target Architecture & Modernization Requirements

## 12. Target architecture & innovative substrate

Windows Harness is **not** a standard CRUD web app — it is a high-frequency, local-first agent IDE. The target architecture introduces **five foundational upgrades** to eliminate main-thread jank, race conditions, and cross-tab desynchronization:

```mermaid
flowchart TB
    subgraph UI["Main UI Thread (Lit / Preact + Signals)"]
        SHELL["Tiling / Docking Shell & Router"]
        CHAT["Virtualized Chat + Context X-Ray + Approval Cards"]
        PANELS["Lazy Panels: xterm, Browser PiP, Diffs, Timeline DAG, Artifact Sandbox"]
        WIDGETS["Shadow DOM <agent-widget> Runtime"]
    end
    subgraph WORKER["SharedWorker / Web Worker Bus"]
        WS_CTRL["Control WS (Typed JSON + Backoff/Heartbeat)"]
        WS_BIN["Binary Stream Channel (Screencast WebP + xterm Uint8Array)"]
        FSM["Per-Session Finite State Machine"]
        MD_PIPE["Off-Thread Markdown Compiler + Allow-List Sanitizer + Diff Engine"]
        IDB["IndexedDB Append-Only Event Log"]
    end
    subgraph PROTO["Shared Contract (protocol/)"]
        SCHEMAS["Zod / TypeScript Wire Schemas (REST + WS)"]
    end
    UI <-->|"MessagePort (rAF-batched deltas)"| WORKER
    WORKER <-->|"Authenticated HTTP + Multiplexed WS"| SERVER["server/app.js"]
    PROTO -.->|"Validated at compile & runtime"| UI
    PROTO -.->|"Validated at compile & runtime"| SERVER
```

### Key architectural pillars

1. **Off-main-thread worker bus (SharedWorker + Web Worker fallback)** — owns the WebSocket connection(s), JSON parsing, off-thread Markdown/syntax/diff compilation, and background-session routing. Multiple tabs (`convTabs`) share one socket and one synchronized state cache, cutting server overhead and eliminating cross-tab drift.

2. **Per-session Finite State Machine (FSM)** — replaces ad-hoc booleans (`isAgentRunning`) with explicit, guarded states: `idle → streaming → tool_running → awaiting_approval → awaiting_question → compacting → error / cancelled`. Impossible states (e.g. stale approval boxes after cancellation or reconnect) become structurally unrepresentable.

3. **IndexedDB append-only event log** — `localStorage` is restricted strictly to lightweight UI preferences (theme, layout). Sessions, streaming deltas, tool I/O, and checkpoints are persisted in IndexedDB as an append-only log, enabling instant cold-start boot, offline resilience, and zero-latency time-travel scrubbing (I1/I10).

4. **Multiplexed binary transport** — high-bandwidth streams (`browser_frame` as raw WebP/JPEG blobs; `term_output` as `Uint8Array`) are separated from the JSON control channel, so screencast bursts never head-of-line block `agent_approval_needed` or `agent_text`.

5. **Lightweight reactive UI runtime (Lit Web Components + Signals, or Preact + Signals)** — fine-grained signal updates ensure streaming tokens mutate only the active text node without re-rendering message lists. Native Web Component / Shadow DOM support directly enables isolated `<agent-widget>` plugins (I4) while staying well under the 300 KB gzipped JS budget.
## 13. Modernization requirements

### 13.1 Build & tooling (foundation)

| ID | Requirement | Acceptance criteria |
|---|---|---|
| B1 | Vite bundler with dev server & production build | `npm run dev` serves HMR app; `npm run build` emits hashed assets to `public/dist/`; `npm run preview` serves production build |
| B2 | End-to-end ES modules | All `public/js/*` migrated to `public/src/*` ESM (`import/export`); zero load-order globals; `<script type="module">` entry |
| B3 | Content-hash cache-busting | Built assets include `[contenthash]`; all `?v=` strings removed; Express serves `dist/assets/` with immutable long-term cache headers |
| B4 | Managed npm dependencies & lazy chunks | xterm, `@xterm/addon-fit`, sanitizer, parser via npm with version pinning; `public/vendor/` removed; xterm & browser lazy-loaded on demand |
| B5 | Lint, typecheck & format CI gate | ESLint, Prettier, TypeScript (`tsc --noEmit`) across `public/src/` and `protocol/` in CI |

### 13.2 Architecture & code organization

| ID | Requirement | Acceptance criteria |
|---|---|---|
| A1 | Feature-based folder structure | `public/src/` organized by domain (`chat/`, `browser/`, `settings/`, `files/`, `history/`, `terminal/`, `mcp/`, `skills/`, `media/`, `upstream/`, `shared/`, `worker/`) |
| A2 | Central typed store + per-session FSM | Single reactive store with selectors; every session governed by an explicit FSM; zero top-level mutable globals |
| A3 | Composable, typed API client | Single `apiClient` module handling auth headers/refresh, retries, and error-to-toast mapping; global `fetch` monkey-patch removed |
| A4 | Decoupled typed event bus | Replace `handleServerEvent` switch with per-feature `bus.on(event, handler)` subscriptions backed by `protocol/` schemas |
| A5 | Encapsulated component library | Reusable UI primitives (toast, modal, confirm/prompt, lightbox, tool-card, permission-gate, markdown-view, diff-viewer) built as isolated, testable components |
| A6 | Client-side router & deep-linking | Hash/history routes (`#/chat/:sessionId`, `#/browser`, `#/settings/provider/:id`, `#/diff/:path`); back/forward and full refresh preserve view state |
| A7 | SharedWorker / Web Worker bus | Socket management, Markdown/diff compilation, and multi-tab sync execute off the main thread with transparent fallback if SharedWorker is unavailable |
| A8 | Flexible tiling / docking workspace | Layout engine supporting single-pane, split-pane (e.g. Chat + Diff + Terminal), and persisted workspace presets |

### 13.3 Rendering, styling & design system

| ID | Requirement | Acceptance criteria |
|---|---|---|
| R1 | Unified Markdown & rich renderer with strict sanitization | Off-thread compilation + single DOMPurify/allow-list sanitizer; zero unsanitized `innerHTML` anywhere in `public/src/` |
| R2 | Single-source design tokens | All colors/spacing/typography/radii/shadows in `tokens.css` (+ JS mirror); lint rule blocks raw hex values in components |
| R3 | Theme system + custom user themes | `dark`, `light`, `high-contrast` + user-defined token overrides persisted server-side per user |
| R4 | Virtualized chat & rAF-batched streaming | 10,000-message sessions scroll at 60 fps; streaming deltas flush at most once per animation frame |
| R5 | WCAG AA accessibility & reduced motion | `prefers-reduced-motion` honored; AA contrast verified; arrow-key tab navigation; `aria-live="polite"` stream announcements; all icon buttons labeled |
| R6 | i18n-ready string catalog | All UI copy extracted to locale JSON catalogs via `t(key, params)` |
### 13.4 Real-time, storage & transport

| ID | Requirement | Acceptance criteria |
|---|---|---|
| T1 | Resilient control transport | WebSocket with jittered exponential backoff, ping/pong heartbeat, and automatic handler resubscription on reconnect |
| T2 | Shared wire-protocol contract (`protocol/`) | Single TypeScript/Zod schema package defining all WS events and REST DTOs, validated on both server and client |
| T3 | Optimistic UI & queue reconciliation | Outbound messages render immediately with pending state; server acks reconcile IDs; offline queue flushes in order on reconnect |
| T4 | IndexedDB event log & offline tolerance | Sessions, messages, and tool outputs stored in IndexedDB; cold boot renders cached session immediately even if server is temporarily unreachable |
| T5 | Multiplexed binary media/terminal stream | `browser_frame` and `term_output` transmitted as binary frames (WebP/JPEG blobs & `Uint8Array`) without blocking JSON control frames |

### 13.5 Quality & testing

| ID | Requirement | Acceptance criteria |
|---|---|---|
| Q1 | Unit test suite | Vitest suites for FSM, store, worker bus, renderer/sanitizer, API client, and IndexedDB log running in `npm test` |
| Q2 | Component & shadow-mode regression tests | Isolated UI component tests + golden-corpus regression tests running the new Markdown renderer against real `/api/history` exports |
| Q3 | Playwright E2E suite | Flows covering boot, chat stream, tool card, approval diff gate, settings save, browser preview/PiP, history load, split-pane layout, deep-link refresh |
| Q4 | Automated accessibility checks | `@axe-core/playwright` assertions on all core panels + keyboard-only navigation smoke test |
| Q5 | Performance & bundle budgets | Initial JS bundle < 300 KB gzipped (xterm & browser lazy-loaded); Lighthouse CI accessibility ≥ 90, performance ≥ 75 |
| Q6 | Coverage gate | ≥ 80% statement coverage enforced on all new modules in `public/src/` and `protocol/` |

### 13.6 Security

| ID | Requirement | Acceptance criteria |
|---|---|---|
| S1 | Content-Security-Policy (CSP) | Strict CSP header (`default-src 'self'`, explicit font origins, `object-src 'none'`, zero inline event handlers in production) |
| S2 | Uniform XSS sanitization & tests | Single allow-list sanitizer for all rich content + automated XSS payload test suite proving script/SVG/event-handler neutralization |
| S3 | Zero-DOM secret handling | Provider keys never populated into DOM values by default; explicit reveal toggle with 15 s auto-hide; keys transmitted only over authenticated `/api/settings` |
| S4 | Subresource Integrity (SRI) | All external assets carry SRI hashes (or are self-hosted into `dist/`) |
| S5 | Sandboxed execution for live artifacts | Generated HTML/SVG/JS previews render exclusively inside `<iframe sandbox="allow-scripts">` with a strict postMessage bridge |

### 13.7 Innovation features (north-star product capabilities)

| ID | Feature | Description & value |
|---|---|---|
| I1 | Live streaming run timeline | Per-run visual timeline (steps, tools, tokens, cost, file changes) synced to the IndexedDB event log; click to scrub to any checkpoint |
| I2 | Multi-run / multi-agent dashboard | Side-by-side sub-agent monitor with unified event stream, per-agent FSM status badges, and quick intervention controls |
| I3 | Command Palette 2.0 | Fuzzy, keyboard-first palette (Ctrl/Cmd+K) with extensible action registry covering tabs, sessions, settings, tools, git actions, skills |
| I4 | Reusable `<agent-widget>` runtime | Embeddable Shadow DOM Web Components for skills, tools, saved prompts, and live reports with typed host messaging |
| I5 | Session analytics & cost inspector | Inline token/cost breakdown charts backed by `/api/cost` with budget alerts and CSV export |
| I6 | Collaborative / live sessions | Shared read/follow session views via existing WS + identity model with live cursor/focus presence |
| I7 | Local skills & theme gallery | Curated local UI over `/api/skills` and theme packs for 1-click install, preview, configuration |
| I8 | Offline-capable PWA shell | Service worker caching static shell assets; seamless reconnect banner when local server restarts |
| I9 | Tiling / docking workspace & browser PiP | Resizable split panes (e.g. Chat + Live Diff + Terminal) plus floating Picture-in-Picture mini-window for browser automation (`panel-preview`) |
| I10 | Git-style conversation branching (DAG) | Fork any past message or tool checkpoint into a parallel branch — optionally paired with `/api/git` stash/worktree — to compare prompts/models safely |
| I11 | Context window X-ray & pruning | Segmented token visualizer over `context_usage` (System, MCP Tools, Files, Tool Outputs, Chat) with manual pin/evict controls prior to `context_compacted` |
| I12 | Inline approval diffs & scoped policies | Enhanced `agent_approval_needed` cards showing inline file diffs, shell command risk badges, and 1-click session allow-rules (e.g. "Allow npm test this session") |
| I13 | Sandboxed live artifact drawer | Auto-detects runnable HTML/SVG/Mermaid/JS code blocks and opens an isolated `<iframe sandbox="allow-scripts">` preview drawer with captured console output |
| I14 | Reproducible session trace export | One-click export (`.harness.json` or standalone HTML report) bundling timeline, tool I/O, diffs, and `/api/cost` ledger for debugging or handoff |
---

# Part III — Comprehensive Task-Based Execution Plan

## 14. Phased task-based roadmap

Each phase is structured with explicit **Prerequisites**, **Tasks** (mapped to Requirement IDs), **Target Paths**, and **Exit Criteria**.

### Phase 0 — Foundation, bundler & immediate lazy-loading (no UX change)

**Goal:** replace raw `<script>` loading with Vite + TypeScript/ESM, eliminate manual `?v=` cache-busting, and immediately lazy-load heavy assets (xterm.js, browser.js) while keeping existing behavior 100% intact. **Prerequisites: none.**

- [ ] **T0.1 — Initialize Vite & TypeScript workspace (B1, B5).** Add `vite`, `typescript`, `vitest`, `eslint`, `prettier` to devDependencies. Create `vite.config.ts` (root `public/`, build output `public/dist/`, dev proxy to Express :38888 for `/api/*` and WS). Add npm scripts: `dev:ui`, `build:ui`, `preview:ui`, `lint:ui`, `typecheck:ui`.
- [ ] **T0.2 — Express static & cache-header integration (B1, B3).** Update `server/app.js:212` to serve `public/dist/` in production with `Cache-Control: public, max-age=31536000, immutable` for hashed `/assets/*` and `no-cache` for `index.html`. Remove all `?v=6.x` query strings.
- [ ] **T0.3 — Migrate vendored deps to npm & lazy-load heavy modules (B4, Q5).** Install `@xterm/xterm` and `@xterm/addon-fit` via npm; delete `public/vendor/xterm/`. Wrap terminal init and browser preview (`js/browser.js`) behind `dynamic import()` triggered only when `panel-terminal`/`panel-preview` activates.
- [ ] **T0.4 — Convert legacy scripts to ESM scaffold (B2).** Move `public/js/*.js` into `public/src/legacy/` with explicit imports/exports and a single `public/src/main.ts` entry (`<script type="module">`). Verify zero implicit load-order dependencies remain.
- [ ] **T0.5 — Wire CI checks (B5).** Add lint, typecheck, and `npm run build:ui` steps to CI.

**Phase 0 exit criteria:** `npm run dev:ui`, `build:ui`, `preview:ui` all succeed cleanly; existing UI behaves identically; initial JS payload drops by > 500 KB (xterm no longer loaded eagerly).

### Phase 0.5 — Wire-protocol contract freeze

**Goal:** establish a single source of truth for all WebSocket and REST payloads before rewriting state or transport layers. **Prerequisites:** Phase 0 complete.

- [ ] **T0.5.1 — Create shared `protocol/` package (T2).** Define Zod + TypeScript schemas for all inbound/outbound WS events (`agent_*`, `browser_*`, `term_*`, `upstream_*`, `context_*`) and DTO schemas for all `/api/*` endpoints (`/api/identity`, `/api/settings`, `/api/sessions`, `/api/history`, `/api/git`, `/api/cost`, `/api/mcp`, `/api/skills`, etc.).
- [ ] **T0.5.2 — Define binary frame header spec (T5).** Compact binary framing header: 1-byte channel ID (`0x01` browser WebP frame, `0x02` terminal `Uint8Array`) + 4-byte session/tab ID + payload.
- [ ] **T0.5.3 — Add contract validation tests (T2, Q1).** Vitest contract tests validating sample server payloads against `protocol/` schemas; optional dev-mode runtime schema validation wired into `server/` and `public/src/`.

**Phase 0.5 exit criteria:** 100% of current WS message types and REST endpoints are typed in `protocol/`; both `server/` and `public/src/` import types from `protocol/` with zero TypeScript errors.

### Phase 1 — Core substrate (worker bus, FSM store, API client, IndexedDB)

**Goal:** replace mutable globals, `auth.js` fetch monkey-patching, and the giant `handleServerEvent` switch with the new worker-backed reactive substrate. **Prerequisites:** Phase 0.5 complete.

- [ ] **T1.1 — Build composable typed API client (A3).** `public/src/shared/apiClient.ts` with auth token injection, 401 refresh handling, typed methods per `/api/*` prefix, centralized error normalization. Delete the global `globalThis.fetch` wrapper (`auth.js:29`).
- [ ] **T1.2 — Implement IndexedDB append-only event log (T4).** `public/src/worker/eventLogDb.ts` (sessions, events, checkpoints object stores; user-scoped by `identityUserId`). Restrict localStorage strictly to UI preferences.
- [ ] **T1.3 — Build SharedWorker / Web Worker transport bus (A4, A7, T1, T5).** `public/src/worker/transport.worker.ts` with SharedWorker entry + dedicated Web Worker fallback. Control WS with jittered exponential backoff, ping/pong heartbeat, resubscription. Multiplexed binary channel for `browser_frame`/`term_output`. Typed pub/sub event bus (`bus.on(...)`) bridged to main thread via MessagePort with rAF delta batching.
- [ ] **T1.4 — Implement central reactive store & per-session FSM (A2, T3).** `public/src/shared/store.ts` (Signals-based reactive store) + `public/src/chat/sessionFsm.ts` (`idle`, `streaming`, `tool_running`, `awaiting_approval`, `awaiting_question`, `compacting`, `error`, `cancelled`). Optimistic outbound message queue with server-ack reconciliation and offline flush.
- [ ] **T1.5 — Migrate core vertical slice (A1, A2, A3, A4).** Migrate `core.js`, `connection.js`, `agent.js` dispatch, and `settings.js` load/save to the new store, API client, and event bus. Delete migrated globals (`ws`, `currentSettings`, `isAgentRunning`, `allCachedSessions`).
- [ ] **T1.6 — Unit tests for core substrate (Q1, Q6).** Vitest suites for `sessionFsm`, `apiClient`, `eventLogDb`, `transport.worker` reconnect/queue (≥ 80% statement coverage).

**Phase 1 exit criteria:** chat send/stream, cancellation, and settings load/save run end-to-end through `apiClient`, `transport.worker`, `sessionFsm`, and IndexedDB; two browser tabs share a single WebSocket and stay synchronized; unit tests pass with ≥ 80% coverage.

**Status (committed, additive):** the Phase 1 substrate now exists as pure, tested modules — `protocol/` (contract + binary frames), `SessionFsm`, `apiClient`, `eventBus` + `transport`, `eventLogDb` (+ memory/IndexedDB backends), `workerCore` + `bridge` + `transport.worker`, and a `substrate` composition facade behind feature flags. What remains is the **behavioral cutover**: wiring these into the live classic UI slice-by-slice under flags, verified by running the app.

Cutover checklist (runtime-verified):
- [x] **T1.5a** bootstrap: load `substrate`; create worker bridge; respect feature flags (verified in-browser: flag `harness.migration.worker=1` loads `window.__harnessSubstrate__` without disturbing legacy globals; `/protocol` mount added so the ESM graph resolves).
- [x] **T1.5b** connection: route WS through `transport`/bridge, keep legacy fallback (verified in-browser: flag on routes the app's `ws` through a WebSocket-compatible shim spanning the worker bridge; `readyState=1`, engine online, stable >30s). Requires the worker `type:'module'`, a worker-ready handshake, and heartbeat opt-in (the gateway has no ping/pong protocol). **Investigation note:** an earlier hypothesis of a double bootstrap was disproven — every script loads exactly once, there is a single `connectWebSocket()` call site, and the duplicated console entries are a browser-console capture artifact (even pure DOM warnings appear twice). Default (flag-off) path verified clean.
- [x] **T1.5c** agent: drive per-session `SessionFsm` and consume bus events (verified in-browser: `substrate.observe` maps engine events to FSM transitions per-session; `run_started→streaming`, `agent_tool_start→tool_running`, terminal/illegal transitions ignored; wired into both connection message paths behind the flag).
- [x] **T1.5d** auth: `apiClient` now drives the auth flow (me/login/logout) when the flag is on, with cookie/CSRF parity, 401-one-retry + `onUnauthorized`. Verified live: `apiClient` returns the signed-in identity over real HTTP (`/api/auth/me → user`, bad-login → 401 `ApiError`, `/api/sessions → login_required`). The global `fetch` interceptor is retained as a defense-in-depth fallback; fully removing the patch is deferred to the Phase 2 module migrations (every caller must route through `apiClient` first).
- [x] **T1.5e** persistence: `substrate.observe` now appends every inbound event and creates session records on `start_run`/`session_started` via the `EventLogDb` (IndexedDB under the flag). Verified live in-browser: `harness_event_log` has events/sessions/checkpoints stores; `recordEvent` and observe-driven writes persist across reload (auto-increment id pagination).
### Phase 2 — Component library & off-thread sanitized rendering

**Goal:** break up `index.html` (3,578 lines) and `rendering.js` into encapsulated, testable components with a strict single-boundary sanitizer. **Prerequisites:** Phase 1 complete.

- [ ] **T2.1 — Select & configure lightweight UI component runtime (A5).** Standardize on Lit + Signals (or Preact + Signals) for all new UI components and `<agent-widget>` compatibility.
- [ ] **T2.2 — Build off-thread Markdown & rich renderer + sanitizer (R1, S2).** Move Markdown parsing, syntax highlighting, `<think>` extraction, GitHub callouts, math, and table/CSV parsing into the worker (`public/src/worker/markdown.worker.ts`). Enforce a single DOMPurify allow-list pass before HTML reaches the DOM. Add automated XSS payload neutralization tests (`<script>`, `onerror`, malicious SVG, `javascript:` links).
- [ ] **T2.3 — Shadow-mode renderer regression testing (Q2).** Vitest golden-corpus runner using real exported sessions from `/api/history` (tables, math, SVG charts, `<think>` blocks, code blocks) to verify visual/structural parity before swapping out `rendering.js`.
- [ ] **T2.4 — Extract core UI primitive components (A5, Q2).** Isolated, tested components in `public/src/shared/components/`: `ToastHost`, `ModalDialog` (focus-trap & Escape stack), `ConfirmPromptDialog`, `ImageLightbox`, `ToolCallCard`, `PermissionGateCard`, `QuestionCard`, `DiffViewer`, `MarkdownView`.
- [ ] **T2.5 — Decompose monolithic index.html (A1, A5).** Extract panel templates (chat, history, files, terminal, diffs, preview, upstream, doctor, mcp, skills, settings) into lazy-loaded feature modules under `public/src/<feature>/`. Reduce `public/index.html` to a minimal < 5 KB app-shell bootstrapper.
- [ ] **T2.6 — Zero-DOM secret handling in Settings (S3).** Refactor `settings/` and `media/` provider key inputs so keys are masked server-side (`REDACTED_SECRET`), never pre-populated into DOM attributes, and use an explicit reveal button with a 15-second auto-hide timer.

**Phase 2 exit criteria:** zero raw unsanitized `innerHTML` calls remain in `public/src/`; `index.html` is < 5 KB; all extracted components pass isolated tests with ≥ 80% coverage.

### Phase 3 — Routing, virtualization, design system & accessibility

**Goal:** deliver deep-linking, 60 fps long-session scrolling, a tokenized theme system, i18n readiness, and WCAG AA accessibility. **Prerequisites:** Phase 2 complete.

- [ ] **T3.1 — Implement client-side router (A6).** `public/src/shared/router.ts` supporting `#/chat/:sessionId`, `#/browser`, `#/files/:path`, `#/diffs`, `#/terminal`, `#/settings/:section`, `#/mcp`, `#/skills`. Sync active tab/session with URL hash; back/forward and hard refresh restore exact state.
- [ ] **T3.2 — Virtualized chat list & rAF delta flushing (R4).** Dynamic-height virtual scrolling for chat message lists with sticky-bottom auto-scroll (pausing when user scrolls up). Benchmark with a synthetic 10,000-message session: 60 fps, < 16 ms frame times during active streaming.
- [ ] **T3.3 — Design-token consolidation & custom themes (R2, R3).** Consolidate 10 legacy CSS partials into `public/src/styles/tokens.css` + scoped component styles. Add lint rule forbidding raw hex/rgb outside `tokens.css`. Add custom user-theme token editor persisted to `/api/settings`.
- [ ] **T3.4 — Accessibility hardening (R5).** Roving-tabindex arrow-key navigation on sidebar `role="tab"` list; `aria-live="polite"` status announcer for streaming completion, tool calls, approval prompts; WCAG AA contrast audit across dark/light/high-contrast; honor `prefers-reduced-motion`; label all icon-only buttons.
- [ ] **T3.5 — i18n string extraction (R6).** `public/src/shared/i18n.ts` (`t(key, params)`) + `locales/en.json`; extract all hardcoded UI strings.

**Phase 3 exit criteria:** deep-link refresh works for every tab/session; 10k-message chat scrolls at 60 fps; zero axe-core critical/serious violations on all primary views.

### Phase 4 — Quality, security hardening & performance budgets

**Goal:** lock down security headers, enforce bundle/Lighthouse budgets, and establish automated Playwright E2E coverage before building net-new features. **Prerequisites:** Phase 3 complete.

- [ ] **T4.1 — Enforce CSP & SRI (S1, S4).** Express security middleware in `server/app.js` with strict CSP (`default-src 'self'`, explicit font sources or self-hosted Inter/JetBrains Mono, `frame-src 'self' blob:`, `object-src 'none'`). Remove remaining inline `<script>`/`onclick=` handlers; add SRI hashes to external assets.
- [ ] **T4.2 — Playwright E2E test suite (Q3, Q4).** `tests/e2e/` covering: cold boot & identity/auth; chat send + streaming render; tool card expand/collapse; approval gate accept/reject + question card; settings provider save + secret masking; browser preview tab + terminal lazy load; history load + deep-link refresh; `@axe-core/playwright` sweep + keyboard-only navigation smoke test.
- [ ] **T4.3 — Performance & coverage gates in CI (Q5, Q6).** Bundle-size check (`dist/` initial JS < 300 KB gzipped); Lighthouse CI job (accessibility ≥ 90, performance ≥ 75); enforce ≥ 80% Vitest statement coverage on `public/src/` and `protocol/`.

**Phase 4 exit criteria:** full Playwright E2E + axe-core suite passes in CI; CSP reports zero violations during full E2E run; bundle/coverage/Lighthouse gates active and green.
### Phase 5 — Innovation features (I1–I14)

**Goal:** ship high-leverage agent IDE capabilities on top of the modernized substrate, ordered by user impact and dependency flow. **Prerequisites:** Phase 4 complete.

**Wave 5A — Core agent productivity (highest priority):**

- [ ] **T5.1 — Tiling / docking workspace & browser PiP (A8, I9).** Resizable split-pane layout manager (Chat + Diff + Terminal presets, drag-to-resize dividers, saved per user). Floating, draggable Picture-in-Picture mini-view for `panel-preview` so users can watch browser automation while editing/chatting.
- [ ] **T5.2 — Inline approval diffs & scoped session policies (I12).** Enhance `PermissionGateCard` to render inline unified/split mini-diffs for file mutations and parsed risk badges for shell commands. One-click session policy buttons ("Allow npm test this session", "Auto-approve writes in public/src/") synced to the agent engine.
- [ ] **T5.3 — Command Palette 2.0 (I3).** Fuzzy, keyboard-first palette (Ctrl/Cmd+K) backed by an extensible `CommandRegistry` where every feature module registers actions, navigation targets, tools, and settings.
- [ ] **T5.4 — Context window X-ray & pruning (I11).** Interactive segmented token meter over `context_usage` (System, MCP Tools, Files, Tool Outputs, Chat). Message-level **Pin** and **Evict/Collapse** actions so users can trim noisy tool outputs before triggering `context_compacted`.

**Wave 5B — Observability, branching & live previews:**

- [ ] **T5.5 — Live streaming run timeline & git-style branching (I1, I10).** Visual timeline sidebar synced to the IndexedDB event log showing steps, tools, token spikes, cost, and file touches. Extend linear timeline into a DAG (branch tree): click any past checkpoint to fork the conversation (optional `/api/git` stash/worktree creation) and compare parallel runs.
- [ ] **T5.6 — Sandboxed live artifact drawer (I13, S5).** Detect runnable HTML/SVG/Mermaid/JS blocks in `MarkdownView`; "Open Live Preview" drawer rendered inside `<iframe sandbox="allow-scripts">` with a strict postMessage bridge capturing runtime errors and console logs.
- [ ] **T5.7 — Session analytics, cost inspector & trace export (I5, I14).** Inline token/cost charts from `/api/cost` with per-model breakdown and CSV export. One-click Export Session Trace (`.harness.json` + standalone HTML viewer) bundling timeline, tool I/O, diffs, and cost ledger.

**Wave 5C — Multi-agent, extensibility & collaboration:**

- [ ] **T5.8 — Multi-run / multi-agent dashboard (I2).** Split-grid sub-agent monitor displaying live FSM states, shared event log, and direct pause/cancel/inject controls per sub-agent.
- [ ] **T5.9 — Reusable `<agent-widget>` runtime & local gallery (I4, I7).** Define the `<agent-widget>` Shadow DOM Web Component host API for embeddable skills, saved prompts, and live dashboards. Local gallery UI over `/api/skills` and theme packs for browsing, previewing, installing.
- [ ] **T5.10 — Collaborative live sessions & offline PWA shell (I6, I8).** Multi-viewer session presence (active viewers, follow-mode, cursor/selection indicators) over the existing WS + identity layer. Web App Manifest + Service Worker precaching the static shell so Windows Harness installs cleanly and gracefully recovers from local server restarts.

**Phase 5 exit criteria:** each feature ships behind a clean feature flag with unit tests, Playwright E2E coverage, and zero regression on Phase 4 performance/security gates.

## 15. Risk register & migration safeguards

| Risk | Impact | Mitigation / safeguard |
|---|---|---|
| Big-bang rewrite stalls feature delivery | High | **Strangler-fig migration:** Phase 0 keeps all legacy scripts working inside Vite; Phases 1–2 migrate one feature slice at a time while the app remains shippable every commit |
| WS/REST payload drift between `server/` and `public/src/` | High | Phase 0.5 freezes `protocol/` Zod schemas first; dev-mode runtime validation flags mismatches immediately |
| Markdown rendering regressions on complex agent output | Medium | Shadow-mode golden-corpus tests (T2.3) run the new off-thread renderer against real `/api/history` transcripts before retiring `rendering.js` |
| SharedWorker unsupported in some embedded/mobile browsers | Medium | `transport.worker.ts` auto-detects `typeof SharedWorker !== 'undefined'` and transparently falls back to a dedicated Web Worker using the identical MessagePort interface |
| CSP breaks rich charts or live previews | Medium | SVG charts render via sanitized DOM/Canvas; runnable HTML/JS artifacts are strictly isolated inside `<iframe sandbox="allow-scripts">` (S5), keeping the main shell CSP locked down |
| Bundle bloat from new innovation features | Medium | Every Phase 5 surface (Timeline DAG, Cost Charts, Artifact Drawer, Gallery) is code-split via `dynamic import()` and guarded by the < 300 KB gzipped CI budget (Q5) |

---

*End of plan. Part I audit compiled from the codebase; Parts II–III coordinated with the Gemini blueprint at `gemini.google.com/app/b2413521d1ce58c0`, task-based execution plan T0.1–T5.10.*
