# index.html Panel Map (Phase 2 · Slice 3)

Inventory of the major UI regions in `public/index.html` (~3,578 lines, 24
inline `<script>` blocks). This is the worklist for splitting the file into
panel components.

## Tab panels (`<section class="tab-panel" id="panel-…">`)
| Panel id | Start line | Role / notes |
|---|---:|---|
| `panel-chat` | 535 | Main agent chat (largest; bubbles, composer, conversations) |
| `panel-history` | 845 | Chat history list + header banner |
| `panel-files` | 918 | Files & editor |
| `panel-terminal` | 989 | Terminal |
| `panel-diffs` | 1027 | Changes & diffs |
| `panel-preview` | 1038 | Web preview |
| `panel-upstream` | 1321 | Repo sync / upstream |
| `panel-doctor` | 1382 | Diagnostics |
| `panel-mcp` | 1463 | MCP servers (header banner) |
| `panel-skills` | 1568 | Skills & tools (header banner) |

Each panel carries `role="tabpanel"` and `aria-labelledby="tab-<id>"`.

## Overlays / dialogs
| Element | Start line | Notes |
|---|---:|---|
| `<browserClickOverlay>` | 1238 | Interactive-elements overlay |
| `<browserEmptyOverlay>` | 1269 | Empty browser state |
| `<liveModeOverlay>` | 1749 | Live-mode modal |
| `<authOverlay>` | 3522 | Sign-in modal |

## Other UI (not section panels)
- Command palette, image gallery/lightbox, settings/workspace modals live in
  dedicated JS modules (`settings.js`, `workspace.js`, `lightbox.js`, …).

## Split strategy
1. `public/src/render/components/panels/index.js` provides `createPanelShell`
   — the structural `<section class="tab-panel" id="panel-x">…</section>`
   scaffold (preserves the id/class/aria contract so CSS + existing JS
   selectors keep working).
2. Migrate each panel's inner markup into a per-panel component function that
   renders via the sanitize boundary; the shell is the stable anchor.
3. Swaps are gated on a manual visual-regression pass (same discipline as
   `rendering.js` / `agent.js`).
