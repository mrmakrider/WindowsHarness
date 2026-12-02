/**
 * config.js — ConfigManager + singleton facade.
 *
 * Decomposed as part of the Neon P1-2 plan:
 *   - server/config/defaults.js  → DEFAULT_SETTINGS catalog + REDACTED_SECRET
 *   - server/config/loader.js    → disk persistence + DPAPI secret handling
 *   - server/config.js           → ConfigManager (redaction/preservation logic)
 *
 * The public surface is unchanged: consumers import `configManager` (and
 * `REDACTED_SECRET`) from 'server/config.js'.
 */
import path from 'path';
import { DEFAULT_SETTINGS, REDACTED_SECRET } from './config/defaults.js';
import { loadPersistedSettings, persistSettings } from './config/loader.js';

export { REDACTED_SECRET };

export class ConfigManager {
  constructor(dataDir = null) {
    this.dataDir = dataDir;
    this.settingsFile = dataDir ? path.join(dataDir, 'settings.json') : null;
    this.settings = this.loadSettings();
  }

  loadSettings() {
    const loaded = loadPersistedSettings(DEFAULT_SETTINGS, this.settingsFile);
    return loaded || JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  }

  saveSettings(newSettings) {
    const prevProviders = this.settings.providers || {};
    const prevSearchKeys = this.settings.searchKeys || {};

    const nextProviders = {
      ...prevProviders,
      ...(newSettings.providers || {}),
    };
    if (Array.isArray(newSettings.deletedProviders)) {
      for (const delId of newSettings.deletedProviders) {
        delete nextProviders[delId];
      }
    }

    const cleanedSettings = { ...newSettings };
    delete cleanedSettings.deletedProviders;

    // Preserve existing secrets when the client returns the redaction
    // placeholder unchanged instead of typing a new value.
    for (const k of Object.keys(nextProviders)) {
      const p = nextProviders[k];
      if (!p) continue;
      const prev = prevProviders[k];
      if (typeof p.apiKey === 'string' && p.apiKey === REDACTED_SECRET) {
        p.apiKey = prev?.apiKey ?? '';
      }
      if (typeof p.apiToken === 'string' && p.apiToken === REDACTED_SECRET) {
        p.apiToken = prev?.apiToken ?? '';
      }
    }

    if (cleanedSettings.searchKeys && typeof cleanedSettings.searchKeys === 'object') {
      const out = { ...prevSearchKeys };
      const allProviders = new Set([
        'brave',
        'tavily',
        'exa',
        'serper',
        'linkup',
        'jina',
        'langsearch',
        'firecrawl',
        ...Object.keys(cleanedSettings.searchKeys),
      ]);
      for (const sel of allProviders) {
        if (!Object.prototype.hasOwnProperty.call(cleanedSettings.searchKeys, sel)) continue;
        const prevArr = prevSearchKeys[sel] || [];
        const inArr = Array.isArray(cleanedSettings.searchKeys[sel]) ? cleanedSettings.searchKeys[sel] : [];
        out[sel] = inArr.map((v, i) => (v === REDACTED_SECRET ? (prevArr[i] ?? '') : v));
      }
      cleanedSettings.searchKeys = out;
    }

    // Preserve imageGen, videoGen, and audioGen API keys if redacted placeholder returned.
    if (cleanedSettings.imageGen && typeof cleanedSettings.imageGen === 'object') {
      if (cleanedSettings.imageGen.apiKey === REDACTED_SECRET) {
        cleanedSettings.imageGen.apiKey = this.settings.imageGen?.apiKey ?? '';
      }
    }
    if (cleanedSettings.videoGen && typeof cleanedSettings.videoGen === 'object') {
      if (cleanedSettings.videoGen.apiKey === REDACTED_SECRET) {
        cleanedSettings.videoGen.apiKey = this.settings.videoGen?.apiKey ?? '';
      }
    }
    if (cleanedSettings.audioGen && typeof cleanedSettings.audioGen === 'object') {
      if (cleanedSettings.audioGen.apiKey === REDACTED_SECRET) {
        cleanedSettings.audioGen.apiKey = this.settings.audioGen?.apiKey ?? '';
      }
      if (cleanedSettings.audioGen.sttApiKey === REDACTED_SECRET) {
        cleanedSettings.audioGen.sttApiKey = this.settings.audioGen?.sttApiKey ?? '';
      }
    }

    this.settings = {
      ...this.settings,
      ...cleanedSettings,
      providers: nextProviders,
    };

    // Persist an encrypted on-disk snapshot (loader encrypts DPAPI secrets).
    persistSettings(this.settings, this.settingsFile);
    return this.settings;
  }

  getSettings() {
    return this.settings;
  }

  /**
   * A copy of the live settings safe to return to the client: every provider
   * secret and search key is replaced with a placeholder plus a `hasApiKey` /
   * `hasApiToken` flag. The real secrets exist only server-side.
   */
  getRedactedSettings() {
    const clone = JSON.parse(JSON.stringify(this.settings));
    if (clone.providers) {
      for (const p of Object.values(clone.providers)) {
        if (!p) continue;
        if (typeof p.apiKey === 'string' && p.apiKey) {
          p.hasApiKey = true;
          p.apiKey = REDACTED_SECRET;
        }
        if (typeof p.apiToken === 'string' && p.apiToken) {
          p.hasApiToken = true;
          p.apiToken = REDACTED_SECRET;
        }
      }
    }
    if (clone.searchKeys) {
      for (const sel of Object.keys(clone.searchKeys)) {
        if (Array.isArray(clone.searchKeys[sel])) {
          clone.searchKeys[sel] = clone.searchKeys[sel].map(v => (v ? REDACTED_SECRET : v));
        }
      }
    }
    if (clone.imageGen && typeof clone.imageGen.apiKey === 'string' && clone.imageGen.apiKey) {
      clone.imageGen.hasApiKey = true;
      clone.imageGen.apiKey = REDACTED_SECRET;
    }
    if (clone.videoGen && typeof clone.videoGen.apiKey === 'string' && clone.videoGen.apiKey) {
      clone.videoGen.hasApiKey = true;
      clone.videoGen.apiKey = REDACTED_SECRET;
    }
    if (clone.audioGen && typeof clone.audioGen.apiKey === 'string' && clone.audioGen.apiKey) {
      clone.audioGen.hasApiKey = true;
      clone.audioGen.apiKey = REDACTED_SECRET;
    }
    if (clone.audioGen && typeof clone.audioGen.sttApiKey === 'string' && clone.audioGen.sttApiKey) {
      clone.audioGen.hasSttApiKey = true;
      clone.audioGen.sttApiKey = REDACTED_SECRET;
    }
    return clone;
  }

  get(key) {
    return this.settings ? this.settings[key] : undefined;
  }

  set(key, val) {
    return this.saveSettings({ [key]: val });
  }

  getActiveProviderConfig() {
    const pId = this.settings.activeProvider || 'harness';
    return this.settings.providers[pId] || this.settings.providers.harness;
  }

  getProviderConfig(providerId) {
    const pId = providerId || this.settings.activeProvider || 'harness';
    const providers = this.settings.providers || {};
    const cfg = providers[pId] || providers.harness || Object.values(providers)[0];
    if (!cfg) {
      throw new Error(`Provider configuration for "${pId}" not found`);
    }
    return Object.freeze({ ...cfg, id: pId });
  }
}

export class ConfigStore {
  constructor() {
    this.byUser = new Map();
  }

  getForUser(userId, dataDir) {
    const key = userId || (dataDir ? path.resolve(dataDir) : 'default');
    if (!this.byUser.has(key)) {
      const mgr = new ConfigManager(dataDir);
      this.byUser.set(key, mgr);
    }
    return this.byUser.get(key);
  }
}

export const configStore = new ConfigStore();
export const configManager = new ConfigManager();
