# Phase 2 — Kickoff Plan: Component Library & Off-Thread Sanitized Rendering

**Status:** planning (slice 0 not started). Outlines how to break up
`index.html` (~3,578 lines) and `rendering.js` (322 lines, `renderMarkdown` +
`escapeHtml`) into encapsulated, testable components with a **single-boundary
sanitizer**.

---

## 1. Why this phase
- `index.html` is a monolithic 3.5k-line document mixing markup, inline scripts,
  and panel definitions.
- Rendering is spread across many classic scripts (`agent.js`, `app-extra.js`,
  `rendering.js`, …) that write HTML via string interpolation + `innerHTML`.
- A grep of `public/js` found **600+ `innerHTML` / template sites** — safe today
  largely because of consistent `escapeHtml()` use, but the discipline is
  implicit and not enforced by a single choke point.
- The migration substrate (Phase 1) gives us a testable module boundary; Phase 2
  gives rendering the same treatment.

## 2. Goals
1. **One sanitizer choke point** — all HTML entering the DOM goes through a
   single, audited module (no ad-hoc `innerHTML`).
2. **Encapsulated components** — each major UI panel/region is a self-contained,
   testable component (Lit + Signals).
3. **Off-thread sanitized rendering** — heavy markup builders (markdown,
   tool-output cards, tables) are pure, unit-testable functions that never touch
   the DOM; the DOM boundary is thin.
4. **No UX regression** — pixel/behavior parity with today's UI at each slice.

## 3. Key decisions (with rationale)

| Decision | Choice | Trade-offs |
|---|---|---|
| Component runtime | **Lit + Signals** (+ `@lit/localize` later) | Lightweight, no virtual-DOM diffing overhead, web-component-based, first-class integration with `<agent-widget>` / custom elements. Preact+Signals is the fallback if team prefers a React-like model. |
| Sanitizer | **DOMPurify** as the single boundary (trusted types where available) | Established, hardened; provides allow-list config; avoids hand-rolled sanitizers. We keep `escapeHtml` for inline escaping *inside* the boundary. |
| Testing | `node:test` for all pure render functions; Playwright smoke for DOM-boundary integration | Matches existing `node --test` convention; no new runner. |
| Delivery | Slice-by-slice under the existing **feature-flag gate** (Phase 1 flags) | Each slice flips independently; regression is isolated. |

Decisions marked **needs-owner confirmation** (D1 runtime, D2 sanitizer) should
be ratified in the first kickoff meeting.

## 4. Architecture target

```
public/src/render/
  sanitize.js        <- SINGLE boundary: sanitize(str, allowlist) -> safe HTML
  escape.js          <- escapeHtml / escapeJs / escapeAttr (pure)
  markdown.js        <- renderMarkdown -> AST -> HTML (pure, no DOM)
  toolOutput.js      <- tool-result card builders (pure)
  components/
    chatBubble.js    <- <chat-bubble>
    toolCard.js      <- <tool-card>
    thinkingBlock.js <- <thinking-block>
    fileTree.js      <- <file-tree>
    ...
  index.js           <- registers custom elements, wires to substrate events
```

- Components receive **data** (plain objects) + emit **events**; they never call
  `fetch`, `ws`, or global state directly — they talk to the substrate.
- The browser/browser `innerHTML` is banned except inside `components/*` and via
  `sanitize.js`.

## 5. Slice plan (each slice is a milestone with invariants + regression gates)

### Slice 0 — Foundation: sanitizer + render test harness
- [x] Add `public/src/render/sanitize.js` (single boundary; fail-closed until an
      implementation is injected; adopts a global DOMPurify when present).
- [x] Add `public/src/render/escape.js` (`escapeHtml`/`escapeAttr`/`escapeJs`);
      classic scripts keep their local `escapeHtml` until they migrate.
- [x] Create `tests/render/` harness for pure render functions (10 tests: escape
      + sanitize fail-closed/injection/determinism).
- [x] **Audit (inventory):** per-file `innerHTML` counts compiled →
      `docs/render-innerhtml-audit.md` (~200 sites across 18 scripts; index.html
      has 24 inline `<script>` blocks). Site-by-site (a)/(b)/(c) tagging is the
      immediate next task; all (c) sites route through `sanitize` first.
- **Invariants:** sanitizer is the only module that may output raw HTML from
  untrusted input; all render tests green.
- **Gate:** `npm run build:ui` + `node --test` green; no existing UI change.
- [x] **D2 ratified:** `dompurify` + `jsdom` (dev) installed; vendored
      `public/vendor/dompurify/purify.min.js` and loaded via
      `public/index.html` so the browser exposes `window.DOMPurify`;
      `configureSanitizer` verified against the real DOMPurify (script/event-
      handler stripping + allow-list) in `tests/render/sanitize-dompurify.test.js`.
- [ ] Tag the 200 sites (a)/(b)/(c); migrate every (c) through `sanitize`.

### Slice 1 — Extract markdown renderer (highest leverage, most reuse)
- [x] Port `renderMarkdown` → `render/markdown.js` as a pure, injectable
      pipeline (`createMarkdownRenderer` with hooks: resolveMediaUrl, mermaid,
      chart, parseTable, onLinkPreview). Safe-by-construction (escapes
      untrusted input before injection).
- [~] Output routed through `sanitize.js` at the DOM boundary — **deferred to
      Slice 2**: the emitted HTML still uses inline `onclick` handlers that a
      DOMPurify sweep would strip; the sweep lands when components replace them.
- [x] Unit-tested (24 render tests green): fenced code (escapes embedded
      script), inline code, bold/italic/strike, links, lists, tables, images,
      think-box extraction, callouts, math, and XSS neutralization.
- [ ] Swap `rendering.js` to call the new module — **gated on a manual visual
      regression pass** (cannot be proven headless; deferred to keep the live
      chat renderer stable).
- **Gate:** existing chat render tests + manual chat smoke unchanged.

### Slice 2 — Chat bubbles & tool/tool cards as components
- [x] `<chat-bubble>`, `<tool-card>`, `<thinking-block>` custom elements under
      `public/src/render/components/`, registered via `installComponents(host)`
      (no global side effects; jsdom-testable). They render through the single
      `sanitize` boundary and wire interactions via `addEventListener` (copy /
      copy-output / keyboard-accessible toggle) — no inline `onclick`, so a
      DOMPurify sweep is now safe.
- [x] Event wiring: components emit `copy`, `copy-output`, `toggle`.
- [x] jsdom tests: registration, sanitization (script stripping), copy event
      payloads, error/tool-card variants, thinking-block collapse toggle +
      keyboard handling. 28 render tests green.
- [ ] Replace `agent.js` bubble/card builders with the components — gated on a
      manual visual regression pass (same discipline as the rendering.js swap).
- **Gate:** message history renders identically; copy/lightbox still work.

### Slice 3 — Panels split (index.html decomposition)
- [x] Inventory produced (`docs/indexhtml-panel-map.md`): 10 `tab-panel`
      sections (chat/history/files/terminal/diffs/preview/upstream/doctor/mcp/
      skills) with line spans, plus overlays (browser/empty/live/auth). Other
      UI (palette, gallery, settings) lives in dedicated modules.
- [x] Shell mechanism built + tested: `components/panels/index.js`
      (`createPanelShell`/`createAllPanelShells`) preserves the id/class/aria
      contract; jsdom tests + a live browser mount prove it builds detached
      without touching the live DOM.
- [ ] Each panel becomes a component file; `index.html` shrinks to a shell that
      imports/registers them.
- [ ] Keep `id`/class contract stable so CSS and existing JS selectors keep
      working during migration.
- **Gate:** panel-by-panel visual parity checklist + feature smoke.

### Slice 4 — Off-thread sanitized rendering
- [x] Markdown render moved into a dedicated worker: `worker/renderCore.js`
      (pure handler) + `worker/render.worker.js` (module worker host) +
      `render/renderWorkerClient.js` (promise client with main-thread fallback).
      Exposed under the flag as `substrate.renderTask` (T1.5f); main thread only
      does the thin DOM write via the sanitizer.
- [x] Unit tests: handler renders/errors/XSS-escapes; client uses the worker and
      falls back when the worker is unavailable.
- [x] Live-verified in-browser: worker reports ready; `renderTask` returns
      sanitized HTML off the critical path.
- [ ] Runtime profiling (time-to-first-bubble / 60fps on a long session) — a
      continuous measurement gate, not a one-shot flip; deferred to the visual/
      interaction profiling pass.
- **Gate:** no regression in scroll/typing latency; 60fps target on chat
      streaming.

### Slice 5 — Hardening & enforcement
- [x] Custom ESLint rule `harness/ban-innerhtml` (flat config): bans `innerHTML`
      outside `render/components/*` / `sanitize.js` / `escape.js` — severity
      error for the modern `public/src` tree, warn for legacy classic partials.
      Verified: clean on `public/src`; fires error on a violating file.
- [~] `escapeHtml` unification: the modern tree already routes through
      `render/escape.js`; two classic partials (`history.js`,
      `mcp-manager.js`) keep local definitions pending their component
      migration (classic `<script>` cannot import ESM).
- [x] Security regression tests (`tests/render/xss-vectors.test.js`): 8 payload
      battery through fail-closed sanitize, DOMPurify sanitize, markdown, and
      the components — no executable tags/attribute forms survive.
- **Gate:** lint + tests green ✅; secret_scan findings are confined to
      docs/example/fixture trees, none in render/worker code.

## 6. Cross-cutting
- **Accessibility (Phase 3 prep):** components use semantic elements + ARIA
  from the start; no keyboard traps.
- **Types:** add JSDoc `@typedef` for component props to ease later TS rollout.
- **Docs:** keep a `docs/render-components.md` index as components land.

## 7. First actions on kickoff
1. Ratify D1 (runtime) and D2 (sanitizer) in a 10-min decision.
2. Start **Slice 0**, step 4 (the `innerHTML` audit) — it produces the concrete
   worklist that drives every later slice.
3. Spin up the `node:test` render harness.
