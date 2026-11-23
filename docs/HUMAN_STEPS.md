# Human Steps Remaining — Windows Harness Modernization

Everything left is **human-gated**: it cannot be proven by headless tests and
requires a person to run the app, sign in, or visually compare behavior. Each
step lists *what to check*, *why it is gated*, and *done-when*.

Source of truth for phase granularity:
`docs/FRONTEND_MODERNIZATION_PLAN.md` + `docs/PHASE2_KICKOFF_PLAN.md`.
Batch 1–2 (done) shipped the substrate, sanitizer, markdown module, components,
panel shells, worker rendering, router, i18n, CSP, and budget gates — all behind
a flag and unit-tested.

---

## 0. Recommended order (highest value first)

1. **Flip review** (Phase 1) — make the migration the default, once sign-in is
   verified with a real provider (Step 1).
2. **Visual-regression pass** for the three swaps (Step 2a–2c).
3. **CSP strict enforcement / SRI** after inline handlers are gone (Step 5).
4. **Playwright E2E + axe + budgets in CI** (Step 6).
5. Then the UX/accessibility and innovation follow-ups (Steps 3, 4, 7).

---

## 1. Phase 1 — Flip review (auth + persistence)

| # | Step | What to check | Done-when |
|---|---|---|---|
| 1.1 | **Real-provider sign-in via `apiClient`** | With the flag ON, sign in with a real account; log out; sign back in. Watch the network tab: auth calls must show the `X-XSRF-TOKEN` header and HTTP-only session cookie. | Login/logout round-trip works; `/api/auth/me` returns the user; sessions history loads. |
| 1.2 | **Observable persistence** | With the flag ON, run a session; reload the page; open the `harness_event_log` IndexedDB (DevTools → Application → IndexedDB). Events must be present and survive reload. | A completed session's events are visible after refresh. |
| 1.3 | **Make the migration the default** | Remove/ignore the flag gate so the substrate path always boot. Run the full "sanity smoke" below (Step 8) on a fresh profile. | App boots, connects, chats, and persists without the flag. |
| 1.4 | **Retire the global `fetch` patch (deferred)** | This is safe only after every caller routes through `apiClient`. Track remaining raw `fetch(` uses in `public/`. | Zero remaining `fetch(` outside `apiClient`/legacy migration boundary. |

---

## 2. Phase 2 — Visual-regression swaps

These three swaps ship the modern code path; each must be proven visually
identical before it is enabled by default. Do them one at a time, `git stash`
the change if anything looks off.

| # | Swap | What to eyeball | Done-when |
|---|---|---|---|
| 2a | `rendering.js` → markdown module | Send a rich message: headings, lists, tables, code fences (copy button), inline code, bold/italic, links, images (zoom/download), math, GitHub callouts, task lists, thinking box. Compare to the legacy renderer. | Every construct renders identically; copy/lightbox still work. |
| 2b | `agent.js` builders → `chat-bubble`/`tool-card`/`thinking-block` | Run a session that streams text, emits tool calls (running/completed/failed), and shows reasoning. Check bubble roles, tool card status chips, copy buttons. | Message history and copy/status match the legacy UI. |
| 2c | `index.html` panels → shells | Navigate every tab (Chat, History, Files, Terminal, Diffs, Preview, Repo Sync, Diagnostics, MCP, Skills) against a `#/...` hash. | Tab id/class/aria contract holds; no layout drift; deep-link refresh restores the tab. |
| 2d | Enforce the sanitizer at the DOM boundary | After 2a–2c, flip the sanitizer sweep ON and re-run the messages above. | DOMPurify strips test payloads; no inline `onclick` handlers remain in generated HTML. |
| 2e | Unify legacy `escapeHtml` (`history.js`, `mcp-manager.js`) | Replace local definitions with `render/escape.js`; re-test those panels. | No duplicate `escapeHtml` definitions remain in `public/js`. |

---

## 3. Phase 3 — UX / accessibility / design

| # | Step | What to check | Done-when |
|---|---|---|---|
| 3.1 | Router → live tab UI | Wire `createRouter` to the tab navigation; set `#/chat/:sessionId` etc. Test back/forward and hard refresh. | Refresh restores exact tab/session; back/forward navigate. |
| 3.2 | Virtualized chat list | Synthetic 10,000-message session; scroll while streaming. | 60 fps, <16ms frame times; auto-scroll pauses when the user scrolls up. |
| 3.3 | Design-token consolidation | Consolidate CSS into `tokens.css`; add the no-raw-hex lint rule; build the theme editor (persisted to `/api/settings`). | Dark/light/high-contrast themes render from tokens; editor saves. |
| 3.4 | Accessibility audit | axe-core critical/serious = 0 on all primary views; keyboard-only navigation; arrow-key roving tabs; `aria-live` announcer; `prefers-reduced-motion`; icon-only buttons labeled. | Zero axe critical/serious; full keyboard flow. |

---

## 4. Phase 4 — E2E, SRI, CI gates

| # | Step | What to check | Done-when |
|---|---|---|---|
| 4.1 | Playwright E2E suite (`tests/e2e/`) | Cold boot/identity; chat send + streaming; tool-card expand/collapse; approval accept/reject + question card; settings provider save + secret masking; browser preview + terminal lazy load; history + deep-link; axe sweep + keyboard smoke. | Suite passes in CI. |
| 4.2 | Enforce strict CSP + SRI | After step 2d removes inline handlers, set `HARNESS_CSP_MODE=strict` as enforced (not report-only). Add SRI hashes to external assets. | CSP reports zero violations across the full E2E run. |
| 4.3 | Lighthouse + coverage gates in CI | Accessibility ≥90, performance ≥75; ≥80% statement coverage on `public/src/` and `protocol/`. | Gates active and green in CI. |

---

## 5. Phase 5 — Innovation UIs (each behind a feature flag, with tests/E2E)

| # | Feature | Human check |
|---|---|---|
| 5.1 | Tiling/docking + browser PiP | Drag/resize dividers; saved layout per user; floating preview mini-view. |
| 5.2 | Inline approval diffs + session policies | File-mutation mini-diffs in the permission card; one-click session policies synced to the engine. |
| 5.3 | Command palette UI (engine done) | Ctrl/Cmd+K opens; fuzzy search; actions/navigation/tools/settings execute. |
| 5.4 | Context X-ray + pin/evict | Token meter per section; pin/collapse actions affect `context_usage`. |
| 5.5 | Run timeline + branching | Timeline syncs to the event log; forked checkpoints open parallel runs. |
| 5.6 | Sandboxed artifact drawer | Runnable HTML/SVG/Mermaid/JS blocks open in `<iframe sandbox>` with a `postMessage` bridge capturing runtime errors. |
| 5.7 | Session analytics / cost inspector | Cost charts from `/api/cost`; per-model breakdown; CSV export; session-trace export. |
| 5.8 | Multi-agent dashboard | Live FSM states, shared event log, pause/cancel/inject per sub-agent. |
| 5.9 | `<agent-widget>` runtime + gallery | Shadow-DOM host API; local gallery over `/api/skills`. |
| 5.10 | Collaborative presence + PWA shell | Multi-viewer follow-mode; app manifest + service-worker precache; offline recovery. |

---

## 6. Recurring gates (apply to every swap above)

- **Visual parity**: compare modern vs legacy side-by-side for the affected view.
- **No console errors**: DevTools console clean for the exercised flows.
- **No XSS**: paste hostile payloads into the composer; confirm nothing executes.
- **Budget stays green**: `npm run budget` ≤300 KB gzip after every Phase 5 feature.
- **Secret hygiene**: `secret_scan` (findings today are confined to docs/examples/
  fixtures, not app code — decide whether to purge those docs).

---

## 7. Lightweight sanity smoke (use after any flip/toggle)

1. Boot the server (`npm start`) → open `http://localhost:38888`.
2. Sign in (or verify a persisted session).
3. Send a chat message; confirm streaming render + copy buttons.
4. Trigger a tool call; confirm the card + status.
5. Reload; confirm history and persisted events survive.
6. Visit each tab via a `#/...` hash and confirm it renders.
7. Check the console for clean logs (allow the known WS reconnect spam only).

---

## 8. Where to record sign-off

- Phase 1 flip → `docs/PHASE1_FLIP_VERIFICATION.md`
- Phase 2 swaps → `docs/PHASE2_KICKOFF_PLAN.md` (per-slice gates)
- Phase 3/4/5 → `docs/FRONTEND_MODERNIZATION_PLAN.md` (exit criteria per phase)
