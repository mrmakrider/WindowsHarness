import fs from 'fs';
import path from 'path';
import { secureLoad, secureStore } from './lib/dpapi.js';

// Placeholder substituted for real secret values when settings are serialized
// out to the client. The server preserves the existing stored secret when the
// client returns this placeholder unchanged.
export const REDACTED_SECRET = '•••set•••';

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
  conversationType: 'auto', // 'auto' | 'chat' | 'image' | 'video' | 'audio'
  adaptiveMediaRouting: {
    enabled: true,
    autoDetectPromptIntent: true,
    autoHealImageModelErrors: true,
    autoHealImageErrors: true,
    adaptiveFallback: true,
    fallbackProvider: 'harness',
    fallbackModel: 'kilo-auto/free',
    requestTimeoutSeconds: 120,
    maxRetries: 2,
    fastRouterModel: '',
    visionModel: '',
    embeddingModel: '',
    autoTruncateLargeOutput: true,
    defaultImageProvider: 'auto',
    defaultVideoProvider: 'auto',
  },
  imageGen: {
    provider: 'auto',
    model: 'agnes-image-2.5-flash',
    apiBase: '',
    apiKey: '',
    customHeaders: '',
    width: 1024,
    height: 1024,
    aspectRatio: '1:1',
    steps: 25,
    cfgScale: 7.5,
    sampler: 'auto',
    negativePrompt: '',
    seed: -1,
    format: 'png',
  },
  videoGen: {
    provider: 'auto',
    model: 'veo-3.0-generate-001',
    apiBase: '',
    apiKey: '',
    customHeaders: '',
    durationSeconds: 5,
    resolution: '720p',
    aspectRatio: '16:9',
    fps: 24,
    motionBucket: 127,
    negativePrompt: '',
  },
  audioGen: {
    provider: 'browser',
    model: 'tts-1',
    apiBase: '',
    apiKey: '',
    customHeaders: '',
    voice: 'alloy',
    speed: 1.0,
    format: 'mp3',
    sttProvider: 'browser',
    sttModel: 'whisper-1',
    sttApiBase: '',
    sttApiKey: '',
  },
  globalModelDefaults: {
    contextWindow: 128000,
    autoCompactThreshold: 80,
    thinkingLevel: 'medium',
    customInstructions: '',
  },
  currentWorkspace: process.cwd(),
  workspaceHistory: [process.cwd()],
  thinkingLevel: 'medium', // 'off' | 'low' | 'medium' | 'high'
  autoUpdateIntervalMinutes: 30,
  autoUpdateEnabled: true,
  shellPreference: 'powershell', // 'powershell' | 'cmd'
  browserHeadless: true, // headless Edge (true) vs visible Native Edge window (false). Visible mode is required to pass AWS WAF bot challenges on sites like DeepSeek.
  browserElevated: false, // elevated browser permissions (--no-sandbox, relaxed flags). Use only when you need Linux-browser parity for sites that block sandboxed Edge.
  autoContinueQuestions: true, // Auto-continue questions after 5 min with recommended option (upstream 3.4 parity)
  questionTimeoutMs: 300000, // 5 minutes (default)
  showTodoList: true, // Show/hide agent to-do checklist in Code
  allowSubagents: true, // Master switch: enable or block subagent execution
  disabledSkills: [], // Disabled skill IDs list (upstream SkillsScreen parity)
  resumePrompt: '', // Custom prompt sent when resuming tasks (upstream #88)
  webSearchProvider: 'keyless', // 'keyless' | 'brave' | 'tavily'
  searchKeys: {
    brave: [],
    tavily: [],
  },
  providers: {
    custom: {
      id: 'custom',
      name: 'Custom OpenAI-Compatible Provider',
      type: 'OPENAI_COMPAT',
      baseUrl: '',
      apiKey: '',
      defaultModel: '',
      customHeaders: '',
      temperature: 0.2,
      contextWindow: 128000,
      maxTokens: 4096,
      topP: 0.95,
      supportsTools: true,
      stream: true,
      systemPrompt: '',
      models: [],
      isCustom: true,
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
        {
          id: 'kilo-auto/free',
          name: 'Kilo Auto Free Router (Default)',
          category: 'Auto',
          note: 'Kilo · ~200 req/hr per IP',
        },
        { id: 'openai-fast', name: 'Pollinations Fast', category: 'Fast', note: 'Pollinations · ~4 req/min per IP' },
        { id: 'deepseek/deepseek-chat', name: 'DeepSeek V3 (Free Gateway)', category: 'General', note: 'Free Keyless' },
        {
          id: 'qwen/qwen-2.5-coder-32b-instruct',
          name: 'Qwen 2.5 Coder 32B',
          category: 'Coding',
          note: 'Free Keyless',
        },
        { id: 'meta-llama/llama-3.3-70b-instruct', name: 'Llama 3.3 70B', category: 'General', note: 'Free Keyless' },
      ],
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
        { id: 'kilo-auto/free', name: 'Kilo Auto Free Router', category: 'Auto', note: 'Free Gateway (~200 req/hr)' },
        { id: 'deepseek/deepseek-chat', name: 'DeepSeek Chat (V3)', category: 'General', note: 'Free Gateway' },
        { id: 'deepseek/deepseek-r1', name: 'DeepSeek R1 (Reasoning)', category: 'Reasoning', note: 'Free Gateway' },
        {
          id: 'qwen/qwen-2.5-coder-32b-instruct',
          name: 'Qwen 2.5 Coder 32B',
          category: 'Coding',
          note: 'Free Gateway',
        },
        {
          id: 'meta-llama/llama-3.3-70b-instruct',
          name: 'Llama 3.3 70B Instruct',
          category: 'General',
          note: 'Free Gateway',
        },
      ],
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
        {
          id: 'deepseek/deepseek-r1:free',
          name: 'DeepSeek R1 (Free)',
          category: 'Reasoning',
          note: 'OpenRouter Free Model',
        },
        {
          id: 'deepseek/deepseek-chat:free',
          name: 'DeepSeek V3 (Free)',
          category: 'General',
          note: 'OpenRouter Free Model',
        },
        {
          id: 'meta-llama/llama-3.3-70b-instruct:free',
          name: 'Llama 3.3 70B (Free)',
          category: 'General',
          note: 'OpenRouter Free Model',
        },
        {
          id: 'google/gemini-2.0-flash-exp:free',
          name: 'Gemini 2.0 Flash Exp (Free)',
          category: 'Fast',
          note: 'OpenRouter Free Model',
        },
        {
          id: 'mistralai/mistral-small-24b-instruct-2501:free',
          name: 'Mistral Small 24B (Free)',
          category: 'General',
          note: 'OpenRouter Free Model',
        },
        {
          id: 'qwen/qwen-2.5-coder-32b-instruct:free',
          name: 'Qwen 2.5 Coder 32B (Free)',
          category: 'Coding',
          note: 'OpenRouter Free Model',
        },
      ],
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
        { id: 'openai-fast', name: 'OpenAI Fast (Default)', category: 'Fast', note: '100% Free Keyless' },
        { id: 'openai', name: 'GPT-4o Mini via Pollinations', category: 'General', note: '100% Free Keyless' },
        { id: 'mistral', name: 'Mistral Large via Pollinations', category: 'General', note: '100% Free Keyless' },
        {
          id: 'deepseek',
          name: 'DeepSeek Reasoning via Pollinations',
          category: 'Reasoning',
          note: '100% Free Keyless',
        },
      ],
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
        { id: 'qwen2.5-coder:latest', name: 'Qwen 2.5 Coder', category: 'Coding', note: 'Local Offline' },
        { id: 'llama3.3:latest', name: 'Llama 3.3', category: 'General', note: 'Local Offline' },
        { id: 'deepseek-r1:latest', name: 'DeepSeek R1', category: 'Reasoning', note: 'Local Offline' },
      ],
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
        { id: 'local-model', name: 'Active Loaded Model in LM Studio', category: 'Local', note: 'Local Offline' },
      ],
    },
    groq: {
      id: 'groq',
      name: 'Groq Cloud (Fast)',
      type: 'OPENAI_COMPAT',
      baseUrl: 'https://api.groq.com/openai/v1',
      apiKey: '',
      defaultModel: 'llama-3.3-70b-versatile',
      models: [
        { id: 'llama-3.3-70b-versatile', name: 'Llama 3.3 70B', category: 'General' },
        { id: 'deepseek-r1-distill-llama-70b', name: 'DeepSeek R1 Distill 70B', category: 'Reasoning' },
      ],
    },
    deepseek: {
      id: 'deepseek',
      name: 'DeepSeek Official',
      type: 'OPENAI_COMPAT',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      defaultModel: 'deepseek-chat',
      models: [
        { id: 'deepseek-chat', name: 'DeepSeek V3', category: 'General' },
        { id: 'deepseek-reasoner', name: 'DeepSeek R1', category: 'Reasoning' },
      ],
    },
    openai: {
      id: 'openai',
      name: 'OpenAI (Official)',
      type: 'OPENAI_COMPAT',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      defaultModel: 'gpt-4o',
      models: [
        { id: 'gpt-4o', name: 'GPT-4o', category: 'General' },
        { id: 'gpt-4o-mini', name: 'GPT-4o Mini', category: 'Fast' },
        { id: 'o1', name: 'o1 (Reasoning)', category: 'Reasoning' },
        { id: 'o3-mini', name: 'o3-mini', category: 'Reasoning' },
      ],
    },
    anthropic: {
      id: 'anthropic',
      name: 'Anthropic Claude',
      type: 'ANTHROPIC',
      baseUrl: 'https://api.anthropic.com/v1',
      apiKey: '',
      defaultModel: 'claude-3-7-sonnet-20250219',
      models: [
        { id: 'claude-3-7-sonnet-20250219', name: 'Claude 3.7 Sonnet (Hybrid Thinking)', category: 'Reasoning' },
        { id: 'claude-3-5-sonnet-20241022', name: 'Claude 3.5 Sonnet', category: 'General' },
        { id: 'claude-3-5-haiku-20241022', name: 'Claude 3.5 Haiku', category: 'Fast' },
      ],
    },
    gemini: {
      id: 'gemini',
      name: 'Google Gemini',
      type: 'GEMINI',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: '',
      defaultModel: 'gemini-2.5-flash',
      models: [
        { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash', category: 'Fast' },
        { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', category: 'General' },
        { id: 'gemini-3-flash-preview', name: 'Gemini 3 Flash Preview', category: 'Fast' },
        { id: 'gemini-3.1-pro-preview', name: 'Gemini 3.1 Pro Preview', category: 'Reasoning' },
        { id: 'gemini-3.5-flash', name: 'Gemini 3.5 Flash', category: 'Fast' },
        { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite', category: 'Fast' },
        { id: 'gemini-3.6-flash', name: 'Gemini 3.6 Flash', category: 'Fast' },
        { id: 'gemini-3.7-flash', name: 'Gemini 3.7 Flash', category: 'Fast' },
        { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', category: 'Fast' },
        { id: 'gemini-4-argon', name: 'Gemini 4 Argon', category: 'General' },
        { id: 'gemini-2.0-flash', name: 'Gemini 2.0 Flash', category: 'Fast' },
      ],
    },
    cloudflare: {
      id: 'cloudflare',
      name: 'Cloudflare Workers AI (OpenAI-Compatible)',
      type: 'OPENAI_COMPAT',
      accountId: '',
      apiToken: '',
      defaultModel: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      models: [
        { id: '@cf/openai/gpt-oss-120b', name: 'GPT-OSS 120B', category: 'General', note: 'OpenAI open-weight 120B' },
        { id: '@cf/openai/gpt-oss-20b', name: 'GPT-OSS 20B', category: 'General', note: 'OpenAI open-weight 20B' },
        {
          id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
          name: 'Llama 3.3 70B FP8',
          category: 'General',
          note: 'Fast FP8 · solid default',
        },
        {
          id: '@cf/qwen/qwen2.5-coder-32b-instruct',
          name: 'Qwen 2.5 Coder 32B',
          category: 'Coding',
          note: 'Code specialist',
        },
        {
          id: '@cf/deepseek-ai/deepseek-r1-distill-qwen-32b',
          name: 'DeepSeek R1 Distill 32B',
          category: 'Reasoning',
          note: 'Reasoning',
        },
        {
          id: '@cf/deepseek-ai/deepseek-v4-flash-0731',
          name: 'DeepSeek V4 Flash',
          category: 'Fast',
          note: 'Fast everyday tasks',
        },
        {
          id: '@cf/deepseek-ai/deepseek-v4-pro-0813',
          name: 'DeepSeek V4 Pro',
          category: 'Reasoning',
          note: '1M context',
        },
        { id: '@cf/moonshotai/kimi-k2.6', name: 'Kimi K2.6', category: 'Agentic', note: '1T agentic' },
        { id: '@cf/zai-org/glm-5.3', name: 'GLM-5.3', category: 'Coding', note: 'Agentic coding' },
        { id: '@cf/zai-org/glm-4.7-flash', name: 'GLM-4.7 Flash', category: 'Fast', note: 'Multilingual' },
        { id: '@cf/qwen/qwen3-30b-a3b-fp8', name: 'Qwen3 30B MoE', category: 'General', note: 'Mixture-of-experts' },
        { id: '@cf/qwen/qwq-32b', name: 'QwQ 32B', category: 'Reasoning', note: 'Reasoning' },
        {
          id: '@cf/mistralai/mistral-small-3.1-24b-instruct',
          name: 'Mistral Small 3.1 24B',
          category: 'General',
          note: 'Text + vision',
        },
        { id: '@cf/google/gemma-4-26b-a4b-it', name: 'Gemma 4 26B', category: 'General', note: '' },
        { id: '@cf/nvidia/nemotron-3-120b-a12b', name: 'Nemotron 3 120B', category: 'Agentic', note: 'NVIDIA' },
        {
          id: '@cf/ibm-granite/granite-4.0-h-micro',
          name: 'Granite 4.0 Micro',
          category: 'Small',
          note: 'Compact instruction model',
        },
      ],
    },
    microsoftMai: {
      id: 'microsoftMai',
      name: 'Microsoft MAI (Foundry / Azure AI Inference)',
      type: 'OPENAI_COMPAT',
      baseUrl: '', // resolved from env MAI_FOUNDRY_ENDPOINT at call time
      apiKey: '',
      defaultModel: 'mai-thinking-1',
      contextWindow: 256000,
      maxTokens: 8192,
      temperature: 0.2,
      topP: 0.95,
      supportsTools: true,
      stream: true,
      systemPrompt: '',
      isMicrosoftMai: true,
      models: [
        {
          id: 'mai-thinking-1',
          name: 'MAI Thinking 1',
          category: 'Reasoning',
          note: '35B/1T MoE reasoning · 256K ctx · Chat Completions',
        },
        {
          id: 'mai-code-2',
          name: 'MAI Code 2',
          category: 'Coding',
          note: 'Agentic coding · Foundry deployment',
        },
        {
          id: 'mai-code-2-flash',
          name: 'MAI Code 2 Flash',
          category: 'Coding',
          note: 'Fast low-latency coding',
        },
        {
          id: 'mai-code-1.1-flash',
          name: 'MAI Code 1.1 Flash',
          category: 'Coding',
          note: 'Copilot-native inline code (5B)',
        },
        {
          id: 'mai-cyber-2-flash',
          name: 'MAI Cyber 2 Flash',
          category: 'Security',
          note: 'Cybersecurity specialist model',
        },
        {
          id: 'mai-image-2.7',
          name: 'MAI Image 2.7',
          category: 'Image',
          note: 'Text-to-image · routes to image handler',
        },
        {
          id: 'mai-voice-2.1',
          name: 'MAI Voice 2.1',
          category: 'Audio',
          note: 'Text-to-speech via Azure Speech',
        },
        {
          id: 'mai-transcribe-2',
          name: 'MAI Transcribe 2',
          category: 'Audio',
          note: 'Speech-to-text via Azure Speech',
        },
        {
          id: 'mai-realtime-1',
          name: 'MAI Realtime 1',
          category: 'Audio',
          note: 'Speech-to-speech (Realtime API)',
        },
      ],
    },
  },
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
          ...(parsed.providers || {}),
        };
        for (const p of Object.values(providers)) {
          if (p && typeof p.apiKey === 'string') {
            p.apiKey = secureLoad(p.apiKey);
          }
          if (p && typeof p.apiToken === 'string') {
            p.apiToken = secureLoad(p.apiToken);
          }
        }
        const searchKeys = {
          brave: [],
          tavily: [],
          ...(parsed.searchKeys || {}),
        };
        if (Array.isArray(searchKeys.brave)) {
          searchKeys.brave = searchKeys.brave.map(k => (typeof k === 'string' ? secureLoad(k) : k));
        }
        if (Array.isArray(searchKeys.tavily)) {
          searchKeys.tavily = searchKeys.tavily.map(k => (typeof k === 'string' ? secureLoad(k) : k));
        }
        if (parsed.imageGen && typeof parsed.imageGen.apiKey === 'string') {
          parsed.imageGen.apiKey = secureLoad(parsed.imageGen.apiKey);
        }
        if (parsed.videoGen && typeof parsed.videoGen.apiKey === 'string') {
          parsed.videoGen.apiKey = secureLoad(parsed.videoGen.apiKey);
        }
        if (parsed.audioGen) {
          if (typeof parsed.audioGen.apiKey === 'string') {
            parsed.audioGen.apiKey = secureLoad(parsed.audioGen.apiKey);
          }
          if (typeof parsed.audioGen.sttApiKey === 'string') {
            parsed.audioGen.sttApiKey = secureLoad(parsed.audioGen.sttApiKey);
          }
        }
        return {
          ...DEFAULT_SETTINGS,
          ...parsed,
          searchKeys,
          providers,
        };
      }
    } catch (e) {
      console.warn('Could not read settings file, using defaults:', e.message);
    }
    return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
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
      const out = {};
      for (const sel of ['brave', 'tavily']) {
        const prevArr = prevSearchKeys[sel] || [];
        const inArr = Array.isArray(cleanedSettings.searchKeys[sel]) ? cleanedSettings.searchKeys[sel] : [];
        out[sel] = inArr.map((v, i) => (v === REDACTED_SECRET ? (prevArr[i] ?? '') : v));
      }
      cleanedSettings.searchKeys = out;
    }

    // Preserve imageGen, videoGen, and audioGen API keys if redacted placeholder returned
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

    // Build an on-disk snapshot with apiKey values encrypted (DPAPI).
    const diskProviders = {};
    for (const [k, p] of Object.entries(this.settings.providers)) {
      diskProviders[k] = p
        ? {
            ...p,
            apiKey: typeof p.apiKey === 'string' ? secureStore(p.apiKey) : p.apiKey,
            apiToken: typeof p.apiToken === 'string' ? secureStore(p.apiToken) : p.apiToken,
          }
        : p;
    }
    const diskSearchKeys = {
      brave: Array.isArray(this.settings.searchKeys?.brave)
        ? this.settings.searchKeys.brave.map(k => (typeof k === 'string' ? secureStore(k) : k))
        : [],
      tavily: Array.isArray(this.settings.searchKeys?.tavily)
        ? this.settings.searchKeys.tavily.map(k => (typeof k === 'string' ? secureStore(k) : k))
        : [],
    };
    const diskImageGen = this.settings.imageGen
      ? {
          ...this.settings.imageGen,
          apiKey: typeof this.settings.imageGen.apiKey === 'string' ? secureStore(this.settings.imageGen.apiKey) : this.settings.imageGen.apiKey,
        }
      : this.settings.imageGen;
    const diskVideoGen = this.settings.videoGen
      ? {
          ...this.settings.videoGen,
          apiKey: typeof this.settings.videoGen.apiKey === 'string' ? secureStore(this.settings.videoGen.apiKey) : this.settings.videoGen.apiKey,
        }
      : this.settings.videoGen;
    const diskAudioGen = this.settings.audioGen
      ? {
          ...this.settings.audioGen,
          apiKey: typeof this.settings.audioGen.apiKey === 'string' ? secureStore(this.settings.audioGen.apiKey) : this.settings.audioGen.apiKey,
          sttApiKey: typeof this.settings.audioGen.sttApiKey === 'string' ? secureStore(this.settings.audioGen.sttApiKey) : this.settings.audioGen.sttApiKey,
        }
      : this.settings.audioGen;

    const diskSettings = {
      ...this.settings,
      providers: diskProviders,
      searchKeys: diskSearchKeys,
      imageGen: diskImageGen,
      videoGen: diskVideoGen,
      audioGen: diskAudioGen,
    };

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
      for (const sel of ['brave', 'tavily']) {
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
}

export const configManager = new ConfigManager();
