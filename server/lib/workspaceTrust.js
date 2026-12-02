/**
 * workspaceTrust.js — Per-item workspace tool trust policy & state.
 *
 * Ported from Sanuu7/AndroidHarness WorkspaceTrust.kt (#136):
 * trusts MCP servers, plugins, language servers, and plugin bin folders
 * individually by content hash so editing one item (or editing instructions)
 * never invalidates unrelated approved tools.
 */
import crypto from 'crypto';

export const TRUST_MODE = Object.freeze({
  ASK_CHANGES: 'ask_changes',
  ASK_NEW: 'ask_new',
  TRUST_ALL: 'trust_all',
  BLOCK_ALL: 'block_all',
});

export const ITEM_STATE = Object.freeze({
  APPROVED: 'approved',
  DECLINED: 'declined',
  NEW: 'new',
  CHANGED: 'changed',
  BLOCKED: 'blocked',
});

export const ITEM_KIND = Object.freeze({
  MCP_SERVER: 'mcp_server',
  PLUGIN: 'plugin',
  LANGUAGE_SERVER: 'language_server',
  PLUGIN_BIN: 'plugin_bin',
});

export function sha256Hex(text) {
  return crypto.createHash('sha256').update(String(text || '')).digest('hex');
}

/**
 * Build normalized trust items from workspace MCP servers, plugins, LSPs, and bins.
 * Notice that instructions/skills are NOT included, so editing AGENTS.md never
 * triggers a re-approval prompt.
 */
export function collectTrustItems({ servers = [], plugins = [], languageServers = [], pluginBins = [] } = {}) {
  const out = [];

  for (const s of servers) {
    if (!s || !s.name) continue;
    const body = [
      s.type || s.transport || 'stdio',
      s.command || '',
      JSON.stringify(s.args || []),
      s.url || '',
      JSON.stringify(s.env || {}),
      JSON.stringify(s.headers || {}),
    ].join('\u0000');
    const summary = s.url || [s.command, ...(Array.isArray(s.args) ? s.args : [])].filter(Boolean).join(' ');
    out.push({
      key: `server:${s.name}`,
      kind: ITEM_KIND.MCP_SERVER,
      name: s.name,
      hash: sha256Hex(body),
      summary: summary || s.type || 'stdio',
    });
  }

  for (const p of plugins) {
    if (!p || !p.name) continue;
    const hooks = Array.isArray(p.hooks) ? [...p.hooks].sort().join(',') : '';
    const cmds = Array.isArray(p.commands)
      ? p.commands.map(c => `${c.event || ''}\u0000${c.command || ''}`).join('\n')
      : '';
    const body = `${p.root || ''}\n${hooks}\n${p.script || ''}\n${cmds}`;
    out.push({
      key: `plugin:${p.name}`,
      kind: ITEM_KIND.PLUGIN,
      name: p.name,
      hash: sha256Hex(body),
      summary: hooks || p.root || 'workspace plugin',
    });
  }

  for (const lsp of languageServers) {
    if (!lsp || !lsp.name) continue;
    const body = `${lsp.command || ''}\u0000${JSON.stringify(lsp.args || [])}\u0000${JSON.stringify(lsp.env || {})}`;
    out.push({
      key: `lsp:${lsp.name}`,
      kind: ITEM_KIND.LANGUAGE_SERVER,
      name: lsp.name,
      hash: sha256Hex(body),
      summary: [lsp.command, ...(Array.isArray(lsp.args) ? lsp.args : [])].filter(Boolean).join(' '),
    });
  }

  for (const bin of pluginBins) {
    if (!bin) continue;
    out.push({
      key: `bin:${bin}`,
      kind: ITEM_KIND.PLUGIN_BIN,
      name: String(bin).split(/[/\\]/).pop() || bin,
      hash: sha256Hex(bin),
      summary: String(bin),
    });
  }

  return out;
}

export function createEmptyTrustRecord(mode = TRUST_MODE.ASK_CHANGES) {
  return {
    mode: Object.values(TRUST_MODE).includes(mode) ? mode : TRUST_MODE.ASK_CHANGES,
    items: {}, // key -> hash
    declined: {}, // key -> hash
    updatedAt: Date.now(),
  };
}

export function getTrustItemState(item, record) {
  const rec = record || createEmptyTrustRecord();
  const mode = rec.mode || TRUST_MODE.ASK_CHANGES;
  if (mode === TRUST_MODE.TRUST_ALL) return ITEM_STATE.APPROVED;
  if (mode === TRUST_MODE.BLOCK_ALL) return ITEM_STATE.BLOCKED;

  const approvedMap = rec.items || {};
  const declinedMap = rec.declined || {};

  if (mode === TRUST_MODE.ASK_NEW) {
    if (Object.prototype.hasOwnProperty.call(approvedMap, item.key)) return ITEM_STATE.APPROVED;
    if (Object.prototype.hasOwnProperty.call(declinedMap, item.key)) return ITEM_STATE.DECLINED;
    return ITEM_STATE.NEW;
  }

  // ASK_CHANGES
  if (approvedMap[item.key] === item.hash) return ITEM_STATE.APPROVED;
  if (declinedMap[item.key] === item.hash) return ITEM_STATE.DECLINED;
  if (
    Object.prototype.hasOwnProperty.call(approvedMap, item.key) ||
    Object.prototype.hasOwnProperty.call(declinedMap, item.key)
  ) {
    return ITEM_STATE.CHANGED;
  }
  return ITEM_STATE.NEW;
}

export function isTrustItemApproved(item, record) {
  return getTrustItemState(item, record) === ITEM_STATE.APPROVED;
}

export function getPendingTrustItems(items, record) {
  const rec = record || createEmptyTrustRecord();
  if (rec.mode === TRUST_MODE.BLOCK_ALL) return [];
  return items.filter(it => {
    const st = getTrustItemState(it, rec);
    return st === ITEM_STATE.NEW || st === ITEM_STATE.CHANGED;
  });
}

export function approveTrustItems(record, items, now = Date.now()) {
  const rec = record || createEmptyTrustRecord();
  const nextItems = { ...(rec.items || {}) };
  const nextDeclined = { ...(rec.declined || {}) };
  for (const it of items) {
    nextItems[it.key] = it.hash;
    delete nextDeclined[it.key];
  }
  return { ...rec, items: nextItems, declined: nextDeclined, updatedAt: now };
}

export function declineTrustItems(record, items, now = Date.now()) {
  const rec = record || createEmptyTrustRecord();
  const nextItems = { ...(rec.items || {}) };
  const nextDeclined = { ...(rec.declined || {}) };
  for (const it of items) {
    nextDeclined[it.key] = it.hash;
    delete nextItems[it.key];
  }
  return { ...rec, items: nextItems, declined: nextDeclined, updatedAt: now };
}

export function forgetTrustItems(record, keys = null, now = Date.now()) {
  const rec = record || createEmptyTrustRecord();
  if (!keys) {
    return { ...rec, items: {}, declined: {}, updatedAt: now };
  }
  const keySet = new Set(keys);
  const nextItems = { ...(rec.items || {}) };
  const nextDeclined = { ...(rec.declined || {}) };
  for (const k of keySet) {
    delete nextItems[k];
    delete nextDeclined[k];
  }
  return { ...rec, items: nextItems, declined: nextDeclined, updatedAt: now };
}
