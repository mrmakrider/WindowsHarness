# Required Work — with Visual Verification

> Single source of truth for everything that still needs to be done on the
> **refactor/neon-audit** line, including the exact **visual verification**
> steps each item requires. This doc is authoritative; the per-phase plan docs
> (`PENDING_TASKS.md`, `FRONTEND_MODERNIZATION_PLAN.md`, `HUMAN_STEPS.md`)
> are the detailed companions.

---

## 1. Global verification protocol

Every item below is gated on a **no-regression** threshold. "Visual
verification" means the check must be performed in a real rendered browser,
not just by unit tests.

**Required tooling (available):**

| Tool | Purpose |
|---|---|
| `browser_navigate` / `browser_screenshot` | Load `http://localhost:38888` and capture screenshots at each build |
| `browser_get_dom` / `browser_get_text` | Inspect live DOM state (classes, roles, attributes) |
| `npm run test:e2e` | Full Playwright E2E suite (8 checks) |
| `npm run coverage:check` | Coverage gate (≥80% on `public/src/` + `protocol/`) |
| `npm run lint:inline` | Inline-handler guardrail (CSP) |
| `node scripts/lint-css-colors.mjs` | Raw-color-literal baseline for token migration |

**Per-verification ritual (use for every "visual" item):**

1. Start the app server on `http://localhost:38888`.
2. `browser_navigate` → home.
3. `browser_screenshot` → capture full viewport.
4. Exercise the affected UI (click, navigate, type) with `browser_click` /
   `browser_type` / `browser_key_combination`.
5. Re-screenshot the changed state and compare against the pre-change baseline
   (expected deltas only; no unrelated visual drift).
6. Run the automated gates (unit coverage budget/tsc/E2E/lint).

---

## 2. Already completed (verified, committed)

| Work | Commits | Gate |
|---|---|---|
| P4.5 CI gates (budget + tsc in CI) | `22a24e9` | green |
| P4.2 vendored external assets (CodeMirror, Mermaid loaders) | `c6c2fe0` | E2E |
| P3.1 virtualization core (`virtualList.js`) | `9b99508` | 5 unit |
| P3.2 design-token core (`tokens.js` + CSS color linter) | `87a9d5d` | 4 unit |
| P3.3 a11y scanner core (`a11y.js`) | `a6ec585` | 4 unit |
| P4.4 coverage gate | `6cf7aed` | 91.8% |
| E2E timing robustness | `ded5510` | 8/8 |
| P4.1 inline-handler guardrail + `index.html` migration | `f37c0bb` | HTML=0 |

---

## 3. Remaining required work

### 3.1 — P4.1 inline-handler migration (remaining 36 JS-string handlers)

**Status:** in progress (guardrail done; `index.html` done; classic files remain).

**Files & counts:**

| File | Handlers | Notes |
|---|---|---|
| `public/js/agent.js` | 11 | queue move/send/edit, bubble-copy, image lightbox/error |
| `public/src/render/markdown.js` | 6 | table copy/CSV, code copy, zoom, image lightbox/error |
| `public/js/history.js` | 5 | chart/code/table copy/CSV |
| `public/js/app-extra.js` | 4 | skill toggle/delete |
| `public/js/rendering.js` | 4 | code copy, zoom, image lightbox/error |
| `public/js/imagegen.js` | 2 | image lightbox/error |
| `public/js/media-library.js` | 2 | image lightbox/zoom |
| `public/js/browser.js` | 1 | DOM-row click dispatch |
| `public/js/sysinfo.js` | 1 | automation delete |

**Pattern to apply:** replace `onclick="fn(this)"` with `data-action` +
`data-args`, attach one delegated document-level click handler; keep the target
global functions (`copyTableMarkdown`, `openImageLightbox`,
`handleChatImageError`, …) callable.

**Visual verification required: YES.**

- [ ] For each file, after migration, load the app and trigger the action:
  - [ ] Copy-code button on a code block → clipboard gets the code.
  - [ ] Table Copy / CSV buttons → clipboard / download fires.
  - [ ] Image lightbox: click image / Zoom → modal opens; click backdrop or
        close → modal closes.
  - [ ] Media-library thumbnail / zoom buttons → lightbox opens.
  - [ ] Skill toggle/delete in Skills panel → state changes / row removed.
  - [ ] Queue move/send/edit buttons in queue tray → order changes / send fires.
  - [ ] Bubble "Copy" → message text copied.
  - [ ] Sysinfo automation Delete → row removed.
  - [ ] Browser panel DOM-row click → dispatches `browser_click` on that id.
- [ ] Confirm no JS console errors when ≥ the above actions are exercised.

---

### 3.2 — P4.1 CSP enforcement (flip to strict)

**Precondition:** 3.1 reaches **0** inline handlers (guardrail green).
**Also:** `'unsafe-eval'` must be kept (vendored CodeMirror/Mermaid require it);
drop only `'unsafe-inline'`.

**Change:** `server/security/csp.js` — make `strict` the default, or set
DcspMiddleware({ mode: 'enforce' })` app-wide; align `securityHeaders.js`.
Update CSP-related tests.

**Visual verification required: YES.**

- [ ] Load every main panel (Chat, Files, Terminal, Skills, History, Browser,
      Media, Diff, Settings, Sysinfo) and confirm the app renders and is
      interactive under the new header.
- [ ] Confirm CodeMirror code editor still opens & edits (eval-dependent lib).
- [ ] Confirm Mermaid diagrams still render.
- [ ] Confirm inline-styled elements are unaffected (styles are inline-declared,
      not CSP-blocked).
- [ ] Open devtools → observe no CSP violation warnings related to inline
      handlers/scripts (only expected eval strings for vendored libs).

---

### 3.3 — P3.2 CSS token migration (655 raw color literals)

**Status:** engine done; live migration pending. Baseline
**655 raw literals across 10 CSS files** (`scripts/lint-css-colors.mjs`).

**Required conversion:** move `public/css/*` color literals onto the semantic
tokens from `public/src/shared/tokens.js`
(`createThemeResolver` → `cssVars`), preserving exact current appearance in the
**default dark theme**, and support `light` / `highContrast` via `[data-theme]`.

**Visual verification required: YES (highest scrutiny).**

- [ ] **Theme parity (before/after per file):** side-by-side screenshots of
      each affected UI area with identical content, before and after tokenizing:
  - [ ] Global chrome: sidebar, top bar, tabs.
  - [ ] Chat bubbles, code blocks, tables, images, callouts.
  - [ ] Modals (lightbox, settings, skill editor).
  - [ ] Panels: Files, Terminal, Browser, Media, Diff, History.
  - [ ] Command palette.
  - [ ] Forms/inputs/buttons across panels.
- [ ] No un-tokenized literal may appear in the rebuilt palette (linter drops to 0).
- [ ] `data-theme="light"` and `data-theme="highContrast"` swaps render
      legibly (contrast check).
- [ ] Compare at 100% and 200% zoom — no clipping/contrast regressions.

---

### 3.4 — P3.2 theme-editor UI (behind feature flag)

**Status:** pending; gated on tokenization (3.3) being complete.

**Required:** editor panel that lets the user customize token values and
persists via `/api/settings`; writes back to the theme system.

**Visual verification required: YES.**

- [ ] Open theme editor; all tokens listed with current values & live swatches.
- [ ] Change a token → app updates immediately, consistently, in all panels.
- [ ] Persist → survives reload.
- [ ] Reset-to-default restores the built-in theme pixel-for-pixel.
- [ ] No layout shift when toggling.

---

### 3.5 — P3.3 full accessibility (axe-core) sweep

**Status:** scanner core (`a11y.js`) done; full sweep pending.

**Required:** run axe-core (or the built-in scanner) against all main views;
target **critical/serious = 0**; fix violations found (focus order, labels,
contrast, landmark/ARIA).

**Visual verification required: YES (audit + manual).**

- [ ] Automated scan per view (home, chat, files, terminal, skills, history,
      browser, media, settings, sysinfo) reports 0 critical/serious.
- [ ] Keyboard-only walkthrough of each view:
  - [ ] Tab order is logical; focus outline always visible.
  - [ ] Modals trap focus and return it on close.
  - [ ] All buttons/inputs/links reachable and operable by keyboard.
- [ ] Screen-reader smoke: headings, landmarks, and button labels are announced.

---

### 3.6 — P4.3 Lighthouse CI

**Status:** pending.

**Required:** run Lighthouse (perf/accessibility/best-practices/SEO) against
the app in CI; establish a baseline budget; fail on regressions.

**Visual verification required: PARTIAL (diagnostic screenshots).**

- [ ] Lighthouse run completes on the running server; capture the section
      breakdown.
- [ ] Review the "Opportunities"/diagnostics list; implement the cheap wins
      (preload, defer, avoid layout thrash).
- [ ] Keep the visual layout visually identical after optimizations
      (screenshot diff vs. pre-optimization).

---

### 3.7 — P5.x remaining UI modernizations (behind feature flags)

**Status:** pending. (Router, command palette, virtualization, a11y scanner are
done; these are the remaining flagged UIs.)

**Item list** (all gated by the feature flag mechanism):
- Milestone / progress view (if not yet surfaced).
- Theme-editor overlay (3.4).
- Any remaining "legacy → modern" panel shells scheduled in Phase 5.

**Visual verification required: YES for each shipped UI.**

- [ ] With flag enabled, each new UI renders correctly in all panels
      (screenshot baseline).
- [ ] With flag disabled, the legacy UI is byte-for-byte unchanged.
- [ ] Keyboard/ARIA pass (3.5 discipline) for each surface.
- [ ] Mobile/narrow-width responsive check if the surface has one.

---

## 4. Priority order

1. **3.1 inline-handler migration** (unblocks 3.2) — start with
   `markdown.js` (test-verified), then classic files.
2. **3.2 CSP strict flip** after 3.1 = 0.
3. **3.3 CSS tokenization** (parallelizable; high visual scrutiny).
4. **3.4 theme editor** after 3.3.
5. **3.5 axe sweep** (can run in parallel; fix as discovered).
6. **3.6 Lighthouse** and **3.7 P5 UIs** (lowest priority; ship when others green).

---

## 5. Acceptance criteria (global)

- `npm run test:e2e` → **8/8** green.
- `npm run coverage:check` → **≥80%** (currently 91.8%).
- `npm run lint:inline` → **0** inline handlers.
- `node scripts/lint-css-colors.mjs` → **0** raw literals.
- `npm run budget` + `npm run tsc` → green.
- No visual drift beyond the intended change for every item above.
