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
class PersistentAgentMemory {
  constructor(dataDir = null) {
    this.dataDir = dataDir || getUserDataDir(process.cwd());
    this.memoryFile = path.join(this.dataDir, 'memory.json');
    this.entries = [];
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

  /** Load entries from disk. Corrupt/partial data is tolerated. */
  load() {
    try {
      if (fs.existsSync(this.memoryFile)) {
        const raw = fs.readFileSync(this.memoryFile, 'utf-8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.entries = parsed.filter(
            e => e && typeof e === 'object' && typeof e.content === 'string',
          );
        }
      }
    } catch (e) {
      this.entries = [];
    }
    if (!this.entries.length) this.ensureFile();
  }

  /** Persist the current in-memory state to disk. */
  saveFile() {
    try {
      if (!fs.existsSync(this.dataDir)) fs.mkdirSync(this.dataDir, { recursive: true });
      fs.writeFileSync(this.memoryFile, JSON.stringify(this.entries, null, 2), 'utf-8');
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

  /**
   * Store a memory entry.
   * @param {object} opts
   * @param {string} opts.content      The fact / decision / convention text.
   * @param {string[]} [opts.tags]    Optional tags.
   * @param {number} [opts.importance] 1 (low) .. 5 (critical). Default 3.
   * @param {string} [opts.scope]     Workspace path the memory applies to.
   */
  add({ content, tags = [], importance = 3, scope = null } = {}) {
    if (!content || typeof content !== 'string') {
      return { error: 'Memory content must be a non-empty string.' };
    }
    const importanceNum = Math.max(1, Math.min(5, Number(importance) || 3));
    const entry = {
      id: this._nextId(),
      content: content.slice(0, 2000),
      tags: Array.isArray(tags) ? tags.filter(t => typeof t === 'string').slice(0, 20) : [],
      importance: importanceNum,
      scope: scope || null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      refCount: 0,
    };
    this.entries.push(entry);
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
  recall(query = '', { limit = 5, scope = null, minImportance = 1 } = {}) {
    if (this.entries.length === 0) return { success: true, results: [] };
    const queryTerms = this._tokenize(query);

    const scored = this.entries
      .map(e => {
        // Scope filter (only if a scope was requested).
        if (scope && e.scope && e.scope !== scope) return null;
        if (e.importance < minImportance) return null;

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

        const recencyScore = this._recency(e.createdAt); // 0..1
        const score = contentOverlap * 1.0 + tagBonus * 1.4 + recencyScore * 0.2 + e.importance * 0.3;
        return { entry: e, score };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score);

    const results = scored.slice(0, limit).map(s => {
      const e = s.entry;
      return {
        id: e.id,
        content: e.content,
        tags: e.tags,
        importance: e.importance,
        scope: e.scope,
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

  /** List all entries, optionally filtered by tag. */
  list({ tag = null, limit = 100 } = {}) {
    let out = [...this.entries].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    if (tag) out = out.filter(e => e.tags.includes(tag));
    return out.slice(0, limit).map(e => ({
      id: e.id,
      content: e.content,
      tags: e.tags,
      importance: e.importance,
      scope: e.scope,
      createdAt: e.createdAt,
      refCount: e.refCount || 0,
    }));
  }

  stats() {
    const byImportance = {};
    for (const e of this.entries) {
      byImportance[e.importance] = (byImportance[e.importance] || 0) + 1;
    }
    return {
      total: this.entries.length,
      byImportance,
      file: this.memoryFile,
    };
  }

  /** Reset the store (test helper + explicit tool). */
  clear() {
    this.entries = [];
    this.saveFile();
    return { success: true, total: 0 };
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
