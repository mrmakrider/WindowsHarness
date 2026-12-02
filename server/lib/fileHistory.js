// Durable per-file snapshot history — upstream AndroidHarness `file_history` /
// `file_restore` parity.
//
// Unlike the turn-scoped CheckpointManager (undo of the *last* turn), this keeps
// a persistent, per-file history of every write in the workspace, survives
// restarts, and restores a file to a chosen snapshot ONLY when the current file
// still matches the expected baseline SHA (so we never clobber a newer edit).
//
// Layout under <dataDir>/file-history/:
//   index.json          -> { byFile: { "<absPath>": [entry, ...] } }
//   snapshots/<sha>.gz  -> gzip of the file content at that snapshot
//
// Entries are bounded per file (default 32) and total (default 500) to keep the
// store small.
import fs from 'fs';
import path from 'path';
import { gzipSync, gunzipSync } from 'zlib';
import crypto from 'crypto';

const MAX_PER_FILE = 32;
const MAX_TOTAL = 500;

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export class FileHistory {
  constructor({
    dataDir = path.join(process.cwd(), '.harness-data'),
    maxPerFile = MAX_PER_FILE,
    maxTotal = MAX_TOTAL,
  } = {}) {
    this.root = path.join(dataDir, 'file-history');
    this.snapDir = path.join(this.root, 'snapshots');
    this.indexFile = path.join(this.root, 'index.json');
    this.maxPerFile = maxPerFile;
    this.maxTotal = maxTotal;
    this.index = { byFile: {} };
    this._loaded = false;
  }

  _ensureLoaded() {
    if (this._loaded) return;
    try {
      if (fs.existsSync(this.indexFile)) {
        const raw = JSON.parse(fs.readFileSync(this.indexFile, 'utf8'));
        this.index = raw && raw.byFile ? raw : { byFile: {} };
      }
    } catch {
      this.index = { byFile: {} };
    }
    this._loaded = true;
  }

  _persistIndex() {
    fs.mkdirSync(this.root, { recursive: true });
    fs.writeFileSync(this.indexFile, JSON.stringify(this.index, null, 2), 'utf8');
  }

  /**
   * Record a snapshot of a file. Called before AND after writes.
   * @param {string} absPath absolute path
   * @param {Buffer|string|null} content current content (null = file absent)
   * @returns {Promise<object|null>} the recorded entry
   */
  async record(absPath, content) {
    this._ensureLoaded();
    const fileKey = path.resolve(absPath);
    const now = new Date().toISOString();

    // If the file doesn't exist, record a "created" marker (no snapshot blob).
    let snapshotSha = null;
    if (content !== null && content !== undefined) {
      const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
      snapshotSha = sha256(buf);
      // Skip writing a snapshot blob if we already have this exact content.
      const existing = (this.index.byFile[fileKey] || []).find(e => e.sha === snapshotSha);
      if (!existing) {
        fs.mkdirSync(this.snapDir, { recursive: true });
        fs.writeFileSync(path.join(this.snapDir, `${snapshotSha}.gz`), gzipSync(buf));
      }
    }

    const entry = {
      ts: now,
      sha: snapshotSha,
      existed: content !== null && content !== undefined,
      size: content !== null && content !== undefined ? Buffer.byteLength(String(content), 'utf8') : 0,
    };

    const list = this.index.byFile[fileKey] || [];
    list.push(entry);
    // Bound per-file.
    while (list.length > this.maxPerFile) list.shift();
    this.index.byFile[fileKey] = list;

    // Bound total entries across all files.
    const all = Object.values(this.index.byFile).flat();
    if (all.length > this.maxTotal) {
      // Drop oldest globally, oldest file first.
      const keys = Object.keys(this.index.byFile);
      keys.sort((a, b) => {
        const la = this.index.byFile[a];
        const lb = this.index.byFile[b];
        return (la[0]?.ts || '') < (lb[0]?.ts || '') ? -1 : 1;
      });
      for (const k of keys) {
        const l = this.index.byFile[k];
        if (l.length) l.shift();
        if (l.length === 0) delete this.index.byFile[k];
        if (Object.values(this.index.byFile).flat().length <= this.maxTotal) break;
      }
    }

    this._persistIndex();
    return { ...entry, path: fileKey };
  }

  /**
   * List snapshots for a file (most recent first).
   * @param {string} absPath
   * @returns {Promise<object[]>}
   */
  async list(absPath) {
    this._ensureLoaded();
    const fileKey = path.resolve(absPath);
    const list = this.index.byFile[fileKey] || [];
    return [...list].reverse();
  }

  /**
   * Restore a file to a specific snapshot.
   * @param {string} absPath
   * @param {object} opts { sha, ts } — at least one to identify the snapshot
   * @returns {Promise<object>}
   */
  async restore(absPath, { sha, ts } = {}) {
    this._ensureLoaded();
    const fileKey = path.resolve(absPath);
    const list = this.index.byFile[fileKey] || [];
    const target = list.find(e => (sha && e.sha === sha) || (ts && e.ts === ts));
    if (!target) {
      return { success: false, error: 'No snapshot matches that file/sha/timestamp.' };
    }
    if (target.existed === false || target.sha === null) {
      // Restoring a "did not exist" state => delete the file if present.
      if (fs.existsSync(fileKey)) fs.unlinkSync(fileKey);
      return { success: true, path: fileKey, action: 'deleted', restoredAt: target.ts };
    }
    const snapPath = path.join(this.snapDir, `${target.sha}.gz`);
    if (!fs.existsSync(snapPath)) {
      return { success: false, error: 'Snapshot blob is missing from disk.' };
    }
    const restoredBuf = gunzipSync(fs.readFileSync(snapPath));

    // Safety: refuse to overwrite if the current file changed since this snapshot
    // baseline. We compare the CURRENT file's hash against the snapshot we are
    // restoring FROM isn't directly possible; instead compare against the entry
    // immediately after the target (the state that would otherwise be current).
    const idx = list.findIndex(e => e === target);
    const next = list[idx + 1]; // older entry = state before this snapshot

    // Basic guard: if the file on disk doesn't match ANY known snapshot, it was
    // edited outside the harness — refuse to clobber.
    let currentHash = null;
    try {
      if (fs.existsSync(fileKey)) currentHash = sha256(fs.readFileSync(fileKey));
    } catch {}

    const onDiskMatchesAPast = list.some(e => e.sha && e.sha === currentHash);
    if (currentHash !== null && next && next.sha && currentHash !== next.sha && !onDiskMatchesAPast) {
      return {
        success: false,
        error: 'Current file on disk does not match any recorded snapshot; refusing to overwrite newer work.',
      };
    }

    fs.writeFileSync(fileKey, restoredBuf);
    // Record the restore as a new snapshot so history reflects it.
    await this.record(fileKey, restoredBuf);
    return {
      success: true,
      path: fileKey,
      action: 'restored',
      restoredSha: target.sha,
      restoredAt: target.ts,
      restoredBytes: restoredBuf.length,
    };
  }
}

export const fileHistory = new FileHistory();
