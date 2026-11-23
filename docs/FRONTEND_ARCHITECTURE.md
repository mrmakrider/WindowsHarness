# Windows Harness — Frontend Architecture & Modernization Blueprint

> Status: **current-state audit** (grounded in the code, with file/line references) + **modernization requirements**.
> Scope: the `public/` web frontend (the UI served by `server/main.js` → `server/app.js`).

---

## Table of contents

1. [Executive summary](#1-executive-summary)
2. [Delivery & build model](#2-delivery--build-model)
3. [Application shell & DOM layout](#3-application-shell--dom-layout)
4. [Script inventory & load order](#4-script-inventory--load-order)
5. [State & identity model](#5-state--identity-model)
6. [Real-time & REST API layer](#6-real-time--rest-api-layer)
7. [Rendering pipeline](#7-rendering-pipeline)
8. [Styling & theming architecture](#8-styling--theming-architecture)
9. [Reusable UI primitives](#9-reusable-ui-primitives)
10. [Security & accessibility posture](#10-security--accessibility-posture)
11. [Pain points & technical debt](#11-pain-points--technical-debt)
12. [Modernization requirements](#12-modernization-requirements)
13. [Phased roadmap](#13-phased-roadmap)

---

## 1. Executive summary

The Windows Harness frontend is a **server-rendered, vanilla-JavaScript single-page application**. There is **no framework, no bundler, and no module system**: every feature module is a classic `<script>` tag sharing one global namespace, and the UI is assembled by direct DOM manipulation against a single large `public/index.html` (~184 KB, 3,578 lines).

It is feature-rich and already does a lot (agent chat with streaming, tool-call cards, permission gating, browser automation preview, files/git/diffs, terminal via xterm.js, upstream sync, MCP manager, settings with per-provider config, image/video generation, history, skills hub). But the **engineering substrate is legacy**, and that is exactly what blocks safe, scalable feature work:

| Dimension | Current state |
|---|---|
| Build/tooling | None. Plain script tags, `?v=6.x` cache-busting query strings |
| Modules | Classical scripts, shared global scope (no ESM, no exports/imports) |
| State | Mutable module-level globals + `localStorage`/`sessionStorage`; no store, no subscriptions |
| Rendering | Direct DOM + `innerHTML` templates; a custom Markdown renderer |
| Real-time | One WebSocket; `{type, payload}` JSON, a central `handleServerEvent` switch |
| Styling | CSS partials with custom properties; dark/light/high-contrast body-class themes |
| Tests | **Zero** frontend tests |
| Accessibility | Good bones (skip link, focus trap, ARIA on dialogs) but inconsistent |

The modernization requirements (§12) are written to preserve the product's breadth while replacing the substrate with a maintainable, testable, extensible foundation.
---

## 2. Delivery & build model

- **No bundler / transpiler.** The frontend is served verbatim by Express static middleware:
  - `server/app.js:212` → `express.static(path.join(rootDir, 'public'))`, with `etag:false`, `maxAge:0`, and `Cache-Control: no-cache, no-store, must-revalidate`.
- **No HTML templating / server-side render of views.** `public/index.html` is a hand-authored monolith containing all layout, panels, tabs, dialogs, and inline SVG. Scripts are loaded in order at the bottom of `<body>` (`index.html:3550-3574`).
- **Cache-busting** is manual via query strings (`css/themes.css?v=6.0`, `js/core.js?v=6.0`, …).
- **Third-party frontend deps** are vendored into `public/vendor/xterm/` (xterm.js + addon-fit).
- **Shared global font/asset preconnects** load from Google Fonts (`Inter`, `JetBrains Mono`).

**Consequence:** every change to any script risks global-name collisions, ordering bugs, and invisible breakage — there is no compiler, tree-shaker, or test to catch it.

---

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

- **Sidebar navigation** is data-driven by `data-tab` attributes (`index.html:321-502`). Tab switching logic lives in `public/js/connection.js` (`setupNavigation`).
- Each tab is a `<section class="tab-panel" id="panel-{tab}">`; exactly one is `active`.
- **Composer** (agent input) is in `panel-chat` (`index.html:614-728`): folder path, conversation-type bar, mode toggle, main textarea `#composerInput`, history button.
- **Statusbar** (`index.html:1722-1743`) shows engine dot, workspace, model, port (`:38888`).
- **Modals/overlays** use `.modal-overlay`, `.auth-overlay`, `.drawer-overlay`; a **global Escape handler** in `modalManager.js` closes the topmost overlay.
- **Toasts** render into `#toastContainer` (`core.js` `showToast`).
- **Per-tab conversation tabs** (background sessions) are managed by `tabs.js` (`convTabs`, `ensureTab`).
---

## 4. Script inventory & load order

Load order (bottom of `index.html`) matters — later scripts depend on globals from earlier ones. No ESM; everything shares the global scope.

| Order | File | Size | Role |
|---|---|---|---|
| 1 | `vendor/xterm/xterm.js` | 515 KB | Terminal emulator |
| 2 | `js/core.js` | 9 KB | Core state globals, toast/confirm/prompt, theme switcher, identity |
| 3 | `js/auth.js` | 6 KB | Auth; **wraps `globalThis.fetch`** to inject credentials |
| 4 | `js/bootstrap.js` | 1.5 KB | `DOMContentLoaded` orchestrator (~28 `setup*()` calls) |
| 5 | `js/composer.js` | 37 KB | Composer UI, conversation types, message queue, sub-agents |
| 6 | `js/files.js` | 12 KB | Files tree |
| 7 | `js/sysinfo.js` | 25 KB | System info / diagnostics |
| 8 | `js/workspace.js` | 32 KB | Workspace picker, welcome card |
| 9 | `js/history.js` | 52 KB | Conversation history, code-snippet copy |
| 10 | `js/media-library.js` | 6 KB | Generated-media library |
| 11 | `js/browser.js` | 57 KB | Browser automation preview/screencast |
| 12 | `js/liveMode.js` | 12 KB | Live-mode client |
| 13 | `js/agent.js` | 55 KB | **Agent chat runtime**: `handleServerEvent`, WS send, tool cards, approval/question boxes |
| 14 | `js/app-extra.js` | 44 KB | Additional app wiring (upstream sync, doctor, split mode, diff, git header) |
| 15 | `js/settings.js` | 83 KB | Settings modal, provider config, permission modes |
| 16 | `js/diff.js` | 4 KB | Diff rendering |
| 17 | `js/lightbox.js` | 13 KB | Image lightbox |
| 18 | `js/modalManager.js` | 3 KB | Unified modal open/close/Escape |
| 19 | `js/mcp-manager.js` | 15 KB | MCP servers UI + OAuth |
| 20 | `js/rendering.js` | 13 KB | Markdown renderer, link previews |
| 21 | `js/tabs.js` | 19 KB | Conversation tabs |
| 22 | `js/imagegen.js` | 21 KB | Image/video/audio generation UI |

### How a page boots (`bootstrap.js`)

```mermaid
flowchart LR
    DOM["DOMContentLoaded"] --> ID["loadIdentity()"]
    ID --> AUTH["setupAuth()"]
    AUTH --> INIT["~28 setup*() registrations"]
    INIT --> Q["restoreQueue()"]
    Q --> WS["connectWebSocket()"]
    WS --> LOAD["Promise.allSettled: loadSettings, loadHistory, upstream, git, workspace, context, skills"]
```

---

## 5. State & identity model

- **Identity** (`core.js`): `loadIdentity()` fetches `/api/identity` → `identityUserId`, then decides the active session id from per-tab `sessionStorage` (`harness_tab_session_id`) falling back to user-scoped `localStorage`.
- **Key scoping** (`core.js` `hsScopeKey`): all `localStorage` keys are prefixed `harness_{userId}_…` to keep two OS users isolated.
- **Global state variables** live at module scope and are mutated from anywhere:
  - `ws` (socket), `currentSettings`, `chatHistory`, `isAgentRunning`
  - `currentSessionId`, `runningSessionIds` (Set), `allCachedSessions`
  - Agent-run DOM refs: `currentAssistantRow`, `currentBubbleBody`, `currentToolCard`, `currentThinking*`, …
  - Feature state: browser viewport (`currentViewportWidth/Height`), queue (`messageQueue`), etc.
- **Persistence**: `localStorage`/`sessionStorage` for UI prefs; server endpoints for durable domain data (sessions, settings, history).

**Consequence:** there is no single source of truth, no change notification, and UI components read state ad-hoc. Cross-feature coordination relies on global functions (e.g. `applyContextUsageUpdate`, `convTabs.updateBackgroundText`) and on `window.*` hooks.
---

## 6. Real-time & REST API layer

### WebSocket (primary channel)

- `public/js/connection.js` `connectWebSocket()`: `ws(s)://host`, auto-reconnect every 2 s.
- Message framing: `{ type, payload }`.
- **Inbound** → single dispatcher `handleServerEvent(type, payload)` in `agent.js:1028`, a giant `switch`; routes by event `type`:
  - agent: `agent_text`, `agent_thinking`, `agent_tool_start`, `agent_tool_finish`, `agent_run_finished`, `agent_error`, `cancelled`, `agent_approval_needed`, `agent_question_needed`, `agent_question_auto_continued`, `message_injected`, `context_compacted`, `context_usage`
  - browser: `browser_frame`, `browser_state_changed`, `browser_console_log`, `browser_viewport_ack`, `browser_tab_switched/opened/closed`
  - terminal: `term_output`
  - system: `upstream_update_available`
  - Background-session handling: events tagged with a non-current `sessionId` are diverted to cached background conversations (`allCachedSessions`).
- **Outbound** — `ws.send(JSON.stringify({ type, payload }))`:
  - agent: `run_message`/`send` (composer), `cancel_run`, `resolve_approval`, `resolve_question`
  - terminal: `term_input`, `term_restart`
  - browser: `browser_mouse_event`, `browser_key_event`, `browser_paste`, `browser_stop_screencast`, `browser_set_viewport`

### REST (secondary channel, for non-streaming data)

Mounted in `server/app.js` (`/api/*`), consumed by the frontend via the wrapped `fetch` (`auth.js`):

| Prefix | Purpose |
|---|---|
| `/api/identity` | user id |
| `/api/auth` | login / tokens |
| `/api/settings` | settings CRUD, providers, image/video/audio gen config |
| `/api/sessions` | conversation sessions (list/save) |
| `/api/history` | history |
| `/api/workspaces` | workspace switching |
| `/api/fs` | file system ops |
| `/api/git` | git status/diff/commit |
| `/api/files` | file tree |
| `/api/upstream` | upstream sync status/trigger |
| `/api/browser` | browser control + preview/screenshot |
| `/api/mcp` | MCP servers + OAuth |
| `/api/agents` | agent engine controls |
| `/api/cost` | cost ledger |
| `/api/skills`, `/api/tools` | skills hub, tools |
| `/api/automations`, `/api/backup` | scheduler, backup |
| `/api/artifacts`, `/generated-images`, `/.harness/screenshots` | static generated assets |
| `/chatbridge` | hosted-LLM continuity layer |
| `/healthz` | health |

---

## 7. Rendering pipeline

- **Chat messages**: server stream events (`agent_text`) → `appendAssistantText` → per-bubble DOM updates via `innerHTML`/`insertAdjacentHTML`, with progressive streaming deltas.
- **Markdown**: `rendering.js` `renderMarkdown(md)` converts to HTML — supports tables (with CSV export), SVG charts (bar/line/pie), images/video, GitHub callouts, task lists, math, code blocks, `<think>` extraction, and link previews.
- **Sanitization**: user/agent content is passed through `escapeHtml` in many (not all) code paths before injection.
- **Tool calls**: `agent_tool_start`/`agent_tool_finish` render collapsible tool cards (`handleToolStart`/`handleToolFinish`).
- **Approval / question**: `showApprovalBox`, `showQuestionBox` render blocking interactive cards wired to `resolve_approval`/`resolve_question`.

---

## 8. Styling & theming architecture

- **CSS partials** loaded in cascade order (`index.html:21-31`): `base` → `themes` → `layout` → `chat` → `files` → `browser` → `modals` → `responsive` → `modern` → `media-library` → `xterm`.
- **Design tokens**: CSS custom properties (e.g. `--accent`, `--bg-input`, `--border-strong`, `--text-1`, `--radius-xs`) defined in `themes.css` / `base.css`.
- **Themes**: `dark-theme`, `light-theme`, `high-contrast-theme` are body classes (`core.js` `applyTheme`), persisted to `localStorage` (`harness_theme`).
- **Responsive/mobile**: a sidebar drawer with backdrop; `mobile-open` class; `responsive.css`.

---

## 9. Reusable UI primitives

A small set of shared UI helpers exists, but is **not** a component system:

| Primitive | Location | API |
|---|---|---|
| Toast | `core.js` | `showToast(message, type, duration)`, `dismissToast` |
| Confirm dialog | `core.js` | `showConfirm(message, opts)` → Promise<boolean> |
| Prompt dialog | `core.js` | `showPrompt(message, opts)` → Promise<string\|null> |
| Modal manager | `modalManager.js` | `window.ModalManager`: `registerModal/openModal/closeTopModal/closeAllModals` |
| Lightbox | `lightbox.js` | `openImageLightbox` / `closeImageLightbox` (Escape-aware) |
| Conversation tabs | `tabs.js` | `window.convTabs` (`ensureTab`, `updateBackgroundText`, …) |
| Command palette | `app-extra.js` | `openCommandPalette` |
| Agent mode / permission | `settings.js` | `toggleAgentMode`, `cyclePermissionMode` |

These are functions over the DOM, not encapsulated elements — they cannot be reused as isolated units and are hard to test in isolation.
---

## 10. Security & accessibility posture

### Security

- **Auth injection**: `auth.js` wraps `globalThis.fetch` (auth.js:29) to attach credentials — a global monkey-patch rather than a composable API client.
- **XSS surface**: message/agent HTML is interpolated into `innerHTML`. `escapeHtml` exists and is used in many paths, but the renderer also intentionally injects rich HTML (SVG charts, media, link previews), so the sanitization boundary is not uniform.
- **Secrets**: provider keys are written into the DOM by `settings.js`/`imagegen.js` (datalists, inputs) — keys are server-side `REDACTED_SECRET`-guarded, but the client still handles them; a stricter reveal-on-request pattern is preferable.
- **No CSP / SRI** currently: external fonts load from Google Fonts; vendored xterm.js has no SRI hash; no `Content-Security-Policy` header is set.

### Accessibility

- **Good bones**: skip-to-content link, focus-trap for dialogs (`focusTrapKeydown`), `aria-modal`/`aria-labelledby` on dialogs, `role="alert"` on toasts, `aria-selected` on nav tabs.
- **Gaps**: no visible focus management for sidebar tabs (keyboard nav for `role=tab` requires arrow-key handling; currently only click), low-contrast text in some themes, no reduced-motion handling, no `aria-live` region for streaming chat deltas, incomplete labels on icon-only buttons.

---

## 11. Pain points & technical debt

Ranked by impact on adding features:

1. **Global scope & load-order coupling** — one typo or reorder breaks the app; no import graph, no dead-code elimination.
2. **No frontend tests** — zero coverage; regressions are only caught by manual boot.
3. **Monolithic `index.html` (184 KB)** — hard to reason about, slow-ish initial HTML parse, not cache-friendly.
4. **Scattered mutable state** — the same concern is touched from many files; no single source of truth → subtle sync bugs (e.g. `currentSettings` vs server).
5. **`innerHTML`-heavy rendering without one sanitization policy** — XSS risk grows as rich rendering grows.
6. **One giant `handleServerEvent` switch** (`agent.js`) — every new engine event touches one function; no per-feature registration.
7. **No routing / deep-linking** — refreshing on a tab returns to chat; no shareable URLs to a session/tab.
8. **Manual cache-busting** — `?v=` strings are easy to forget, causing stale-asset bugs.
9. **Monolithic CSS** (10 partials, ~200 KB) — specificity fights, dead rules, and theme inconsistencies.
10. **No i18n** — strings are hardcoded English throughout.
11. **No performance instrumentation** — big bundles (xterm 515 KB), un-virtualized chat list, no lazy loading.
12. **No offline/PWA** — the app depends entirely on the live server (though it is a local-first desktop tool, so this is lower priority).
---

## 12. Modernization requirements

> Goal: keep the product's breadth and local-first feel, but replace the legacy substrate so new features are added safely and scale. Requirements are written as **outcomes** with **acceptance criteria** so each is verifiable.

### 12.1 Build & tooling (foundation)

| # | Requirement | Acceptance criteria |
|---|---|---|
| B1 | Introduce a bundler with dev server and production build | `npm run dev` serves hot-reloaded app; `npm run build` emits hashed assets under `public/dist` (or `dist/`); `npm run preview` serves the build |
| B2 | Adopt ES modules end-to-end | All `public/js/*` become `import/export` modules; no reliance on load-order globals; `type="module"` entry |
| B3 | Cache-busting via content hashes | Built asset URLs carry `[contenthash]`; remove manual `?v=` strings |
| B4 | Vendor/dependency management | xterm and other libs move to npm deps with SRI/version pinning; drop `public/vendor` hand-copies |
| B5 | Lint + format gate | Existing eslint/prettier apply to `public/` with a `check` script in CI |

### 12.2 Architecture & code organisation

| # | Requirement | Acceptance criteria |
|---|---|---|
| A1 | Single UI layer with modular feature folders | `public/src/` organized by feature (`chat/`, `browser/`, `settings/`, `files/`, `history/`, `terminal/`, `mcp/`, `skills/`, `media/`, `upstream/`), each with its own module(s) |
| A2 | Central, typed state store | One store for UI/app state (session, settings, running runs, tabs, browser viewport) with selectors; components subscribe to slices; no top-level mutable globals |
| A3 | Shared, typed API client | One client module wrapping `fetch` + auth (instead of global `fetch` monkey-patch); typed endpoints mirroring `server/app.js` routes; central error/toast handling |
| A4 | Decoupled event bus for engine events | Replace the single `handleServerEvent` switch with per-feature event subscriptions (`bus.on('agent_text', handler)`); engine protocol schema (types + payloads) defined in one shared module |
| A5 | Component model | Extract reusable components (toast, modal, confirm/prompt, lightbox, tool-card, tab, permission gate, markdown renderer) as isolated, testable modules with a small public API |
| A6 | Client-side routing | Deep-linkable tabs/sessions: URL like `#/chat/:sessionId`, `#/browser`, `#/settings/provider/:id`; back/forward works; refresh preserves view |

### 12.3 Rendering, styling & design system

| # | Requirement | Acceptance criteria |
|---|---|---|
| R1 | One Markdown/rich renderer with a strict sanitization layer | `renderMarkdown` output passes through a single allow-list sanitizer; no inline `innerHTML` with unsanitized content anywhere in the app |
| R2 | Design-token system | All colors/spacing/type/radius/shadows come from a single `tokens` source (CSS custom properties + a JS mirror); no raw hex values in components |
| R3 | Themable + custom themes | `dark/light/high-contrast` + user-defined themes via tokens; persisted server-side per user |
| R4 | Progressive, virtualized chat | Long conversations render lazily (virtual list) so 10k-message sessions stay smooth; streaming deltas batch to a single rAF flush |
| R5 | Reduced-motion + contrast guarantees | `prefers-reduced-motion` honored; all interactive text meets WCAG AA contrast |
| R6 | i18n-ready | User-facing strings extracted to a message catalog; UI framework-agnostic `t()` helper |

### 12.4 Real-time & data

| # | Requirement | Acceptance criteria |
|---|---|---|
| T1 | Resilient transport | WebSocket with exponential backoff, heartbeat/ping, and automatic resubscription of event handlers on reconnect |
| T2 | Typed wire protocol | Shared JSON schema (or TS types) for every WS `type`/`payload` and REST response; validation on both ends |
| T3 | Optimistic UI + reconciliation | Outbound sends update UI immediately; server ack/event reconciles; no lost messages on reconnect (queue + flush) |
| T4 | Offline tolerance | Local-first cache of sessions/settings so the UI renders and queues actions while the server is briefly unreachable |
### 12.5 Quality & tests

| # | Requirement | Acceptance criteria |
|---|---|---|
| Q1 | Unit tests for state, renderer, API client, components | Vitest (or node:test) suites for `public/src/*`; run in `npm test` alongside backend |
| Q2 | Component/UI tests | Test each extracted component's render + interaction (happy path + error/edge); no DOM-order assumptions |
| Q3 | End-to-end flows | Playwright (playwright-core already a dependency) covering: boot, chat send + stream render, tool-card, approval gate, settings provider save, browser preview tab, history load, tab deep-link |
| Q4 | Accessibility checks | Automated axe-core assertions on key views; keyboard-only navigation smoke test |
| Q5 | Performance budgets | Enforce bundle-size budgets (e.g. total JS < 300 KB gz, xterm lazy-loaded); Lighthouse CI thresholds (a11y ≥ 90, performance ≥ 70) |
| Q6 | Coverage gate | New modules require ≥ 80% statement coverage |

### 12.6 Security

| # | Requirement | Acceptance criteria |
|---|---|---|
| S1 | Content-Security-Policy | Serve a CSP header allowing only self + explicit font sources; no inline handlers in production build |
| S2 | Uniform sanitization | One allow-list sanitizer used by all rich rendering; automated test proving XSS payloads are neutralized |
| S3 | Secret handling | Provider keys never rendered into the DOM; a "reveal" toggle with auto-hide; keys only sent to `/api/settings` over the authed channel |
| S4 | SRI for third-party assets | All external/vendored scripts and styles carry integrity hashes |

### 12.7 Innovation features (north-star, "real innovation")

These are enabled by the foundation above and are the product-facing goals:

| # | Feature | Why it innovates |
|---|---|---|
| I1 | **Live streaming "run timeline"** | A per-run visual timeline (steps, tools, tokens, cost, file changes) rendered alongside chat; scrubbing back to any checkpoint |
| I2 | **Multi-run / multi-agent dashboard** | Side-by-side sub-agent panels (already partially present via `convTabs`/sub-agents) with shared event log and task status per panel |
| I3 | **Command Palette 2.0** | Fuzzy, keyboard-first palette over every action/setting/tab/tool; extensible registry |
| I4 | **Reusable agent widgets** | Embeddable, shareable widgets (a skill, a tool, a saved prompt, a dashboard report) rendered as isolated `<agent-widget>` web components |
| I5 | **Session analytics & cost inspector** | Per-session token/cost charts (backend `/api/cost` exists) rendered inline; export to CSV |
| I6 | **Collaborative/live sessions** | Two viewers share a session view via the existing WS/identity model; cursor presence per session |
| I7 | **Plugin/theme marketplace-ish UI** | A local gallery to install skills, themes, and UI packs (backend `/api/skills` exists) |
| I8 | **Offline/PWA shell** | Installable, loads shell offline, reconnects when server returns (local-first tool) |

---

## 13. Phased roadmap

### Phase 0 — Enabling (no behavior change)
- Add Vite + ESM scaffold; move scripts to modules with identical behavior; CI runs lint + build.
- **Done when:** `npm run dev/build/preview` all work; bundle compiles; existing UI identical.

### Phase 1 — Core substrate
- Central store (A2), typed API client (A3), event bus (A4). Migrate `core.js`, `connection.js`, `agent.js` dispatch, `settings.js` load/save first.
- **Done when:** chat send/stream and settings save work through the new client/store; old globals removed.

### Phase 2 — Component extraction
- Extract toast/modal/confirm/prompt/lightbox/tool-card/permission-gate/markdown + sanitizer as isolated components (A5, R1).
- **Done when:** unit tests cover each; `innerHTML` sanitized.

### Phase 3 — Rendering, routing, design system
- Router (A6), token system (R2/R3), virtualized chat (R4), a11y fixes (R5).
- **Done when:** deep-link refresh works; chat list virtualized; axe gone on key views.

### Phase 4 — Quality & security hardening
- Playwright E2E (Q3), CSP + SRI (S1/S4), coverage gate (Q6).

### Phase 5 — Innovation features
- Land I1→I8 on the new substrate in priority order (I1, I3, I5, I2 are the highest value first).

---
