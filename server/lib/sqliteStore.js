/**
 * sqliteStore.js — Minimal WAL-backed SQLite store wrapper (node:sqlite).
 *
 * Hosted by the Neon P1-3 (SQLite WAL storage) work, but fully generic.
 *
 * Uses Node's built-in `node:sqlite` (DatabaseSync) so no native addon
 * dependency is introduced. Defaults to WAL journal mode with NORMAL
 * synchronous (durable + concurrent-friendly for a local single-process app)
 * and enables foreign keys. Callers pass a list of DDL migrations (CREATE
 * TABLE IF NOT EXISTS ...) executed at open time, making schema evolution
 * idempotent.
 */
import { DatabaseSync } from 'node:sqlite';
import fs from 'fs';
import path from 'path';

const DEFAULT_PRAGMAS = {
  journal_mode: 'WAL',
  synchronous: 'NORMAL',
  foreign_keys: 'ON',
};

export class SqliteStore {
  /**
   * @param {string|null} dbPath file path, or null for an in-memory DB
   * @param {object} [opts]
   * @param {string[]} [opts.migrations] DDL statements run at open time
   * @param {object} [opts.pragmas] override default PRAGMA values
   */
  constructor(dbPath, { migrations = [], pragmas = {} } = {}) {
    this.path = dbPath || null;
    this.memory = !dbPath;
    if (!this.memory) {
      const dir = path.dirname(dbPath);
      if (dir) {
        try {
          fs.mkdirSync(dir, { recursive: true });
        } catch {
          /* ignore */
        }
      }
    }

    this.db = new DatabaseSync(this.memory ? ':memory:' : dbPath);
    const pg = { ...DEFAULT_PRAGMAS, ...pragmas };
    for (const [k, v] of Object.entries(pg)) {
      if (v === undefined || v === null) continue;
      this.db.exec(`PRAGMA ${k}=${v}`);
    }
    for (const ddl of migrations) {
      this.db.exec(ddl);
    }
  }

  exec(sql, params = []) {
    return this.db.prepare(sql).run(...params);
  }

  get(sql, params = []) {
    return this.db.prepare(sql).get(...params);
  }

  all(sql, params = []) {
    return this.db.prepare(sql).all(...params);
  }

  prepare(sql) {
    return this.db.prepare(sql);
  }

  close() {
    try {
      this.db.close();
    } catch {
      /* ignore */
    }
  }
}
