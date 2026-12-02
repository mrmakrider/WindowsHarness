import fs from 'fs';
import path from 'path';
import { getUserDataDir } from './lib/userIdentity.js';

/**
 * PersistentAgentMemory
 *
 * A lightweight, durable, cross-session memory store for the agent.
 * Modern autonomous agents need to recall decisions, conventions, and facts
 * across runs without re-discovering them. This store persists entries to a
 * JSON file (git-ignored under `.harness-data/`) and supports keyword/tag
 * relevance scoring, recency ranking, and per-workspace scoping.
 *
 * Design notes:
 *  - Synchronous, dependency-free, and file-backed => trivially testable.
 *  - Entries are soft-state: a malformed entry is skipped, never fatal.
 *  - Relevance uses a deterministic token-overlap score so retrieval is
 *    stable and unit-testable (no external embeddings required).
 */
export const BUILTIN_MEMORY_FOLDERS = Object.freeze(['profile', 'preference', 'project', 'decision', 'fact']);
const MAX_CUSTOM_FOLDERS = 50;
const MAX_FOLDER_NAME = 40;
const MAX_KEYWORDS = 12;
const MAX_KEYWORD_LEN = 40;

const GRAPH_STOPWORDS = new Set(
  'about,after,again,also,always,because,been,before,being,could,does,doing,each,every,from,have,having,into,just,like,made,make,more,most,much,must,never,only,other,over,same,should,some,such,than,that,their,them,then,there,these,they,thing,things,this,those,through,uses,using,very,want,wants,were,what,when,where,which,while,will,with,would,your,user,users,prefers,prefer'.split(
    ',',
  ),
);

export function normalizeKeywords(raw) {
  const list = Array.isArray(raw)
    ? raw
    : String(raw || '')
        .split(/[,;\n]+/);
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const clean = String(item || '')
      .trim()
      .toLowerCase()
      .replace(/^[.!?]+|[.!?]+$/g, '')
      .slice(0, MAX_KEYWORD_LEN);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= MAX_KEYWORDS) break;
  }
  return out;
}

export function keywordHitsQuery(keywords = [], query = '') {
  if (!Array.isArray(keywords) || keywords.length === 0 || !query) return 0;
  const lower = String(query).toLowerCase();
  let hits = 0;
  for (const kw of keywords) {
    const k = String(kw || '').trim().toLowerCase();
    if (!k) continue;
    const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<![a-z0-9_])${escaped}(?![a-z0-9_])`, 'i');
    if (re.test(lower)) hits++;
  }
  return hits;
}

export function normalizeFolderName(raw, fallback = 'fact') {
  const clean = String(raw || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return fallback;
  const lower = clean.toLowerCase();
  const singular = lower.endsWith('s') ? lower.slice(0, -1) : lower;
  if (BUILTIN_MEMORY_FOLDERS.includes(lower)) return lower;
  if (BUILTIN_MEMORY_FOLDERS.includes(singular)) return singular;
  return clean.replace(/,/g, '').slice(0, MAX_FOLDER_NAME);
}

class PersistentAgentMemory {
  constructor(dataDir = null, opts = {}) {
    this.dataDir = dataDir || getUserDataDir(process.cwd());
    this.memoryFile = path.join(this.dataDir, 'memory.json');
    this.foldersFile = path.join(this.dataDir, 'memory-folders.json');
    this.entries = [];
    this.folderMeta = {}; // folderKey -> { name, allowedAgents: string[] }
    // Optional cap on total entries (0/undefined = unlimited). When exceeded the
    // least-important, oldest entries are evicted first.
    this.maxEntries = opts.maxEntries || Number(process.env.MEMORY_MAX_ENTRIES) || 0;
    this.load();
  }

  /** Ensure the backing store exists. */
  ensureFile() {
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true });
    }
    if (!fs.existsSync(this.memoryFile)) {
      fs.writeFileSync(this.memoryFile, '[]', 'utf-8');
    }
  }

  /** Load entries + folder metadata from disk. Corrupt/partial data is tolerated. */
  load() {
    try {
      if (fs.existsSync(this.memoryFile)) {
        const raw = fs.readFileSync(this.memoryFile, 'utf-8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.entries = parsed.filter(e => e && typeof e === 'object' && typeof e.content === 'string');
        }
      }
    } catch (e) {
      this.entries = [];
    }
    try {
      if (fs.existsSync(this.foldersFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.foldersFile, 'utf-8'));
        if (parsed && typeof parsed === 'object') this.folderMeta = parsed;
      }
    } catch {
      this.folderMeta = {};
    }
    if (!this.entries.length) this.ensureFile();
  }

  /** Persist the current in-memory state to disk. */
  saveFile() {
    try {
      if (!fs.existsSync(this.dataDir)) fs.mkdirSync(this.dataDir, { recursive: true });
      fs.writeFileSync(this.memoryFile, JSON.stringify(this.entries, null, 2), 'utf-8');
      fs.writeFileSync(this.foldersFile, JSON.stringify(this.folderMeta, null, 2), 'utf-8');
    } catch (e) {
      // Fail soft: never crash the agent because memory could not persist.
    }
  }

  _nextId() {
    // Compact integer ids that never collide with previously removed ones.
    let max = 0;
    for (const e of this.entries) {
      if (typeof e.id === 'number' && e.id > max) max = e.id;
    }
    return max + 1;
  }

  /** Configurable cap: evict lowest-importance/oldest when the store exceeds maxEntries. */
  setMaxEntries(n) {
    this.maxEntries = Math.max(0, Number(n) || 0);
    if (this.maxEntries > 0) this._enforceLimit();
    this.saveFile();
    return { success: true, maxEntries: this.maxEntries };
  }

  _enforceLimit() {
    if (this.maxEntries <= 0 || this.entries.length <= this.maxEntries) return;
    const sorted = [...this.entries].sort((a, b) => {
      const byImp = (a.importance || 3) - (b.importance || 3);
      if (byImp !== 0) return byImp;
      return new Date(a.createdAt) - new Date(b.createdAt);
    });
    const keepIds = new Set(sorted.slice(-this.maxEntries).map(e => e.id));
    this.entries = this.entries.filter(e => keepIds.has(e.id));
  }

  /**
   * Store a memory entry.
   * @param {object} opts
   * @param {string} opts.content      The fact / decision / convention text.
   * @param {string[]} [opts.tags]    Optional tags.
   * @param {number} [opts.importance] 1 (low) .. 5 (critical). Default 3.
   * @param {string} [opts.scope]     Workspace path the memory applies to.
   */
  add({
    content,
    tags = [],
    importance = 3,
    scope = null,
    section = 'shared',
    folder = 'fact',
    keywords = [],
    onlyWhenTriggered = false,
    pinned = false,
  } = {}) {
    if (!content || typeof content !== 'string') {
      return { error: 'Memory content must be a non-empty string.' };
    }
    const importanceNum = Math.max(1, Math.min(5, Number(importance) || 3));
    const sectionName = ['chat', 'code', 'shared'].includes(section) ? section : 'shared';
    const folderName = normalizeFolderName(folder, 'fact');
    const cleanKeywords = normalizeKeywords(keywords);
    this._ensureCustomFolder(folderName);
    const entry = {
      id: this._nextId(),
      content: content.slice(0, 2000),
      tags: Array.isArray(tags) ? tags.filter(t => typeof t === 'string').slice(0, 20) : [],
      importance: importanceNum,
      scope: scope || null,
      section: sectionName,
      folder: folderName,
      keywords: cleanKeywords,
      onlyWhenTriggered: Boolean(onlyWhenTriggered),
      pinned: Boolean(pinned),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      refCount: 0,
    };
    this.entries.push(entry);
    if (this.maxEntries > 0) this._enforceLimit();
    this.saveFile();
    return { success: true, id: entry.id, entry };
  }

  /** Convenience: upsert by id (used by tools that pass an existing id). */
  update(id, patch) {
    const idx = this.entries.findIndex(e => e.id === Number(id));
    if (idx === -1) return { error: `Memory entry ${id} not found.` };
    const e = this.entries[idx];
    if (typeof patch.content === 'string') e.content = patch.content.slice(0, 2000);
    if (Array.isArray(patch.tags)) e.tags = patch.tags.slice(0, 20);
    if (typeof patch.importance === 'number') {
      e.importance = Math.max(1, Math.min(5, patch.importance));
    }
    if (typeof patch.folder === 'string') {
      e.folder = normalizeFolderName(patch.folder, e.folder || 'fact');
      this._ensureCustomFolder(e.folder);
    }
    if (patch.keywords !== undefined) e.keywords = normalizeKeywords(patch.keywords);
    if (typeof patch.onlyWhenTriggered === 'boolean') e.onlyWhenTriggered = patch.onlyWhenTriggered;
    if (typeof patch.pinned === 'boolean') e.pinned = patch.pinned;
    if (['chat', 'code', 'shared'].includes(patch.section)) e.section = patch.section;
    e.updatedAt = new Date().toISOString();
    this.saveFile();
    return { success: true, entry: e };
  }

  /** Remove an entry by id. */
  remove(id) {
    const before = this.entries.length;
    this.entries = this.entries.filter(e => e.id !== Number(id));
    const removed = this.entries.length < before;
    if (removed) this.saveFile();
    return { success: removed, removed };
  }

  /**
   * Recall the most relevant memories for a query.
   * Scoring = tag match bonus + content token-overlap + importance/recency.
   */
  recall(
    query = '',
    { limit = 5, scope = null, minImportance = 1, section = null, folder = null, agentId = null, tokenBudget = 0, respectWorldBook = false } = {},
  ) {
    if (this.entries.length === 0) return { success: true, results: [] };
    const queryTerms = this._tokenize(query);

    const scored = this.entries
      .map(e => {
        // Scope filter (only if a scope was requested).
        if (scope && e.scope && e.scope !== scope) return null;
        if (section && e.section !== section) return null;
        const entryFolder = e.folder || 'fact';
        if (folder && entryFolder.toLowerCase() !== String(folder).trim().toLowerCase()) return null;
        if (e.importance < minImportance) return null;

        // Folder agent scoping (if folder is limited to specific agents)
        const fMeta = this.folderMeta[entryFolder.toLowerCase()];
        if (agentId && Array.isArray(fMeta?.allowedAgents) && fMeta.allowedAgents.length > 0) {
          if (!fMeta.allowedAgents.includes(agentId)) return null;
        }

        const kwHits = keywordHitsQuery(e.keywords || [], query);
        // World-book mode (#11ac5f62): keep out of auto-recalled prompt until trigger words match
        if (respectWorldBook && e.onlyWhenTriggered && kwHits === 0) {
          return null;
        }

        const contentTerms = this._tokenize(e.content);
        const contentOverlap = this._overlap(queryTerms, contentTerms);

        let tagBonus = 0;
        if (queryTerms.length) {
          for (const t of e.tags) {
            const tt = t.toLowerCase();
            if (queryTerms.includes(tt) || queryTerms.some(q => tt.includes(q) || q.includes(tt))) {
              tagBonus += 2;
            }
          }
        }

        const pinBoost = e.pinned ? 5.0 : 0;
        const triggerBoost = kwHits * 3.5;
        const recencyScore = this._recency(e.createdAt); // 0..1
        const score =
          pinBoost + triggerBoost + contentOverlap * 1.0 + tagBonus * 1.4 + recencyScore * 0.2 + e.importance * 0.3;
        return { entry: e, score, triggerMatched: kwHits > 0 };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score);

    const selected = [];
    let usedTokens = 0;
    for (const s of scored) {
      if (selected.length >= limit) break;
      const estTokens = Math.ceil((s.entry.content.length + 32) / 4);
      if (tokenBudget > 0 && selected.length > 0 && usedTokens + estTokens > tokenBudget) {
        continue;
      }
      usedTokens += estTokens;
      selected.push(s);
    }

    const results = selected.map(s => {
      const e = s.entry;
      return {
        id: e.id,
        content: e.content,
        tags: e.tags,
        importance: e.importance,
        scope: e.scope,
        section: e.section || 'shared',
        folder: e.folder || 'fact',
        keywords: e.keywords || [],
        onlyWhenTriggered: Boolean(e.onlyWhenTriggered),
        pinned: Boolean(e.pinned),
        triggerMatched: s.triggerMatched,
        createdAt: e.createdAt,
        score: Math.round(s.score * 100) / 100,
      };
    });

    // Touch refCount for the recalled entries (light usage tracking).
    for (const r of results) {
      const idx = this.entries.findIndex(e => e.id === r.id);
      if (idx !== -1) {
        this.entries[idx].refCount = (this.entries[idx].refCount || 0) + 1;
      }
    }
    this.saveFile();

    return { success: true, results };
  }

  /** List all entries, optionally filtered by tag, section, or folder. */
  list({ tag = null, limit = 100, section = null, folder = null } = {}) {
    let out = [...this.entries].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    if (tag) out = out.filter(e => e.tags.includes(tag));
    if (section) out = out.filter(e => e.section === section);
    if (folder) out = out.filter(e => (e.folder || 'fact').toLowerCase() === String(folder).trim().toLowerCase());
    return out.slice(0, limit).map(e => ({
      id: e.id,
      content: e.content,
      tags: e.tags,
      importance: e.importance,
      scope: e.scope,
      section: e.section || 'shared',
      folder: e.folder || 'fact',
      keywords: e.keywords || [],
      onlyWhenTriggered: Boolean(e.onlyWhenTriggered),
      pinned: Boolean(e.pinned),
      createdAt: e.createdAt,
      refCount: e.refCount || 0,
    }));
  }

  _ensureCustomFolder(folderName) {
    const key = String(folderName || '').toLowerCase();
    if (!key || BUILTIN_MEMORY_FOLDERS.includes(key)) return;
    if (!this.folderMeta[key]) {
      const customCount = Object.keys(this.folderMeta).filter(k => !BUILTIN_MEMORY_FOLDERS.includes(k)).length;
      if (customCount >= MAX_CUSTOM_FOLDERS) return;
      this.folderMeta[key] = { name: folderName, allowedAgents: [] };
    }
  }

  listFolders() {
    const counts = new Map();
    for (const b of BUILTIN_MEMORY_FOLDERS) counts.set(b, { name: b, builtin: true, count: 0, allowedAgents: [] });
    for (const [k, meta] of Object.entries(this.folderMeta)) {
      if (!counts.has(k)) {
        counts.set(k, {
          name: meta.name || k,
          builtin: BUILTIN_MEMORY_FOLDERS.includes(k),
          count: 0,
          allowedAgents: Array.isArray(meta.allowedAgents) ? meta.allowedAgents : [],
        });
      } else if (Array.isArray(meta.allowedAgents)) {
        counts.get(k).allowedAgents = meta.allowedAgents;
      }
    }
    for (const e of this.entries) {
      const f = (e.folder || 'fact').toLowerCase();
      if (!counts.has(f)) counts.set(f, { name: e.folder || f, builtin: false, count: 0, allowedAgents: [] });
      counts.get(f).count += 1;
    }
    return Array.from(counts.values());
  }

  createFolder(rawName, allowedAgents = []) {
    const name = normalizeFolderName(rawName, '');
    if (!name) return { error: 'Folder name is required.' };
    const key = name.toLowerCase();
    if (BUILTIN_MEMORY_FOLDERS.includes(key)) return { error: `"${name}" is already a built-in folder.` };
    const customCount = Object.keys(this.folderMeta).filter(k => !BUILTIN_MEMORY_FOLDERS.includes(k)).length;
    if (!this.folderMeta[key] && customCount >= MAX_CUSTOM_FOLDERS) {
      return { error: `Maximum of ${MAX_CUSTOM_FOLDERS} custom folders reached.` };
    }
    this.folderMeta[key] = {
      name,
      allowedAgents: Array.isArray(allowedAgents) ? allowedAgents.map(a => String(a).trim()).filter(Boolean) : [],
    };
    this.saveFile();
    return { success: true, folder: this.folderMeta[key] };
  }

  deleteFolder(rawName, { moveTo = 'fact', deleteEntries = false } = {}) {
    const key = String(rawName || '').trim().toLowerCase();
    if (!key || BUILTIN_MEMORY_FOLDERS.includes(key)) {
      return { error: 'Cannot delete a built-in folder.' };
    }
    if (deleteEntries) {
      this.entries = this.entries.filter(e => (e.folder || 'fact').toLowerCase() !== key);
    } else {
      const target = normalizeFolderName(moveTo, 'fact');
      for (const e of this.entries) {
        if ((e.folder || 'fact').toLowerCase() === key) e.folder = target;
      }
    }
    delete this.folderMeta[key];
    this.saveFile();
    return { success: true };
  }

  moveEntries(ids = [], targetFolder = 'fact') {
    const idSet = new Set((Array.isArray(ids) ? ids : []).map(Number));
    const folder = normalizeFolderName(targetFolder, 'fact');
    this._ensureCustomFolder(folder);
    let moved = 0;
    for (const e of this.entries) {
      if (idSet.has(e.id)) {
        e.folder = folder;
        e.updatedAt = new Date().toISOString();
        moved++;
      }
    }
    if (moved > 0) this.saveFile();
    return { success: true, moved, folder };
  }

  deleteEntries(ids = []) {
    const idSet = new Set((Array.isArray(ids) ? ids : []).map(Number));
    const before = this.entries.length;
    this.entries = this.entries.filter(e => !idSet.has(e.id));
    const removed = before - this.entries.length;
    if (removed > 0) this.saveFile();
    return { success: true, removed };
  }

  /**
   * Build a Memory Map graph (#139) grouping entries by folder hubs and linking
   * memories that share trigger words or significant topic words.
   */
  buildGraph() {
    const folders = this.listFolders().filter(f => f.count > 0);
    const hubs = folders.map((f, idx) => ({ id: f.name.toLowerCase(), name: f.name, count: f.count, index: idx }));
    const hubByKey = new Map(hubs.map(h => [h.id, h.index]));

    const nodes = this.entries.map((e, i) => ({
      index: i,
      id: e.id,
      content: e.content,
      folder: e.folder || 'fact',
      keywords: e.keywords || [],
      pinned: Boolean(e.pinned),
      importance: e.importance || 3,
      hubIndex: hubByKey.get((e.folder || 'fact').toLowerCase()) ?? 0,
    }));

    if (nodes.length < 2) return { hubs, nodes, links: [] };

    const topicSets = this.entries.map(e => {
      const words = String(e.content || '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(w => w.length >= 4 && !GRAPH_STOPWORDS.has(w) && !/^\d+$/.test(w))
        .map(w => (w.length > 5 && w.endsWith('s') ? w.slice(0, -1) : w));
      return new Set(words);
    });
    const kwSets = this.entries.map(e => new Set((e.keywords || []).map(k => k.toLowerCase())));

    const links = [];
    const seenPairs = new Set();
    for (let i = 0; i < nodes.length; i++) {
      const scored = [];
      for (let j = 0; j < nodes.length; j++) {
        if (i === j) continue;
        let sharedTopic = 0;
        for (const w of topicSets[i]) if (topicSets[j].has(w)) sharedTopic++;
        let sharedKw = 0;
        for (const k of kwSets[i]) if (kwSets[j].has(k)) sharedKw++;
        if (sharedTopic === 0 && sharedKw === 0) continue;
        const union = Math.max(1, topicSets[i].size + topicSets[j].size - sharedTopic);
        const strength = Math.min(1, sharedTopic / union + (sharedKw > 0 ? 0.45 + 0.1 * (sharedKw - 1) : 0));
        if (strength >= 0.14) {
          scored.push({ j, strength, why: sharedKw > 0 ? 'keyword' : 'topic' });
        }
      }
      scored.sort((a, b) => b.strength - a.strength);
      for (const s of scored.slice(0, 3)) {
        const a = Math.min(i, s.j);
        const b = Math.max(i, s.j);
        const pairKey = `${a}:${b}`;
        if (!seenPairs.has(pairKey)) {
          seenPairs.add(pairKey);
          links.push({ a, b, strength: Math.round(s.strength * 100) / 100, why: s.why });
        }
      }
    }

    return { hubs, nodes, links };
  }

  stats() {
    const byImportance = {};
    const bySection = { chat: 0, code: 0, shared: 0 };
    for (const e of this.entries) {
      byImportance[e.importance] = (byImportance[e.importance] || 0) + 1;
      const s = e.section || 'shared';
      bySection[s] = (bySection[s] || 0) + 1;
    }
    return {
      total: this.entries.length,
      byImportance,
      bySection,
      maxEntries: this.maxEntries || null,
      file: this.memoryFile,
    };
  }

  /** Reset the store (test helper + explicit tool). */
  clear() {
    this.entries = [];
    this.saveFile();
    return { success: true, total: 0 };
  }

  /**
   * Consolidate related entries into digest entries. Originals are kept
   * (restorable), matching upstream's "originals stay restorable" behavior.
   * Returns the created digests.
   */
  consolidate({ section = null, minSimilarity = 0.3, limit = 100 } = {}) {
    let pool = this.entries;
    if (section) pool = pool.filter(e => e.section === section);
    if (pool.length < 2) return { success: true, digests: [], reviewed: 0, originalsKept: true };

    const groups = [];
    const used = new Set();
    for (const e of pool.slice(0, limit)) {
      if (used.has(e.id)) continue;
      const terms = this._tokenize(e.content);
      const group = [e];
      used.add(e.id);
      for (const other of pool) {
        if (used.has(other.id)) continue;
        const oTerms = this._tokenize(other.content);
        if (this._overlap(terms, oTerms) >= minSimilarity) {
          group.push(other);
          used.add(other.id);
        }
      }
      if (group.length >= 2) groups.push(group);
    }

    const digests = groups.map(group => {
      const ids = group.map(g => g.id);
      const title = group[0].tags[0] || 'Consolidated memory';
      const content = group.map(g => `- ${g.content}`).join('\n');
      const entry = {
        id: this._nextId(),
        content: content.slice(0, 4000),
        tags: ['consolidated', title].filter(Boolean).slice(0, 20),
        importance: Math.max(...group.map(g => g.importance)),
        scope: null,
        section: section || group[0].section || 'shared',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        refCount: 0,
        consolidatedFrom: ids,
      };
      this.entries.push(entry);
      return { id: entry.id, sourceIds: ids, content: entry.content, size: ids.length };
    });

    if (digests.length) this.saveFile();
    return { success: true, digests, reviewed: digests.length, originalsKept: true };
  }

  // ---- internal helpers ----

  _tokenize(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s_]/g, ' ')
      .split(/\s+/)
      .filter(t => t.length > 1)
      .slice(0, 60);
  }

  _overlap(a, b) {
    if (!a.length || !b.length) return 0;
    const setB = new Set(b);
    let count = 0;
    for (const t of a) if (setB.has(t)) count++;
    return count / Math.max(a.length, b.length, 1);
  }

  _recency(iso) {
    if (!iso) return 0;
    const then = new Date(iso).getTime();
    if (Number.isNaN(then)) return 0;
    const days = (Date.now() - then) / 86400000;
    if (days <= 0) return 1;
    return Math.max(0, 1 - days / 30); // half-life ~30 days
  }
}

export const agentMemory = new PersistentAgentMemory();
export default PersistentAgentMemory;
