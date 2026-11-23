/* eslint-disable no-console */
/**
 * loader.js — Settings persistence + DPAPI secret (de/en)cryption.
 *
 * Extracted from server/config.js as part of the Neon P1-2 decomposition.
 *
 * This module owns all disk interaction for the settings store: reading the
 * settings.json file, applying legacy migrations, decrypting stored secrets
 * (DPAPI) into the in-memory view, and writing an encrypted on-disk snapshot.
 * The ConfigManager orchestrates this but no longer touches fs/path/DPAPI
 * directly.
 */
import fs from 'fs';
import path from 'path';
import { secureLoad, secureStore } from '../lib/dpapi.js';

const DATA_DIR = path.join(process.cwd(), '.harness-data');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

export function ensureSettingsDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}
ensureSettingsDir();

export function settingsFilePath() {
  return SETTINGS_FILE;
}

export function settingsDir() {
  return DATA_DIR;
}

function decryptSecret(v) {
  return typeof v === 'string' ? secureLoad(v) : v;
}
function encryptSecret(v) {
  return typeof v === 'string' ? secureStore(v) : v;
}

/**
 * Read + merge the persisted settings with defaults. Returns the merged,
 * decrypted settings object, or null when there is no settings file.
 *
 * @param {object} defaults DEFAULT_SETTINGS catalog
 * @returns {object|null}
 */
export function loadPersistedSettings(defaults) {
  try {
    if (!fs.existsSync(SETTINGS_FILE)) return null;
    const raw = fs.readFileSync(SETTINGS_FILE, 'utf-8');
    const parsed = JSON.parse(raw);

    // Legacy agent-mode migrations.
    if (parsed.agentMode === 'ACT') parsed.agentMode = 'CODE';
    if (parsed.agentMode === 'PLAN') parsed.agentMode = 'ARCHITECT';
    if (parsed.currentWorkspace && !fs.existsSync(parsed.currentWorkspace)) {
      parsed.currentWorkspace = process.cwd();
    }

    // Drop legacy placeholder custom models.
    if (parsed.providers) {
      for (const [k, p] of Object.entries(parsed.providers)) {
        if (p && (k.startsWith('custom') || p.isCustom || p.type === 'OPENAI_COMPAT')) {
          if (p.defaultModel === 'custom-model') p.defaultModel = '';
          if (Array.isArray(p.models)) p.models = p.models.filter(m => m.id !== 'custom-model');
        }
      }
    }

    // Decrypt provider secrets (DPAPI) so the in-memory settings expose real
    // keys to the agent while the file keeps them encrypted.
    const providers = { ...defaults.providers, ...(parsed.providers || {}) };
    for (const p of Object.values(providers)) {
      if (p && typeof p.apiKey === 'string') p.apiKey = decryptSecret(p.apiKey);
      if (p && typeof p.apiToken === 'string') p.apiToken = decryptSecret(p.apiToken);
    }

    const searchKeys = { brave: [], tavily: [], ...(parsed.searchKeys || {}) };
    if (Array.isArray(searchKeys.brave)) {
      searchKeys.brave = searchKeys.brave.map(k => (typeof k === 'string' ? secureLoad(k) : k));
    }
    if (Array.isArray(searchKeys.tavily)) {
      searchKeys.tavily = searchKeys.tavily.map(k => (typeof k === 'string' ? secureLoad(k) : k));
    }
    if (parsed.imageGen && typeof parsed.imageGen.apiKey === 'string') {
      parsed.imageGen.apiKey = decryptSecret(parsed.imageGen.apiKey);
    }
    if (parsed.videoGen && typeof parsed.videoGen.apiKey === 'string') {
      parsed.videoGen.apiKey = decryptSecret(parsed.videoGen.apiKey);
    }
    if (parsed.audioGen) {
      if (typeof parsed.audioGen.apiKey === 'string') parsed.audioGen.apiKey = decryptSecret(parsed.audioGen.apiKey);
      if (typeof parsed.audioGen.sttApiKey === 'string') {
        parsed.audioGen.sttApiKey = decryptSecret(parsed.audioGen.sttApiKey);
      }
    }

    return { ...defaults, ...parsed, searchKeys, providers };
  } catch (e) {
    console.warn('Could not read settings file, using defaults:', e.message);
    return null;
  }
}

/**
 * Persist the active (in-memory) settings to disk, encrypting every stored
 * secret with DPAPI.
 *
 * @param {object} current the live settings object (configManager.settings)
 */
export function persistSettings(current) {
  const diskProviders = {};
  for (const [k, p] of Object.entries(current.providers || {})) {
    diskProviders[k] = p
      ? { ...p, apiKey: encryptSecret(p.apiKey), apiToken: encryptSecret(p.apiToken) }
      : p;
  }
  const diskSearchKeys = {
    brave: Array.isArray(current.searchKeys?.brave)
      ? current.searchKeys.brave.map(k => (typeof k === 'string' ? secureStore(k) : k))
      : [],
    tavily: Array.isArray(current.searchKeys?.tavily)
      ? current.searchKeys.tavily.map(k => (typeof k === 'string' ? secureStore(k) : k))
      : [],
  };
  const diskImageGen = current.imageGen
    ? { ...current.imageGen, apiKey: encryptSecret(current.imageGen.apiKey) }
    : current.imageGen;
  const diskVideoGen = current.videoGen
    ? { ...current.videoGen, apiKey: encryptSecret(current.videoGen.apiKey) }
    : current.videoGen;
  const diskAudioGen = current.audioGen
    ? {
        ...current.audioGen,
        apiKey: encryptSecret(current.audioGen.apiKey),
        sttApiKey: encryptSecret(current.audioGen.sttApiKey),
      }
    : current.audioGen;

  const diskSettings = {
    ...current,
    providers: diskProviders,
    searchKeys: diskSearchKeys,
    imageGen: diskImageGen,
    videoGen: diskVideoGen,
    audioGen: diskAudioGen,
  };

  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(diskSettings, null, 2), 'utf-8');
}
