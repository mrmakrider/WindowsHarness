import fs from 'fs';
import path from 'path';
import { getUserDataDir } from './userIdentity.js';

/**
 * BookmarkStore — "Saved answers" (upstream 3.2 parity).
 *
 * A compact store of bookmarked assistant answers. Keeps the original text so it
 * survives regenerating, editing, or rewinding a chat. Backed by a JSON file in
 * the git-ignored .harness-data/ directory. Fail-soft on disk errors and
 * tolerant of corrupt data.
 */
class BookmarkStore {
  constructor(dataDir = null) {
    this.dataDir = dataDir || getUserDataDir(process.cwd());
    this.file = path.join(this.dataDir, 'bookmarks.json');
    this.items = [];
    this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.file)) {
        const raw = fs.readFileSync(this.file, 'utf-8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.items = parsed.filter(
            (b) => b && typeof b === 'object' && typeof b.text === 'string' && typeof b.id === 'number',
          );
        }
      }
    } catch {
      this.items = [];
    }
  }

  save() {
    try {
      if (!fs.existsSync(this.dataDir)) fs.mkdirSync(this.dataDir, { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.items, null, 2), 'utf-8');
    } catch {
      /* fail soft */
    }
  }

  _nextId() {
    let max = 0;
    for (const b of this.items) if (typeof b.id === 'number' && b.id > max) max = b.id;
    return max + 1;
  }

  add({ text, conversationId = null, messageId = null, source = null } = {}) {
    if (typeof text !== 'string' || !text.trim()) return { error: 'Bookmark text must be a non-empty string.' };
    const item = {
      id: this._nextId(),
      text: text.trim().slice(0, 20000),
      conversationId,
      messageId,
      source,
      createdAt: new Date().toISOString(),
    };
    this.items.unshift(item);
    this.save();
    return { success: true, bookmark: item };
  }

  list({ limit = 500 } = {}) {
    return this.items.slice(0, limit).map((b) => ({ ...b }));
  }

  remove(id) {
    const before = this.items.length;
    this.items = this.items.filter((b) => b.id !== Number(id));
    const removed = this.items.length < before;
    if (removed) this.save();
    return { success: removed };
  }

  stats() {
    return { total: this.items.length, file: this.file };
  }
}

export const bookmarkStore = new BookmarkStore();
export default BookmarkStore;
