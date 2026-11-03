# Windows Harness — Implementation Handoff

Prepared at end of an implementation session. Use this to continue work in a new chat.

## How edits were applied in this session
- No direct `edit_file`/`write_file` tool was exposed to the agent ** in this environment.
- The working mechanism is the app's own backend: `POST /api/tools/execute`
  with `{ "tool": "edit_file", "args": { "path", "old_string", "new_string" } }`
  (or `write_file` / `shell` / `move_file` / `delete_file`).
- Gotcha: large multi-line replacements sometimes produced malformed JSON. Fix:
  split into several **small** edits with unique anchors.
- Verification loop: `node --check public/js/*.js` → `npx eslint public/`
  (0 errors expected) → `npm test` (66 pass / 0 fail) → browser reload + check.

## Done & verified (this session)
| ID | Change | File(s) |
| --- | --- | --- |
| Q1 | Workspace path display: `shortenPath()` + full path tooltip | public/app.js |
| Q2 | Settings modal wrapped in `<form id="settingsForm">` (clears password-in-form warning) | public/index.html |
| Q3 | Mermaid lazy-loaded via `ensureMermaidLoaded()`; eager CDN script removed | public/index.html, public/app.js |
| Q4/A1 | Rich diff viewer: per-file cards, `+N −M` stats, +/- colors, collapse | public/app.js, public/index.html, public/style.css |
| A3 | File tree actions: New File (＋), per-row Rename/Delete | public/index.html, public/app.js, public/style.css |
| A2 | CodeMirror 5 editor: line numbers + syntax highlighting (JS/JSON/CSS/HTML/Py/MD/XML), lazy-loaded, textarea fallback; save reads via `getEditorContent()` | public/app.js, public/style.css |
| H1 | Chat History date grouping: Today / Yesterday / This Week / Earlier | public/app.js, public/style.css |
| D1 | Diagnostics Automations inline styles moved to CSS classes | public/index.html, public/style.css |
| S1 | **Frontend monolith split** — `public/app.js` (8043 ln) → 16 ordered classic `<script>` partials in `public/js/`; `public/style.css` (3385 ln) → 7 ordered CSS partials in `public/css/`. Lossless (byte-identical reconstruction verified). `index.html` now loads partials in original order. ESLint flat config adds a `public/**` browser-script override (sourceType `script`, `no-unused-vars` off — globals are shared across partials). Split utilities: `scripts/split-frontend.mjs`, `scripts/split-css.mjs` | public/index.html, public/js/*, public/css/*, eslint.config.js, package.json |
| S2 | **Repo Sync safety** — `RepoUpdater`: `resolveRemoteRef()`, `getDiverge()` (ahead/behind), `getWorkingTreeStatus()`, `fetchIncomingCommits()`, `previewSync()` (non-destructive `git fetch` + divergence + incoming commits); `syncUpstream({dryRun, force})` refuses when working tree dirty or diverged unless `force` (returns `{safeAbort, preview}`). API: `POST /api/upstream/preview`, `POST /api/upstream/sync` body `{dryRun, force}`. Frontend (`public/js/sysinfo.js`): Preview Sync button → `renderUpstreamPreview()` (diverge badges, incoming list, fast-forward/dirty/diverged notices); Sync button runs preview first, confirms, then `doSync(force)`. Tests: `tests/updater.test.js` (4 cases, real ephemeral git repos) | server/updater.js, server/index.js, public/js/sysinfo.js, tests/updater.test.js, public/index.html |

| M1 | **Theming** — `css/themes.css` adds light + high-contrast token overrides (keyed on `<body>` class). Header toggle button (`#themeToggleBtn`) cycles Dark/Light/High-Contrast, persists via `localStorage['harness_theme']`; `applyTheme()` / `setupThemeToggle()` in core.js | public/css/themes.css, public/index.html, public/js/core.js, public/js/bootstrap.js |
| M2 | **Web Preview "Ask agent about this page"** — button in the browser address-bar actions composes a prompt (current title + URL) into the composer and sends it | public/index.html, public/js/browser.js |
| M3 | **Accessibility (focused)** — `showConfirm`/`showPrompt` now use `role="alertdialog"`, trap Tab/Shift+Tab inside the dialog, and restore focus to the previously-focused element on close | public/js/core.js |

Verified: `npm test` 70 pass/0 fail, ESLint 0 errors. Browser: theme toggle cycles and persists and re-themes surfaces (sidebar white in light, near-black in high-contrast; header stays dark glass by design); Ask-agent button present; zero console errors.

## Remaining work (next session)
### High value
1. **Optional: graduate partials → ES modules** — the de-monolithing is done and
   behavior-preserving. A follow-up could move `public/js/*` partials to true ES
   modules (`<script type="module">` + import/export) for explicit dependency
   wiring, with careful handling of the few inline `onclick` handlers that rely on
   globals (lightbox/command-palette) — expose those on `window`.
### Medium
2. **Web Preview deeper declutter** — further group the crowded meta-strip quick-key
   pills into a collapsible "Tools" section; add per-tab scroll/state preservation.
3. **Broaden accessibility pass** — ARIA live regions across dynamic panels, more form
   labels, and full modal focus-trap coverage beyond confirm/prompt; audit icon-only
   buttons for accessible names.
4. **Chat History** — pagination/virtual scroll + bulk export/delete + server-side search.

## Notes / conventions
- Keep the no-build-step vanilla JS model (no bundler). Classic `<script>` partials in
  `public/js/` (load order == original `app.js` order); CSS partials in `public/css/`
  (`<link>` order == original `style.css` order). To regenerate or re-verify the split,
  run `node scripts/split-frontend.mjs` / `node scripts/split-css.mjs`.
- Frontend lint: `eslint.config.js` has a `public/**` override (sourceType `script`,
  `no-unused-vars` off) because classic scripts share one global scope across files.
- Reuse the CSS design tokens in `:root` (public/css/base.css).
- Tool registration lives in `server/tools/index.js` (schema + `case` in executeTool).
- Capability/roadmap reference: `docs/CAPABILITY_REVIEW.md`.
