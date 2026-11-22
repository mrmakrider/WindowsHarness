import fs from 'fs';
import path from 'path';

/**
 * CheckpointManager — per-turn undo tracking.
 *
 * Records the original content of every file before it is modified so a
 * turn can be rolled back. Supports optional on-disk persistence: when a
 * persistence directory is configured, each committed turn is written as
 * a JSON file and reloaded on startup, so undo survives a restart.
 */
export class CheckpointManager {
  constructor() {
    this.currentCheckpoint = null;
    this.history = []; // Array of { timestamp, turnId, sessionId, files: Map(filePath => originalContent) }
    this.persistenceDir = null;
    this.sessionScope = null; // sessionId currently being recorded (stack-safe)
    this._scopeStack = [];
  }

  /**
   * Scope checkpoint recording to a session. Use a stack so nested runs
   * (or concurrent sessions) don't clobber each other's scope. Returns a
   * function that restores the previous scope.
   * @param {string|null} sessionId
   */
  scopeTo(sessionId) {
    this._scopeStack.push(this.sessionScope);
    this.sessionScope = sessionId || null;
    return () => {
      this.sessionScope = this._scopeStack.pop() ?? null;
    };
  }

  /**
   * Enable on-disk persistence. Pass null (default) to keep everything
   * in memory (handy for tests and ephemeral sessions).
   * @param {string|null} dir
   */
  setPersistenceDir(dir) {
    this.persistenceDir = dir ? path.resolve(dir) : null;
    if (this.persistenceDir) {
      try {
        fs.mkdirSync(this.persistenceDir, { recursive: true });
        this.loadFromDisk();
      } catch (e) {
        console.warn('Checkpoint persistence dir unavailable:', e.message);
        this.persistenceDir = null;
      }
    }
  }

  loadFromDisk() {
    if (!this.persistenceDir) return;
    try {
      const files = fs.readdirSync(this.persistenceDir).filter(f => f.endsWith('.json'));
      files.sort();
      for (const f of files) {
        try {
          const data = JSON.parse(fs.readFileSync(path.join(this.persistenceDir, f), 'utf-8'));
          if (data && data.turnId && data.files) {
            const filesMap = new Map();
            for (const [fp, content] of Object.entries(data.files)) {
              filesMap.set(fp, content);
            }
            this.history.push({
              turnId: data.turnId,
              timestamp: data.timestamp,
              sessionId: data.sessionId || null,
              files: filesMap,
            });
          }
        } catch (e) {}
      }
      if (this.history.length > 25) {
        this.history = this.history.slice(-25);
      }
    } catch (e) {}
  }

  startTurn(turnId = `turn_${Date.now()}`) {
    this.currentCheckpoint = {
      turnId,
      timestamp: new Date().toISOString(),
      sessionId: this.sessionScope || null,
      files: new Map(),
    };
  }

  recordBeforeEdit(filePath) {
    if (!this.currentCheckpoint) {
      this.startTurn();
    }
    const resolved = path.resolve(filePath);
    if (!this.currentCheckpoint.files.has(resolved)) {
      let content = null;
      if (fs.existsSync(resolved)) {
        try {
          content = fs.readFileSync(resolved, 'utf-8');
        } catch (e) {
          content = null;
        }
      }
      this.currentCheckpoint.files.set(resolved, content);
    }
  }

  commitTurn() {
    if (this.currentCheckpoint && this.currentCheckpoint.files.size > 0) {
      this.history.push(this.currentCheckpoint);
      if (this.history.length > 25) {
        this.history.shift();
      }
      this.persistCheckpoint(this.currentCheckpoint);
    }
    this.currentCheckpoint = null;
  }

  persistCheckpoint(cp) {
    if (!this.persistenceDir) return;
    try {
      const filesObj = {};
      for (const [fp, content] of cp.files.entries()) {
        filesObj[fp] = content;
      }
      const safe = cp.turnId.replace(/[^a-zA-Z0-9_-]/g, '_');
      fs.writeFileSync(
        path.join(this.persistenceDir, `${Date.now()}_${safe}.json`),
        JSON.stringify({ turnId: cp.turnId, timestamp: cp.timestamp, files: filesObj }, null, 2),
        'utf-8',
      );
    } catch (e) {}
  }

  canUndo() {
    return this.history.length > 0;
  }

  getLastCheckpointFiles() {
    if (this.history.length === 0) return [];
    const last = this.history[this.history.length - 1];
    return Array.from(last.files.keys());
  }

  rollbackLastTurn(sessionId = null) {
    // Find the most recent turn belonging to the session (or any turn when no
    // session is given). Undoing is scoped so one run never reverts another
    // run's edits.
    let idx = this.history.length - 1;
    while (idx >= 0) {
      const t = this.history[idx];
      if (!sessionId || !t.sessionId || t.sessionId === sessionId) break;
      idx--;
    }
    if (idx < 0) {
      return { success: false, message: 'No file modifications recorded to undo' };
    }
    const last = this.history[idx];
    if (!last || last.files.size === 0) {
      return { success: false, message: 'No file modifications recorded to undo' };
    }
    this.history.splice(idx, 1);

    const reverted = [];
    for (const [filePath, originalContent] of last.files.entries()) {
      try {
        if (originalContent === null) {
          // File was created during this turn, revert by deleting
          if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
            reverted.push({ file: filePath, action: 'deleted' });
          }
        } else {
          // Restore prior content
          fs.writeFileSync(filePath, originalContent, 'utf-8');
          reverted.push({ file: filePath, action: 'restored' });
        }
      } catch (err) {
        reverted.push({ file: filePath, action: 'error', error: err.message });
      }
    }

    if (this.persistenceDir) {
      this.evictPersistedTurn(last.turnId);
    }

    return {
      success: true,
      turnId: last.turnId,
      timestamp: last.timestamp,
      reverted,
    };
  }

  evictPersistedTurn(turnId) {
    if (!this.persistenceDir) return;
    try {
      const files = fs.readdirSync(this.persistenceDir).filter(f => f.endsWith('.json'));
      for (const f of files) {
        try {
          const data = JSON.parse(fs.readFileSync(path.join(this.persistenceDir, f), 'utf-8'));
          if (data.turnId === turnId) {
            fs.unlinkSync(path.join(this.persistenceDir, f));
          }
        } catch (e) {}
      }
    } catch (e) {}
  }
}

export const checkpointManager = new CheckpointManager();
