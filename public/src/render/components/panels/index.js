/**
 * panels/index.js — Panel shell scaffold (Phase 2 · Slice 3).
 *
 * Provides the structural anchor for the tab panels currently defined inline in
 * index.html (`<section class="tab-panel" id="panel-x" role="tabpanel"
 * aria-labelledby="tab-x">`). Keeping the id/class/aria contract identical
 * means CSS and existing JS selectors keep working as each panel's inner
 * markup migrates to a component.
 *
 * Documented in docs/indexhtml-panel-map.md.
 */

export const PANEL_IDS = [
  'chat',
  'history',
  'files',
  'terminal',
  'diffs',
  'preview',
  'upstream',
  'doctor',
  'mcp',
  'skills',
];

/** Create the shell section for a panel id. Never mutates the document. */
export function createPanelShell(doc, id) {
  if (typeof id !== 'string' || !id) {
    throw new TypeError('createPanelShell requires a panel id');
  }
  const sec = doc.createElement('section');
  sec.className = 'tab-panel';
  sec.id = `panel-${id}`;
  sec.setAttribute('role', 'tabpanel');
  sec.setAttribute('aria-labelledby', `tab-${id}`);
  return sec;
}

/**
 * Build all panel shells detached from the live document (for tests / future
 * injection). Returns a Map of id -> section element.
 */
export function createAllPanelShells(doc) {
  const out = new Map();
  for (const id of PANEL_IDS) out.set(id, createPanelShell(doc, id));
  return out;
}
