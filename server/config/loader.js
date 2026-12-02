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
import { secureLoad, secureStore, warmUnprotectCache, warmProtectCache } from '../lib/dpapi.js';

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
 * @param {string} [customFilePath] optional user-scoped settings file
 * @returns {object|null}
 */
export function loadPersistedSettings(defaults, customFilePath = null) {
  try {
    const targetFile = customFilePath || SETTINGS_FILE;
    let fileToRead = targetFile;
    if (!fs.existsSync(targetFile)) {
      if (customFilePath && fs.existsSync(SETTINGS_FILE)) {
        fileToRead = SETTINGS_FILE; // Seed from global settings
      } else {
        return null;
      }
    }
    const raw = fs.readFileSync(fileToRead, 'utf-8');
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

    // Batch-decrypt all DPAPI provider/search/media secrets in a single subprocess
    const providers = { ...defaults.providers, ...(parsed.providers || {}) };
    const searchKeys = { brave: [], tavily: [], ...(parsed.searchKeys || {}) };
    const encryptedBatch = [];
    for (const p of Object.values(providers)) {
      if (p && typeof p.apiKey === 'string') encryptedBatch.push(p.apiKey);
      if (p && typeof p.apiToken === 'string') encryptedBatch.push(p.apiToken);
    }
    if (Array.isArray(searchKeys.brave)) encryptedBatch.push(...searchKeys.brave);
    if (Array.isArray(searchKeys.tavily)) encryptedBatch.push(...searchKeys.tavily);
    if (parsed.imageGen?.apiKey) encryptedBatch.push(parsed.imageGen.apiKey);
    if (parsed.videoGen?.apiKey) encryptedBatch.push(parsed.videoGen.apiKey);
    if (parsed.audioGen?.apiKey) encryptedBatch.push(parsed.audioGen.apiKey);
    if (parsed.audioGen?.sttApiKey) encryptedBatch.push(parsed.audioGen.sttApiKey);
    warmUnprotectCache(encryptedBatch);

    // Decrypt provider secrets (DPAPI) so the in-memory settings expose real
    // keys to the agent while the file keeps them encrypted.
    for (const p of Object.values(providers)) {
      if (p && typeof p.apiKey === 'string') p.apiKey = decryptSecret(p.apiKey);
      if (p && typeof p.apiToken === 'string') p.apiToken = decryptSecret(p.apiToken);
    }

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
 * @param {string} [customFilePath] optional user-scoped settings file
 */
export function persistSettings(current, customFilePath = null) {
  const plainBatch = [];
  for (const p of Object.values(current.providers || {})) {
    if (p && typeof p.apiKey === 'string') plainBatch.push(p.apiKey);
    if (p && typeof p.apiToken === 'string') plainBatch.push(p.apiToken);
  }
  if (Array.isArray(current.searchKeys?.brave)) plainBatch.push(...current.searchKeys.brave);
  if (Array.isArray(current.searchKeys?.tavily)) plainBatch.push(...current.searchKeys.tavily);
  if (current.imageGen?.apiKey) plainBatch.push(current.imageGen.apiKey);
  if (current.videoGen?.apiKey) plainBatch.push(current.videoGen.apiKey);
  if (current.audioGen?.apiKey) plainBatch.push(current.audioGen.apiKey);
  if (current.audioGen?.sttApiKey) plainBatch.push(current.audioGen.sttApiKey);
  warmProtectCache(plainBatch);

  const diskProviders = {};
  for (const [k, p] of Object.entries(current.providers || {})) {
    diskProviders[k] = p ? { ...p, apiKey: encryptSecret(p.apiKey), apiToken: encryptSecret(p.apiToken) } : p;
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

  const targetFile = customFilePath || SETTINGS_FILE;
  fs.mkdirSync(path.dirname(targetFile), { recursive: true });
  const tmpFile = `${targetFile}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(diskSettings, null, 2), 'utf-8');
  fs.renameSync(tmpFile, targetFile);
}
