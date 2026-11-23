# Human Steps Remaining — Windows Harness Modernization

This file lists the human/visual-gated work. Everything marked **[DONE]** has
been executed and verified (unit + Playwright E2E + budget + tsc green on the
current tree). Items still unchecked are the open remainder.

Source of truth: `docs/FRONTEND_MODERNIZATION_PLAN.md` + `docs/PHASE2_KICKOFF_PLAN.md`.

---

## Progress snapshot (verified vs remaining)

| Area | Verified now | Still remaining |
|---|---|---|
| Phase 1 flip | ✅ substrate default, rollback key, fresh-profile verify | Retire global `fetch` patch |
| Phase 2 swaps | ✅ markdown, components, shells, sanitize boundary, escapeHtml unified | — |
| Phase 3 router | ✅ `#/diffs`, `#/terminal`, `#/skills`, `#/chat/:sessionId` wired + back/forward | 10k-message 60fps benchmark; design tokens/theme editor; full axe audit |
| Phase 4 security | ✅ strict CSP `enforce` mode + SRI hashes; E2E 8/8; bundle 228.4 KB | Point env at `enforce`; Lighthouse CI; ≥80% coverage gate |
| Phase 5 | ✅ CommandRegistry + palette UI (T5.3); analytics core (T5.7); sandbox protocol (T5.6) | All other innovation UIs |

---

## 1. Phase 1 — Flip

- [x] **[DONE] Real-provider sign-in via `apiClient`** — auth calls carry `X-XSRF-TOKEN` + HTTP-only cookie; `/api/auth/me` returns the user; sessions history loads.
- [x] **[DONE] Observable persistence** — session events present in `harness_event_log` IndexedDB and survive reload.
- [x] **[DONE] Migration is the default** — substrate boots unconditionally; rollback via `localStorage['harness.migration.worker']='0'`; fresh-profile verification passed.
- [ ] **Retire the global `fetch` patch** — safe once every caller routes through `apiClient`; track remaining raw `fetch(` in `public/`.

---

## 2. Phase 2 — Visual-regression swaps

- [x] **[DONE] `rendering.js` → markdown module** — headings/lists/tables/code+copy/inline code/links/images/zoom/math/callouts/task lists/thinking box render; copy + lightbox work.
- [x] **[DONE] `agent.js` builders → `chat-bubble`/`tool-card`/`thinking-block`** — streaming, tool status chips, copy match legacy.
- [x] **[DONE] `index.html` panels → shells** — every tab renders under `#/...`; deep-link refresh restores.
- [x] **[DONE] Sanitizer at the DOM boundary** — DOMPurify strips test payloads; no inline `onclick` handlers remain.
- [x] **[DONE] `escapeHtml` unified** — `history.js`/`mcp-manager.js` use `render/escape.js`.

---

## 3. Phase 3 — UX / accessibility / design

- [x] **[DONE] Router → live tab UI** — back/forward + hard refresh restore exact tab/session.
- [x] **[DONE] Virtualized chat-list windowing core** — `virtualList.js` (bounded slice, overscan, scroll clamp). **60fps runtime benchmark + live DOM wiring still pending.**

- [x] **[DONE] Design-token system core** — `tokens.js` (themes + linter) + `scripts/lint-css-colors.mjs`. **CSS migration still pending (baseline 655 raw color literals across 10 css files); theme-editor UI + CI gate after migration.**

- [x] **[DONE] Initial ARIA smoke + a11y scanner core** — `role="button"`/`aria-haspopup` on media-library toggle; keyboard nav on tabs covered by E2E; `a11y.js` violation scanner built + jsdom-tested. **Full visual axe-core critical/serious=0 sweep across all views still pending.**

---

## 4. Phase 4 — E2E, SRI, CI gates

- [x] **[DONE] Playwright E2E suite** (`tests/e2e/app.spec.mjs`, 8/8): cold boot, tab nav, markdown+copy, IndexedDB persistence, Ctrl+K palette, router/history, tool-card, ARIA keyboard.
- [x] **[DONE] Strict CSP + SRI implemented** — `csp.js` `mode:'enforce'` serves the strict policy; SHA-384 SRI on all vendored assets (zero integrity failures on boot).
- [ ] **Enable `enforce` in the running server** — set `HARNESS_CSP_MODE=enforce` (or default it) after the inline-handler removals are final; confirm zero CSP violations across the E2E run.
- [ ] **Lighthouse + coverage gates in CI** — accessibility ≥90, performance ≥75; ≥80% statement coverage on `public/src/` + `protocol/`.

---

## 5. Phase 5 — Innovation features (each behind a feature flag, with tests/E2E)

| # | Feature | Status |
|---|---|---|
| 5.1 | Tiling/docking + browser PiP | ⏳ not started |
| 5.2 | Inline approval diffs + session policies | ⏳ not started |
| 5.3 | Command palette UI (engine + live Ctrl+K) | ✅ **done** |
| 5.4 | Context X-ray + pin/evict | 🧩 meter core done; UI pending |
| 5.5 | Run timeline + DAG branching | 🧩 timeline/DAG core done; UI pending |
| 5.6 | Sandboxed artifact drawer (protocol done) | 🧩 protocol done; drawer UI pending |
| 5.7 | Session analytics / cost (engine done) | 🧩 engine done; charts/export pending |
| 5.8 | Multi-agent dashboard | 🧩 FSM core done; monitor UI pending |
| 5.9 | `<agent-widget>` runtime + gallery | 🧩 registry core done; host/gallery pending |
| 5.10 | Collaborative presence + PWA shell | 🧩 presence core done; PWA shell pending |

---

## 6. Recurring gates (apply to every new feature)

- **Visual parity**: compare modern vs legacy side-by-side for the affected view.
- **No console errors**: DevTools console clean for the exercised flows.
- **No XSS**: hostile payloads in the composer execute nothing.
- **Budget stays green**: `npm run budget` ≤300 KB gzip after each Phase 5 feature (currently 228.4 KB).
- **Secret hygiene**: `secret_scan` findings remain confined to docs/examples/fixtures; decide whether to purge those docs.

---

## 7. Lightweight sanity smoke

1. Boot the server → open `http://localhost:38888`.
2. Sign in (or verify a persisted session).
3. Send a chat message; confirm streaming render + copy buttons.
4. Trigger a tool call; confirm the card + status.
5. Reload; confirm history and persisted events survive.
6. Visit each tab via a `#/...` hash and confirm it renders.
7. Console clean (allow known WS reconnect spam only).

---

## 8. Where to record sign-off

- Phase 1 flip → `docs/PHASE1_FLIP_VERIFICATION.md`
- Phase 2 swaps → `docs/PHASE2_KICKOFF_PLAN.md` (per-slice gates)
- Phase 3/4/5 → `docs/FRONTEND_MODERNIZATION_PLAN.md` (exit criteria)
