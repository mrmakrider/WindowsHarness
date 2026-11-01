import fs from 'fs';
import path from 'path';
import { secureLoad, secureStore } from './lib/dpapi.js';

const DATA_DIR = path.join(process.cwd(), '.harness-data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

const DEFAULT_SETTINGS = {
  activeProvider: 'harness',
  activeModel: 'kilo-auto/free',
  permissionMode: 'FULL_AUTO', // 'CONFIRM_ALL' | 'CONFIRM_RISKY' | 'FULL_AUTO' | 'FULL_ACCESS'
  agentMode: 'CODE', // 'CODE' | 'ARCHITECT' | 'ASK' | 'DEBUG'
  currentWorkspace: process.cwd(),
  workspaceHistory: [process.cwd()],
  thinkingLevel: 'medium', // 'off' | 'low' | 'medium' | 'high'
  autoUpdateIntervalMinutes: 30,
  autoUpdateEnabled: true,
  shellPreference: 'powershell', // 'powershell' | 'cmd'
  providers: {
    custom: {
      id: 'custom',
      name: 'Custom OpenAI-Compatible Provider',
      type: 'OPENAI_COMPAT',
      baseUrl: '',
      apiKey: '',
      defaultModel: '',
      customHeaders: '',
      models: []
    },
    harness: {
      id: 'harness',
      name: 'Harness Keyless (Community Pool: Kilo + Pollinations)',
      type: 'OPENAI_COMPAT',
      baseUrl: 'https://api.kilo.ai/api/gateway',
      apiKey: 'harness-keyless',
      defaultModel: 'kilo-auto/free',
      isKeyless: true,
      models: [
        { id: 'kilo-auto/free', name: 'Kilo Auto Free Router (Default)', note: 'Kilo · ~200 req/hr per IP' },
        { id: 'openai-fast', name: 'Pollinations Fast', note: 'Pollinations · ~4 req/min per IP' },
        { id: 'deepseek/deepseek-chat', name: 'DeepSeek V3 (Free Gateway)', note: 'Free Keyless' },
        { id: 'qwen/qwen-2.5-coder-32b-instruct', name: 'Qwen 2.5 Coder 32B', note: 'Free Keyless' },
        { id: 'meta-llama/llama-3.3-70b-instruct', name: 'Llama 3.3 70B', note: 'Free Keyless' }
      ]
    },
    kilo: {
      id: 'kilo',
      name: 'Kilo Code / Gateway (Keyless Free Tier)',
      type: 'OPENAI_COMPAT',
      baseUrl: 'https://api.kilo.ai/api/gateway',
      apiKey: 'harness-keyless',
      defaultModel: 'kilo-auto/free',
      isKeyless: true,
      models: [
        { id: 'kilo-auto/free', name: 'Kilo Auto Free Router', note: 'Free Gateway (~200 req/hr)' },
        { id: 'deepseek/deepseek-chat', name: 'DeepSeek Chat (V3)', note: 'Free Gateway' },
        { id: 'deepseek/deepseek-r1', name: 'DeepSeek R1 (Reasoning)', note: 'Free Gateway' },
        { id: 'qwen/qwen-2.5-coder-32b-instruct', name: 'Qwen 2.5 Coder 32B', note: 'Free Gateway' },
        { id: 'meta-llama/llama-3.3-70b-instruct', name: 'Llama 3.3 70B Instruct', note: 'Free Gateway' }
      ]
    },
    openrouter: {
      id: 'openrouter',
      name: 'OpenRouter (Free Keyless Models & Keyed)',
      type: 'OPENAI_COMPAT',
      baseUrl: 'https://openrouter.ai/api/v1',
      apiKey: '',
      defaultModel: 'deepseek/deepseek-r1:free',
      isKeyless: true,
      models: [
        { id: 'deepseek/deepseek-r1:free', name: 'DeepSeek R1 (Free)', note: 'OpenRouter Free Model' },
        { id: 'deepseek/deepseek-chat:free', name: 'DeepSeek V3 (Free)', note: 'OpenRouter Free Model' },
        { id: 'meta-llama/llama-3.3-70b-instruct:free', name: 'Llama 3.3 70B (Free)', note: 'OpenRouter Free Model' },
        { id: 'google/gemini-2.0-flash-exp:free', name: 'Gemini 2.0 Flash Exp (Free)', note: 'OpenRouter Free Model' },
        { id: 'mistralai/mistral-small-24b-instruct-2501:free', name: 'Mistral Small 24B (Free)', note: 'OpenRouter Free Model' },
        { id: 'qwen/qwen-2.5-coder-32b-instruct:free', name: 'Qwen 2.5 Coder 32B (Free)', note: 'OpenRouter Free Model' }
      ]
    },
    pollinations: {
      id: 'pollinations',
      name: 'Pollinations AI (100% Free & Keyless)',
      type: 'OPENAI_COMPAT',
      baseUrl: 'https://text.pollinations.ai/openai',
      apiKey: 'pollinations-free',
      defaultModel: 'openai-fast',
      isKeyless: true,
      models: [
        { id: 'openai-fast', name: 'OpenAI Fast (Default)', note: '100% Free Keyless' },
        { id: 'openai', name: 'GPT-4o Mini via Pollinations', note: '100% Free Keyless' },
        { id: 'mistral', name: 'Mistral Large via Pollinations', note: '100% Free Keyless' },
        { id: 'deepseek', name: 'DeepSeek Reasoning via Pollinations', note: '100% Free Keyless' }
      ]
    },
    ollama: {
      id: 'ollama',
      name: 'Ollama (Local Offline Zero-Key)',
      type: 'OPENAI_COMPAT',
      baseUrl: 'http://localhost:11434/v1',
      apiKey: 'ollama',
      defaultModel: 'qwen2.5-coder:latest',
      isKeyless: true,
      models: [
        { id: 'qwen2.5-coder:latest', name: 'Qwen 2.5 Coder', note: 'Local Offline' },
        { id: 'llama3.3:latest', name: 'Llama 3.3', note: 'Local Offline' },
        { id: 'deepseek-r1:latest', name: 'DeepSeek R1', note: 'Local Offline' }
      ]
    },
    lmstudio: {
      id: 'lmstudio',
      name: 'LM Studio (Local Offline Zero-Key)',
      type: 'OPENAI_COMPAT',
      baseUrl: 'http://127.0.0.1:1234/v1',
      apiKey: 'lm-studio',
      defaultModel: 'local-model',
      isKeyless: true,
      models: [
        { id: 'local-model', name: 'Active Loaded Model in LM Studio', note: 'Local Offline' }
      ]
    },
    groq: {
      id: 'groq',
      name: 'Groq Cloud (Fast)',
      type: 'OPENAI_COMPAT',
      baseUrl: 'https://api.groq.com/openai/v1',
      apiKey: '',
      defaultModel: 'llama-3.3-70b-versatile',
      models: [
        { id: 'llama-3.3-70b-versatile', name: 'Llama 3.3 70B' },
        { id: 'deepseek-r1-distill-llama-70b', name: 'DeepSeek R1 Distill 70B' }
      ]
    },
    deepseek: {
      id: 'deepseek',
      name: 'DeepSeek Official',
      type: 'OPENAI_COMPAT',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      defaultModel: 'deepseek-chat',
      models: [
        { id: 'deepseek-chat', name: 'DeepSeek V3' },
        { id: 'deepseek-reasoner', name: 'DeepSeek R1' }
      ]
    },
    openai: {
      id: 'openai',
      name: 'OpenAI (Official)',
      type: 'OPENAI_COMPAT',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      defaultModel: 'gpt-4o',
      models: [
        { id: 'gpt-4o', name: 'GPT-4o' },
        { id: 'gpt-4o-mini', name: 'GPT-4o Mini' },
        { id: 'o1', name: 'o1 (Reasoning)' },
        { id: 'o3-mini', name: 'o3-mini' }
      ]
    },
    anthropic: {
      id: 'anthropic',
      name: 'Anthropic Claude',
      type: 'ANTHROPIC',
      baseUrl: 'https://api.anthropic.com/v1',
      apiKey: '',
      defaultModel: 'claude-3-7-sonnet-20250219',
      models: [
        { id: 'claude-3-7-sonnet-20250219', name: 'Claude 3.7 Sonnet (Hybrid Thinking)' },
        { id: 'claude-3-5-sonnet-20241022', name: 'Claude 3.5 Sonnet' },
        { id: 'claude-3-5-haiku-20241022', name: 'Claude 3.5 Haiku' }
      ]
    },
    gemini: {
      id: 'gemini',
      name: 'Google Gemini',
      type: 'GEMINI',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: '',
      defaultModel: 'gemini-2.5-flash',
      models: [
        { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash' },
        { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' },
        { id: 'gemini-2.0-flash', name: 'Gemini 2.0 Flash' }
      ]
    }
  }
};

export class ConfigManager {
  constructor() {
    this.settings = this.loadSettings();
  }

  loadSettings() {
    try {
      if (fs.existsSync(SETTINGS_FILE)) {
        const raw = fs.readFileSync(SETTINGS_FILE, 'utf-8');
        const parsed = JSON.parse(raw);
        if (parsed.agentMode === 'ACT') parsed.agentMode = 'CODE';
        if (parsed.agentMode === 'PLAN') parsed.agentMode = 'ARCHITECT';
        if (parsed.currentWorkspace && !fs.existsSync(parsed.currentWorkspace)) {
          parsed.currentWorkspace = process.cwd();
        }
        if (parsed.providers) {
          for (const [k, p] of Object.entries(parsed.providers)) {
            if (p && (k.startsWith('custom') || p.isCustom || p.type === 'OPENAI_COMPAT')) {
              if (p.defaultModel === 'custom-model') p.defaultModel = '';
              if (Array.isArray(p.models)) {
                p.models = p.models.filter(m => m.id !== 'custom-model');
              }
            }
          }
        }
        // Decrypt provider apiKey values (DPAPI) so the in-memory
        // settings expose real keys to the agent while the file keeps
        // them encrypted.
        const providers = {
          ...DEFAULT_SETTINGS.providers,
          ...(parsed.providers || {})
        };
        for (const p of Object.values(providers)) {
          if (p && typeof p.apiKey === 'string') {
            p.apiKey = secureLoad(p.apiKey);
          }
        }
        return {
          ...DEFAULT_SETTINGS,
          ...parsed,
          providers
        };
      }
    } catch (e) {
      console.warn('Could not read settings file, using defaults:', e.message);
    }
    return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  }

  saveSettings(newSettings) {
    const nextProviders = {
      ...this.settings.providers,
      ...(newSettings.providers || {})
    };
    if (Array.isArray(newSettings.deletedProviders)) {
      for (const delId of newSettings.deletedProviders) {
        delete nextProviders[delId];
      }
    }

    const cleanedSettings = { ...newSettings };
    delete cleanedSettings.deletedProviders;

    this.settings = {
      ...this.settings,
      ...cleanedSettings,
      providers: nextProviders
    };

    // Build an on-disk snapshot with apiKey values encrypted (DPAPI).
    const diskProviders = {};
    for (const [k, p] of Object.entries(this.settings.providers)) {
      diskProviders[k] = p
        ? { ...p, apiKey: typeof p.apiKey === 'string' ? secureStore(p.apiKey) : p.apiKey }
        : p;
    }
    const diskSettings = { ...this.settings, providers: diskProviders };

    try {
      fs.writeFileSync(SETTINGS_FILE, JSON.stringify(diskSettings, null, 2), 'utf-8');
    } catch (e) {
      console.error('Failed to save settings:', e);
    }
    return this.settings;
  }

  getSettings() {
    return this.settings;
  }

  getActiveProviderConfig() {
    const pId = this.settings.activeProvider || 'harness';
    return this.settings.providers[pId] || this.settings.providers.harness;
  }
}

export const configManager = new ConfigManager();
