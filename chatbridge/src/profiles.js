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
 */

export class ProfileVault {
  constructor(dataDir, passphrase) {
    this.vaultPath = vaultFile(dataDir);
    this.passphrase = passphrase;
  }

  async init() {
    await fs.mkdir(path.dirname(this.vaultPath), { recursive: true });
    try {
      await fs.access(this.vaultPath);
    } catch {
      await this._write({ profiles: {} }); // create empty vault
    }
  }

  async _read() {
    const raw = await fs.readFile(this.vaultPath, "utf8");
    try {
      return decryptObject(raw, this.passphrase);
    } catch (err) {
      throw new Error(
        "Could not unlock vault. Wrong passphrase, or CHATBRIDGE_PASSPHRASE not set.",
      );
    }
  }

  async _write(obj) {
    const encoded = encryptObject(obj, this.passphrase);
    const tmp = `${this.vaultPath}.${process.pid}.tmp`;
    await fs.writeFile(tmp, encoded, "utf8");
    await fs.rename(tmp, this.vaultPath);
  }

  /** Create a new profile. Returns a redacted view. */
  async add({ provider, label, token, cookieJar, apiKey, partner }) {
    await this.init();
    if (!provider) throw new Error("profile.provider is required (e.g. claude, chatgpt)");
    const data = await this._read();
    const id = `${provider}@${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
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
  }

  async list() {
    await this.init();
    const data = await this._read();
    return Object.values(data.profiles).map((p) => this._redact(p));
  }

  async get(id) {
    await this.init();
    const data = await this._read();
    const p = data.profiles[id];
    if (!p) throw new Error(`Unknown profile: ${id}`);
    return { ...p };
  }

  async remove(id) {
    await this.init();
    const data = await this._read();
    if (!data.profiles[id]) throw new Error(`Unknown profile: ${id}`);
    delete data.profiles[id];
    await this._write(data);
    return true;
  }

  /** Merge a patch into a profile's secret (e.g. captured cookies). */
  async updateSecret(id, secretPatch) {
    await this.init();
    const data = await this._read();
    const p = data.profiles[id];
    if (!p) throw new Error(`Unknown profile: ${id}`);
    p.secret = { ...p.secret, ...secretPatch };
    await this._write(data);
    return this._redact(p);
  }

  _redact(p) {
    const { secret, ...safe } = p;
    return { ...safe, hasSecret: Boolean(secret && Object.values(secret).some(Boolean)) };
  }
}

export function makeProfileId(provider, label) {
  return `${provider}@${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
}

export { randomUUID };
