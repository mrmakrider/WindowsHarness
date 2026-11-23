# Pending Tasks — Windows Harness Modernization

All remaining work after the engine cores + verified flip/swaps. Each item is a
discrete task with a "done when" signal. Track progress by checking boxes.

Legend if **F** = behind a feature flag, **V** = needs visual/UX review,
**C** = CI/infra, **R** = cleanup/rollout.

---

## Phase 1 — Cleanup

- [ ] **P1.1 [R] Retire the global `fetch` patch.** Route every remaining raw
      `fetch(` in `public/` through `apiClient`; add a lint/scan that fails on
      new raw `fetch(`. *Done when:* zero raw `fetch(` outside `apiClient`.

---

## Phase 3 — UX / accessibility / design

- [ ] **P3.1 [V] Virtualized chat list (T3.2).** Implement list virtualization.
      *Done when:* synthetic 10,000-message session scrolls at 60fps
      (<16ms frames); auto-scroll pauses when the user scrolls up.
- [ ] **P3.2 [V] Design-token consolidation + theme editor (T3.3).** Introduce
      `tokens.css`, add a no-raw-hex lint rule, build the theme editor
      (persists to `/api/settings`). *Done when:* dark/light/high-contrast
      themes render from tokens and the editor saves.
- [ ] **P3.3 [V] Full accessibility audit (T3.4).** axe-core critical/serious
      = 0 on all primary views; keyboard-only pass; roving tabindex; aria-live
      announcer; `prefers-reduced-motion`. *Done when:* zero axe critical/
      serious; full keyboard flow.

---

## Phase 4 — Security & CI gates

- [ ] **P4.1 [V] Enable enforced CSP.** Blocked: ~91 inline `onclick=` handlers
      remain (`public/js`, `public/index.html`). Set `HARNESS_CSP_MODE=enforce`
      (or make it default) only after those are converted to delegated/
      `addEventListener` wiring. *Done when:* zero CSP violations across the
      full E2E run.
- [x] **[DONE] P4.2 — Vendor external CDN assets.** CodeMirror (core JS/CSS +
      theme + all 6 loaded modes) and Mermaid vendored into `public/vendor/`;
      `files.js`/`history.js` load local paths; zero `cdn.jsdelivr.net` refs
      remain (verified: vendored files served 200). Google Fonts still remote
      (`fonts.googleapis.com`) — optional self-host later.
- [ ] **P4.3 [C] Lighthouse CI job.** Add a CI step (accessibility ≥ 90,
      performance ≥ 75). *Done when:* gate present and green.
- [x] **[DONE] P4.4 — Coverage gate.** `scripts/coverage-check.mjs` + `npm run
      coverage:check` (lcov scoped to `public/src/` + `protocol/`, default ≥80%).
      Current: **91.8%** (41 files) — gate green; wired into CI.
- [x] **[DONE] P4.5 — Wire existing gates into CI.** Added `test:unit` (120
      self-contained tests) to `package.json`; `ci.yml` `test-lint` job now runs
      Typecheck, Build UI, Bundle budget + `test:unit`; added `e2e-windows` job
      (boots server → `npm run test:e2e`). **Caveat:** CI YAML written but not
      yet validated on GitHub runners — first push should confirm.

---

## Phase 5 — Remaining UIs (each behind a feature flag + tests + E2E)

- [ ] **P5.1 [F,V] Tiling/docking workspace + browser PiP (T5.1).** Resizable
      split-pane layout manager (Chat + Diff + Terminal presets); floating
      draggable PiP mini-view for `panel-preview`.
- [ ] **P5.2 [F,V] Inline approval diffs + scoped session policies (T5.2).**
      Render inline unified/split mini-diffs in `PermissionGateCard`; risk
      badges for shell commands; one-click session-policy buttons synced to the
      engine.
- [ ] **P5.3 [F,V] Context meter UI (T5.4).** Use `contextMeter.js` for the
      segmented token meter and Pin/Evict/Collapse actions.
- [ ] **P5.4 [F,V] Run timeline + branch UI (T5.5).** Use `timeline.js` for
      the sidebar DAG; click a checkpoint to fork; compare parallel runs
      (optional `/api/git` stash/worktree).
- [ ] **P5.5 [F,V] Sandboxed artifact drawer UI (T5.6).** Detect runnable
      HTML/SVG/Mermaid/JS blocks; open in `<iframe sandbox>` using
      `sandboxBridge.js`; capture runtime errors/console.
- [ ] **P5.6 [F,V] Session analytics + cost charts (T5.7).** Use `analytics.js`
      for token/cost charts from `/api/cost`; CSV export; Export Session Trace
      (`.harness.json` + standalone HTML viewer).
- [ ] **P5.7 [F,V] Multi-agent monitor UI (T5.8).** Use `agentStates.js` for
      the split-grid FSM monitor; pause/cancel/inject controls.
- [ ] **P5.8 [F,V] `<agent-widget>` host + gallery (T5.9).** Use
      `widgetRegistry.js`; Shadow-DOM web component host; gallery UI over
      `/api/skills` + theme packs.
- [ ] **P5.9 [F,V] PWA manifest + Service Worker + presence UI (T5.10).** Use
      `presence.js` over WS for viewers/follow/cursor; Web App Manifest + SW
      precache; offline recovery.

---

## Rollout & housekeeping

- [ ] **P6.1 [R] Legacy i18n extraction.** Replace remaining hardcoded UI
      strings with `createI18n().t(...)` lookups.
- [ ] **P6.2 [R] Purge/decide `secret_scan` fixtures.** Findings are confined
      to `docs/examples`/fixtures; decide whether to delete those docs.
- [ ] **P6.3 [R] Clean untracked scaffolding.** Remove stray scratch/`fix-*`/
      `extract-*` generator scripts and `boot*_err.txt` artifacts.
- [ ] **P6.4 [V] Final cross-tab visual pass** after enabling enforced CSP.

---

## Recommended order

1. **P4.5** CI wiring (so every later change is gated automatically).
2. **P4.1/P4.2** CSP enforce + SRI (security).
3. **P3.1 → P3.3** virtualization, tokens, accessibility (core UX).
4. **P5.x** features by dependency: analytics (P5.6) → timeline (P5.4)
   → context meter (P5.3) → approval diffs (P5.2) → artifact drawer (P5.5)
   → multi-agent (P5.7) → tiling/PiP (P5.1) → widgets (P5.8)
   → PWA/presence (P5.9).
5. **P1.1 / P6.x** cleanup as you touch each file.
