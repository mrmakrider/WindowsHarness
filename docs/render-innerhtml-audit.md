# innerHTML Audit (Phase 2 · Slice 0)

Inventory of raw-HTML construction sites that the single-boundary sanitizer must
eventually own. Metric: regex `innerHTML\s*=` per file in `public/js`, plus
inline `<script>` blocks in `public/index.html`.

## Per-file inventory
| `innerHTML` sites | File |
|---|---:|
| 33 | composer.js |
| 20 | workspace.js |
| 19 | sysinfo.js |
| 15 | history.js |
| 15 | agent.js |
| 15 | settings.js |
| 11 | browser.js |
| 10 | files.js |
| 9 | lightbox.js |
| 7 | imagegen.js |
| 7 | app-extra.js |
| 5 | media-library.js |
| 4 | diff.js |
| 4 | tabs.js |
| 4 | mcp-manager.js |
| 4 | core.js |
| 2 | liveMode.js |
| 1 | rendering.js |
| — | **200 total** across 18 classic scripts |

`public/index.html` also contains **24 inline `<script>` blocks** (one of the
monolith-decomposition targets in Slice 3).

## Classification (target)
- **(a) trusted-static** — literal HTML with no interpolated data (safe, but
  still prefer components in the end state).
- **(b) escaped interpolation** — variables wrapped in `escapeHtml(...)` /
  `escapeAttr(...)` / `escapeJs(...)`. Initial pass shows the large majority of
  sites (agent.js, rendering.js, app-extra.js, settings.js, …) already follow
  this discipline.
- **(c) unvalidated** — sites interpolating data *without* an escaping wrapper
  or event handlers built from string concatenation. These are the **first
  priority** to route through `sanitize`.

> Note: the per-file counts above are the inventory; the site-by-site
> (a)/(b)/(c) tagging is the immediate next task under Slice 0 — run for each
> file, mark tags, and open a worklist item for every (c).

## First actions
1. Install & configure **DOMPurify** (decision D2, ratified) and inject it via
   `configureSanitizer` from `public/src/render/sanitize.js`.
2. Tag all 200 sites (a)/(b)/(c); migrate every (c) through `sanitize` first.
3. Add the build-time ESLint rule banning `innerHTML` outside
   `public/src/render/components/*` and `public/src/render/sanitize.js`.
