import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { encryptObject, decryptObject } from "./util/crypto.js";
import { vaultFile } from "./config.js";

/**
 * profiles.js — Account Vault
 *
 * Stores one Profile per account you use (e.g. "claude@personal",
 * "chatgpt@work"). Metadata is readable; secrets (tokens / cookie jars /
 * API keys) are stored in an AES-256-GCM encrypted vault. The passphrase is
 * never stored; it is read from CHATBRIDGE_PASSPHRASE or prompted.
 *
 * Durability & concurrency (hardened per ChatGPT review):
 *  - Atomic writes via a unique temp file (randomUUID), opened 0o600, fsync'd
 *    before rename, and cleaned up on failure.
 *  - Read-modify-write operations are serialized with an in-process lock to
 *    avoid lost updates from concurrent add/remove/updateSecret calls.
 *  - init() is memoized and retriable after a failed first attempt.
 */

export class ProfileVault {
  constructor(dataDir, passphrase) {
    this.vaultPath = vaultFile(dataDir);
    this.passphrase = passphrase;
    this._lock = Promise.resolve(); // serialize read-modify-write ops
    this._initPromise = null;
  }

  async init() {
    if (!this._initPromise) {
      this._initPromise = (async () => {
        await fs.mkdir(path.dirname(this.vaultPath), { recursive: true });
        try {
          await fs.access(this.vaultPath);
        } catch {
          await this._write({ profiles: {} }); // create empty vault
        }
      })();
      this._initPromise.catch(() => {
        this._initPromise = null; // allow retry after a failed init
      });
    }
    return this._initPromise;
  }

  /** Run `fn` while holding an in-process lock (serializes RMW). */
  _serialized(fn) {
    const run = this._lock.then(fn, fn);
    this._lock = run.catch(() => {});
    return run;
  }

  async _read() {
    const raw = await fs.readFile(this.vaultPath, "utf8");
    try {
      return decryptObject(raw, this.passphrase);
    } catch {
      throw new Error(
        "Could not unlock vault. Wrong passphrase, or CHATBRIDGE_PASSPHRASE not set.",
      );
    }
  }

  async _write(obj) {
    const encoded = encryptObject(obj, this.passphrase);
    const tmp = `${this.vaultPath}.${randomUUID()}.tmp`;
    let handle = null;
    try {
      handle = await fs.open(tmp, "wx", 0o600);
      await handle.writeFile(encoded, "utf8");
      await handle.sync();
      await handle.close();
      handle = null;
      await fs.rename(tmp, this.vaultPath);
    } catch (err) {
      if (handle) await handle.close().catch(() => {});
      await fs.unlink(tmp).catch(() => {});
      throw err;
    }
  }

  /** Create a new profile. Returns a redacted view. */
  async add({ provider, label, token, cookieJar, apiKey, partner }) {
    return this._serialized(async () => {
      await this.init();
      if (!provider) throw new Error("profile.provider is required (e.g. claude, chatgpt)");
      const data = await this._read();
      const id = `${provider}@${normalizeLabel(label)}`;
      if (data.profiles[id]) throw new Error(`Profile already exists: ${id}`);
      data.profiles[id] = {
        id,
        provider,
        label,
        partner,
        createdAt: new Date().toISOString(),
        userDataDir: path.join(path.dirname(this.vaultPath), "profiles", id),
        secret: { token: token || null, cookieJar: cookieJar || null, apiKey: apiKey || null },
      };
      await this._write(data);
      return this._redact(data.profiles[id]);
    });
  }

  async list() {
    return this._serialized(async () => {
      await this.init();
      const data = await this._read();
      return Object.values(data.profiles).map((p) => this._redact(p));
    });
  }

  async get(id) {
    return this._serialized(async () => {
      await this.init();
      const data = await this._read();
      const p = data.profiles[id];
      if (!p) throw new Error(`Unknown profile: ${id}`);
      return { ...p };
    });
  }

  async remove(id) {
    return this._serialized(async () => {
      await this.init();
      const data = await this._read();
      if (!data.profiles[id]) throw new Error(`Unknown profile: ${id}`);
      delete data.profiles[id];
      await this._write(data);
      return true;
    });
  }

  /** Merge a patch into a profile's secret (e.g. captured cookies). */
  async updateSecret(id, secretPatch) {
    return this._serialized(async () => {
      await this.init();
      const data = await this._read();
      const p = data.profiles[id];
      if (!p) throw new Error(`Unknown profile: ${id}`);
      p.secret = { ...p.secret, ...secretPatch };
      await this._write(data);
      return this._redact(p);
    });
  }

  _redact(p) {
    const { secret, ...safe } = p;
    return { ...safe, hasSecret: Boolean(secret && Object.values(secret).some(Boolean)) };
  }
}

export function makeProfileId(provider, label) {
  return `${provider}@${normalizeLabel(label)}`;
}

function normalizeLabel(label) {
  return String(label)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export { randomUUID };
