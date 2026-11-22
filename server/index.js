/* eslint-disable no-console */
import express from 'express';
import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import path from 'path';
import fs from 'fs';
import cors from 'cors';
import { spawn, exec } from 'child_process';
import util from 'util';
import { fileURLToPath } from 'url';
import { isLoopbackHost, isAllowedWsOrigin } from './ws/originPolicy.js';

const execPromise = util.promisify(exec);

import { configManager, REDACTED_SECRET } from './config.js';
import { repoUpdater } from './updater.js';
import { maskSecrets } from './lib/security.js';
import { costLedger } from './lib/costLedger.js';
import { activityTracker } from './lib/activity.js';
import { filterSessions, paginateSessions, bulkDeleteSessions } from './lib/sessionsUtil.js';
import { AutomationsScheduler } from './lib/automations.js';
import { ToolRegistry } from './tools/index.js';
import { AgentEngine } from './agentEngine.js';
import { TerminalSession } from './terminal.js';
import { checkpointManager } from './checkpoint.js';
import { fileHistory } from './lib/fileHistory.js';
import { exportChats, importChats, exportSettingsEncrypted, importSettingsEncrypted } from './lib/backup.js';
import { browserController } from './browser/browserController.js';
import * as cookieImporter from './browser/cookieImport.js';
import { generateRepoMap } from './repomap.js';
import { mcpManager } from './mcpManager.js';
import { parsePaste } from './lib/mcpConfigParser.js';
import { skillsManager } from './skills/index.js';
import { getUserDataDir, getIdentity } from './lib/userIdentity.js';
import {
  registerAccount,
  authenticatePassword,
  createSession,
  getUserByToken,
  destroySession,
  setAuthCookie,
  clearAuthCookie,
  getCookie,
  AUTH_COOKIE,
} from './lib/auth.js';
import { chatbridgeRouter } from '../chatbridge/src/harness-router.js';
import { getProviderInstance, HarnessKeylessProvider } from './llm/providers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

// Per-OS-user namespace so multiple accounts on one machine never share chat
// state. All persistent per-session data lives under this directory.
const USER_DATA_DIR = getUserDataDir(ROOT_DIR);
try {
  fs.mkdirSync(USER_DATA_DIR, { recursive: true });
} catch {
  /* ignore */
}

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));

// Auth: resolve the logged-in account from the HTTP-only session cookie.
app.use((req, res, next) => {
  req.auth = null;
  const token = getCookie(req, AUTH_COOKIE);
  if (token) {
    const acc = getUserByToken(ROOT_DIR, token);
    if (acc) req.auth = { user: acc, token };
  }
  next();
});

// Chat storage is scoped to the authenticated account.
app.use((req, res, next) => {
  if (req.auth && req.auth.user) {
    req.scope = { dataDir: req.auth.user.dataDir, userId: req.auth.user.username, isOwner: true };
  } else {
    req.scope = null;
  }
  next();
});

// Gate all chat/history endpoints behind login.
const requireAuth = (req, res, next) => {
  if (!req.scope) return res.status(401).json({ error: 'login_required' });
  next();
};
app.use('/api/sessions', requireAuth);
app.use('/api/history', requireAuth);

// Permissive Content-Security-Policy supporting local developer tools, agent viewports, and eval
app.use((req, res, next) => {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: ws: wss: http: https:; " +
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: https://cdn.jsdelivr.net https:; " +
      "script-src-elem 'self' 'unsafe-inline' 'unsafe-eval' blob: https://cdn.jsdelivr.net https:; " +
      "worker-src 'self' blob:; " +
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https:; " +
      "font-src 'self' https://fonts.gstatic.com data: https:; " +
      "img-src 'self' data: blob: http: https:; " +
      "connect-src 'self' ws: wss: http: https:; " +
      "frame-src 'self' * blob: data:;",
  );
  next();
});

// --- Health / liveness endpoint (excluded from rate limiting) ---
app.get('/healthz', (req, res) => {
  res.json({ ok: true, uptime: process.uptime(), version: '1.1.0', time: new Date().toISOString() });
});

// --- Simple per-IP REST rate limiter (token bucket) ---
const RATE_LIMIT_WINDOW_MS = 60000;
const RATE_LIMIT_MAX_HITS = 600; // 600 req/min per IP cap
const rateBuckets = new Map();
app.use((req, res, next) => {
  const ip = req.ip || req.connection?.remoteAddress || 'unknown';
  const now = Date.now();
  let b = rateBuckets.get(ip);
  if (!b || now - b.resetAt > RATE_LIMIT_WINDOW_MS) {
    b = { hits: 0, resetAt: now };
    rateBuckets.set(ip, b);
  }
  b.hits += 1;
  if (b.hits > RATE_LIMIT_MAX_HITS) {
    return res.status(429).json({ error: 'Too many requests. Please slow down.' });
  }
  next();
});

// Initial settings
const settings = configManager.getSettings();
const activeWorkspace =
  settings.currentWorkspace && fs.existsSync(settings.currentWorkspace) ? settings.currentWorkspace : ROOT_DIR;
const toolRegistry = new ToolRegistry(activeWorkspace);
skillsManager.setWorkspace(activeWorkspace);
const agentEngine = new AgentEngine(toolRegistry, configManager);
let terminalSession = new TerminalSession(activeWorkspace);

// Apply persisted browser headless preference (default headless). Visible /
// non-headless mode is required to pass AWS WAF bot challenges on sites like
// DeepSeek; without it those sites fail to load chunks.
browserController.isHeadless = settings.browserHeadless !== false;

// Use a persistent browser profile so logins (cookies / localStorage) survive
// server restarts and headless↔visible toggles. Without this, every browser
// relaunch starts from a clean slate and the user has to re-authenticate.
browserController.setProfileDir(path.join(USER_DATA_DIR, 'browser-profile'));

// --- ChatBridge (hosted-LLM continuity layer) — mounted for the internal browser ---
app.use('/chatbridge', chatbridgeRouter({
  dataDir: USER_DATA_DIR,
  workspace: activeWorkspace,
}));

// Activity observability: record agent tool runs as they happen.
agentEngine.on('tool_started', e => {
  activityTracker.record({ source: 'agent', tool: e.tool || e.name || 'run', ok: true });
});
agentEngine.on('tool_finished', e => {
  activityTracker.record({
    source: 'agent',
    tool: e.tool || e.name || 'run',
    ok: !e.error,
    error: e.error || null,
  });
});

// Automation scheduler: mirror of Manus "Automations" (schedule/event-triggered runs).
const automationsScheduler = new AutomationsScheduler(path.join(USER_DATA_DIR, 'automations.json'));
automationsScheduler.setHandler(async item => {
  const sessionId = item.sessionId || `session_auto_${Date.now()}`;
  await agentEngine.run({
    sessionId,
    prompt: item.prompt,
    history: [],
    workspaceRoot: toolRegistry.workspaceRoot,
    permissionMode: configManager.getSettings().permissionMode,
  });
});
automationsScheduler.start();

// Persistent checkpoints: undo history survives a restart.
checkpointManager.setPersistenceDir(path.join(USER_DATA_DIR, 'checkpoints'));

// Start upstream repo auto-updater polling
if (settings.autoUpdateEnabled) {
  repoUpdater.startAutoPolling(settings.autoUpdateIntervalMinutes || 30);
}

// REST API Endpoints

// 1. Status & Overview
app.get('/api/status', async (req, res) => {
  try {
    const upstream = repoUpdater.cachedStatus || (await repoUpdater.checkUpdates().catch(() => null));
    res.json({
      name: 'Windows Harness',
      version: '1.1.0',
      activeWorkspace: toolRegistry.workspaceRoot,
      activeProvider: configManager.getSettings().activeProvider,
      activeModel: configManager.getSettings().activeModel,
      permissionMode: configManager.getSettings().permissionMode,
      agentMode: configManager.getSettings().agentMode,
      upstream,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 1.5. Identity — exposes the per-OS-user namespace. The frontend uses this to
// scope its localStorage keys so two users on one machine can't collide.
app.get('/api/identity', (req, res) => {
  const base = getIdentity(ROOT_DIR);
  const user = req.auth?.user
    ? { id: req.auth.user.id, username: req.auth.user.username, dataDir: req.auth.user.dataDir }
    : null;
  res.json({
    ...base,
    user,
    isAuthenticated: !!user,
    userId: user ? user.username : 'guest',
    dataDir: user ? user.dataDir : base.dataDir,
  });
});

// ── Authentication ──────────────────────────────────────────────────────────
app.post('/api/auth/register', (req, res) => {
  const r = registerAccount(ROOT_DIR, req.body || {});
  if (r.error) return res.status(400).json({ error: r.error });
  const token = createSession(ROOT_DIR, r.user.id);
  setAuthCookie(res, token);
  res.json({ success: true, user: r.user });
});

app.post('/api/auth/login', (req, res) => {
  const r = authenticatePassword(ROOT_DIR, req.body || {});
  if (r.error) return res.status(401).json({ error: r.error });
  const token = createSession(ROOT_DIR, r.user.id);
  setAuthCookie(res, token);
  res.json({ success: true, user: r.user });
});

app.post('/api/auth/logout', (req, res) => {
  destroySession(ROOT_DIR, getCookie(req, AUTH_COOKIE));
  clearAuthCookie(res);
  res.json({ success: true });
});

app.get('/api/auth/me', (req, res) => {
  res.json({ user: req.auth?.user ? { id: req.auth.user.id, username: req.auth.user.username } : null });
});

// 2. Settings
app.get('/api/settings', (req, res) => {
  res.json(configManager.getSettings());
});

app.post('/api/settings', (req, res) => {
  try {
    const updated = configManager.saveSettings(req.body);
    if (updated.currentWorkspace) {
      toolRegistry.setWorkspace(updated.currentWorkspace);
      terminalSession.resizeCwd(updated.currentWorkspace);
    }
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Live model catalog (dynamically refreshed) ───────────────────────────────
const imgModelsCacheMap = new Map();

const STATIC_IMAGE_MODELS = [
  { id: 'flux-2-dev', name: 'FLUX.2 dev', author: 'Black Forest Labs', provider: 'cloudflare' },
  { id: 'flux-1-schnell', name: 'FLUX.1 schnell', author: 'Black Forest Labs', provider: 'cloudflare' },
  { id: 'flux-2-klein-4b', name: 'FLUX.2 klein 4B', author: 'Black Forest Labs', provider: 'cloudflare' },
  { id: 'flux-2-klein-9b', name: 'FLUX.2 klein 9B', author: 'Black Forest Labs', provider: 'cloudflare' },
  { id: 'sdxl-lightning', name: 'SDXL-Lightning', author: 'ByteDance', provider: 'cloudflare' },
  { id: '@cf/stabilityai/stable-diffusion-xl-base-1.0', name: 'SDXL base 1.0', author: 'Stability AI', provider: 'cloudflare' },
  { id: 'dreamshaper-8-lcm', name: 'DreamShaper 8 LCM', author: 'Lykon', provider: 'cloudflare' },
  { id: '@cf/runwayml/stable-diffusion-v1-5-inpainting', name: 'SD 1.5 inpainting', author: 'Runway', provider: 'cloudflare' },
  { id: '@cf/leonardo/lucid-origin', name: 'Lucid Origin', author: 'Leonardo.AI', provider: 'cloudflare' },
  { id: '@cf/leonardo/phoenix-1.0', name: 'Phoenix 1.0', author: 'Leonardo.AI', provider: 'cloudflare' },
];

const POLLINATIONS_IMAGE_MODELS = [
  { id: 'flux', name: 'FLUX.1 Schnell (Default)', author: 'Black Forest Labs · High Quality', note: '100% Free · Keyless' },
  { id: 'flux-realism', name: 'FLUX Realism', author: 'Pollinations · Photorealistic', note: '100% Free · Keyless' },
  { id: 'flux-anime', name: 'FLUX Anime', author: 'Pollinations · Anime & Manga', note: '100% Free · Keyless' },
  { id: 'flux-3d', name: 'FLUX 3D', author: 'Pollinations · 3D Render', note: '100% Free · Keyless' },
  { id: 'flux-pro', name: 'FLUX.1 Pro', author: 'Black Forest Labs', note: '100% Free · Keyless' },
  { id: 'turbo', name: 'SDXL Turbo', author: 'Stability AI · Fast', note: '100% Free · Keyless' },
  { id: 'any-dark', name: 'Any Dark', author: 'Pollinations · Dark/Gothic Style', note: '100% Free · Keyless' },
  { id: 'sana', name: 'Sana (Efficient 4K)', author: 'NVidia · Sana', note: '100% Free · Keyless' },
];

const GEMINI_IMAGE_MODELS = [
  { id: 'gemini-2.5-flash-image', name: 'Gemini 2.5 Flash Image (Nano Banana)', author: 'Google DeepMind', note: 'Fast & High Res' },
  { id: 'imagen-3.0-generate-002', name: 'Imagen 3.0 Generate 002', author: 'Google DeepMind', note: 'Photorealistic SOTA' },
  { id: 'imagen-3.0-fast-generate-001', name: 'Imagen 3.0 Fast Generate 001', author: 'Google DeepMind', note: 'Fast Generation' },
  { id: 'imagen-3.0-capability-001', name: 'Imagen 3.0 Capability 001', author: 'Google DeepMind', note: 'Creative Multimodal' },
];

const HUGGINGFACE_IMAGE_MODELS = [
  { id: 'black-forest-labs/FLUX.1-dev', name: 'FLUX.1 Dev', author: 'Black Forest Labs', note: 'Community SOTA' },
  { id: 'black-forest-labs/FLUX.1-schnell', name: 'FLUX.1 Schnell', author: 'Black Forest Labs', note: 'Ultra-Fast 4-Step' },
  { id: 'stabilityai/stable-diffusion-xl-base-1.0', name: 'Stable Diffusion XL Base 1.0', author: 'Stability AI', note: 'High Definition' },
  { id: 'stabilityai/stable-diffusion-3.5-large', name: 'Stable Diffusion 3.5 Large', author: 'Stability AI', note: 'Latest Architecture' },
  { id: 'ByteDance/SDXL-Lightning', name: 'SDXL-Lightning', author: 'ByteDance', note: 'Lightning Fast' },
  { id: 'runwayml/stable-diffusion-v1-5', name: 'Stable Diffusion v1.5', author: 'Runway', note: 'Classic Versatile' },
];

const MAI_IMAGE_MODELS = [
  { id: 'microsoft/mai-image-2.7', name: 'MAI Image 2.7', author: 'Microsoft AI', note: 'Web · uses your signed-in Microsoft browser session', provider: 'mai', mode: 'web' },
  { id: 'microsoft/mai-image-2.7-flash', name: 'MAI Image 2.7 Flash (fast)', author: 'Microsoft AI', note: 'Web · uses your signed-in Microsoft browser session', provider: 'mai', mode: 'web' },
  { id: 'microsoft/mai-image-2.6', name: 'MAI Image 2.6', author: 'Microsoft AI', note: 'Web · uses your signed-in Microsoft browser session', provider: 'mai', mode: 'web' },
  { id: 'microsoft/mai-image-2.5', name: 'MAI Image 2.5', author: 'Microsoft AI', note: 'Web · uses your signed-in Microsoft browser session', provider: 'mai', mode: 'web' },
];



const OPENAI_IMAGE_MODELS = [
  { id: 'dall-e-3', name: 'DALL-E 3', author: 'OpenAI', note: 'High Detail & Prompt Adherence' },
  { id: 'dall-e-2', name: 'DALL-E 2', author: 'OpenAI', note: 'Fast Standard' },
  { id: 'agnes-image-2.5-flash', name: 'Agnes Image 2.5 Flash', author: 'Agnes Gateway', note: 'Adaptive High-Speed' },
  { id: 'flux-2-dev', name: 'FLUX.2 Dev Gateway', author: 'OpenAI-Compatible Gateway', note: 'Custom Endpoint' },
  { id: 'sdxl-lightning', name: 'SDXL Lightning Gateway', author: 'OpenAI-Compatible Gateway', note: 'Custom Endpoint' },
];

const AUTO_IMAGE_MODELS = [
  { id: 'flux', name: 'FLUX.1 Schnell (Pollinations Free)', author: 'Black Forest Labs', note: '✨ Recommended · 100% Free' },
  { id: 'flux-2-dev', name: 'FLUX.2 Dev (Cloudflare / Gateway)', author: 'Black Forest Labs', note: '✨ High Quality' },
  { id: 'imagen-3.0-generate-002', name: 'Imagen 3 (Google Gemini)', author: 'Google DeepMind', note: 'Photorealistic' },
  { id: 'dall-e-3', name: 'DALL-E 3 (OpenAI)', author: 'OpenAI', note: 'High Detail' },
  { id: 'flux-1-schnell', name: 'FLUX.1 Schnell (Cloudflare)', author: 'Cloudflare Workers AI', note: 'Fast Free Tier' },
  { id: 'sdxl-lightning', name: 'SDXL-Lightning (Fast SDXL)', author: 'ByteDance', note: 'Ultra-Fast' },
  { id: 'agnes-image-2.5-flash', name: 'Agnes Image 2.5 Flash', author: 'Adaptive Gateway', note: 'Adaptive' },
  { id: 'microsoft/mai-image-2.5', name: 'MAI Image 2.5 (Microsoft)', author: 'Microsoft AI', note: 'Photo-realistic SOTA' },
  { id: 'microsoft/mai-image-2.5', name: 'MAI Image 2.5 (Microsoft AI)', author: 'Microsoft AI', note: 'fal.ai · photorealistic · FAL_KEY' },
];

// 1. GET /api/img-models — Multi-provider live image models discovery
app.get('/api/img-models', async (req, res) => {
  const provider = (req.query.provider || req.body?.provider || 'auto').toLowerCase().trim();
  const force = req.query.refresh === '1' || req.query.force === '1';
  const now = Date.now();
  const CACHE_TTL = 30 * 60 * 1000; // 30 minutes cache per provider

  const cached = imgModelsCacheMap.get(provider);
  if (cached && !force && now - cached.at < CACHE_TTL) {
    return res.json(cached.data);
  }

  const allSettings = configManager.getSettings();
  const imageGen = allSettings.imageGen || {};
  const cfSettings = allSettings.providers?.cloudflare || {};

  try {
    if (provider === 'pollinations') {
      let liveList = [];
      try {
        const resp = await fetch('https://image.pollinations.ai/models', { signal: AbortSignal.timeout(5000) });
        if (resp.ok) {
          const arr = await resp.json();
          if (Array.isArray(arr)) {
            liveList = arr.map(id => ({
              id: String(id),
              name: String(id).toUpperCase(),
              author: 'Pollinations Live',
              note: '100% Free · Keyless',
            }));
          }
        }
      } catch {}

      const map = new Map();
      POLLINATIONS_IMAGE_MODELS.forEach(m => map.set(m.id, m));
      liveList.forEach(m => {
        if (!map.has(m.id)) map.set(m.id, m);
      });
      const data = {
        provider: 'pollinations',
        updatedAt: new Date().toISOString(),
        source: 'pollinations-live',
        imageModels: Array.from(map.values()),
      };
      imgModelsCacheMap.set(provider, { at: now, data });
      return res.json(data);
    }

    if (provider === 'cloudflare') {
      const token = req.query.apiKey || req.query.apiToken || process.env.CF_API_TOKEN || cfSettings.apiToken || imageGen.apiKey || '';
      const account = req.query.accountId || process.env.CF_ACCOUNT_ID || cfSettings.accountId || '';
      if (!token || !account) {
        // Return standard Cloudflare models with clear instructions
        const data = {
          provider: 'cloudflare',
          updatedAt: new Date().toISOString(),
          source: 'cloudflare-snapshot',
          note: 'Set Cloudflare Account ID & API Token in Chat tab for live catalog discovery.',
          imageModels: STATIC_IMAGE_MODELS,
        };
        imgModelsCacheMap.set(provider, { at: now, data });
        return res.json(data);
      }

      const APIUrl = `https://api.cloudflare.com/client/v4/accounts/${account}/ai/models/search?per_page=100&page=1`;
      const r = await fetch(APIUrl, {
        headers: { authorization: 'Bearer ' + token },
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) throw new Error(`Cloudflare API returned HTTP ${r.status}`);
      const j = await r.json();
      const list = (j.result && (j.result.models || j.result)) || [];
      const IMG_RE = /flux|sdxl|diffusion|dreamshaper|leonardo|kolors|playground|stable|dall|image/i;
      const discovered = list
        .filter(
          m =>
            (m.task_type && /text-to-image|image/i.test(m.task_type)) ||
            IMG_RE.test(m.id || '') ||
            IMG_RE.test(m.name || ''),
        )
        .map(m => {
          const fullId = m.name || m.id;
          const cleanName = m.name ? m.name.replace(/^@cf\/[^/]+\//, '') : fullId;
          return {
            id: fullId,
            name: cleanName,
            author: m.author || (m.name && m.name.split('/')[1]) || 'Cloudflare AI',
            note: 'Cloudflare Workers AI',
          };
        });

      // Merge with STATIC_IMAGE_MODELS to ensure standard short ids like 'flux-2-dev' work
      const map = new Map();
      STATIC_IMAGE_MODELS.forEach(m => map.set(m.id, m));
      discovered.forEach(m => map.set(m.id, m));

      const data = {
        provider: 'cloudflare',
        updatedAt: new Date().toISOString(),
        source: 'cloudflare-live',
        totalModels: discovered.length,
        imageModels: Array.from(map.values()),
      };
      imgModelsCacheMap.set(provider, { at: now, data });
      return res.json(data);
    }

    if (provider === 'gemini') {
      const apiKey = req.query.apiKey || process.env.GEMINI_API_KEY || allSettings.providers?.gemini?.apiKey || imageGen.apiKey || '';
      let liveList = [];
      if (apiKey && apiKey !== REDACTED_SECRET) {
        try {
          const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`, {
            signal: AbortSignal.timeout(8000),
          });
          if (resp.ok) {
            const data = await resp.json();
            const rawModels = data.models || [];
            liveList = rawModels
              .filter(m => /image|imagen|vision/i.test(m.name || '') || (m.supportedGenerationMethods && m.supportedGenerationMethods.some(g => /image/i.test(g))))
              .map(m => {
                const id = (m.name || '').replace(/^models\//, '');
                return {
                  id,
                  name: m.displayName || id,
                  author: 'Google DeepMind',
                  note: 'Gemini Live Discovery',
                };
              });
          }
        } catch {}
      }

      const map = new Map();
      GEMINI_IMAGE_MODELS.forEach(m => map.set(m.id, m));
      liveList.forEach(m => map.set(m.id, m));

      const data = {
        provider: 'gemini',
        updatedAt: new Date().toISOString(),
        source: liveList.length > 0 ? 'gemini-live' : 'gemini-snapshot',
        imageModels: Array.from(map.values()),
      };
      imgModelsCacheMap.set(provider, { at: now, data });
      return res.json(data);
    }

    if (provider === 'huggingface') {
      const data = {
        provider: 'huggingface',
        updatedAt: new Date().toISOString(),
        source: 'huggingface-curated',
        imageModels: HUGGINGFACE_IMAGE_MODELS,
      };
      imgModelsCacheMap.set(provider, { at: now, data });
      return res.json(data);
    }



    if (provider === 'mai') {
      const data = {
        provider: 'mai',
        updatedAt: new Date().toISOString(),
        source: 'mai-curated',
        imageModels: MAI_IMAGE_MODELS,
      };
      imgModelsCacheMap.set(provider, { at: now, data });
      return res.json(data);
    }

    if (provider === 'openai-compat' || provider === 'custom') {
      const baseUrl = req.query.baseUrl || imageGen.apiBase || allSettings.providers?.custom?.baseUrl || '';
      const apiKey = req.query.apiKey || imageGen.apiKey || allSettings.providers?.custom?.apiKey || '';
      let liveList = [];

      if (baseUrl) {
        const cleanBase = baseUrl.replace(/\/+$/, '');
        const endpoints = cleanBase.endsWith('/v1')
          ? [`${cleanBase}/models`, `${cleanBase.slice(0, -3)}/models`]
          : [`${cleanBase}/v1/models`, `${cleanBase}/models`];

        const headers = { 'User-Agent': 'WindowsHarness/1.0', Accept: 'application/json' };
        if (apiKey && apiKey !== REDACTED_SECRET) {
          headers.Authorization = apiKey.startsWith('Bearer ') ? apiKey : `Bearer ${apiKey}`;
        }
        const rawHeaders = req.query.customHeaders || imageGen.customHeaders;
        if (rawHeaders) {
          let extra = rawHeaders;
          if (typeof extra === 'string') {
            try { extra = JSON.parse(extra); } catch {}
          }
          if (typeof extra === 'object' && extra !== null) {
            Object.assign(headers, extra);
          }
        }

        for (const ep of endpoints) {
          try {
            const resp = await fetch(ep, { headers, signal: AbortSignal.timeout(6000) });
            if (resp.ok) {
              const jd = await resp.json();
              const arr = Array.isArray(jd) ? jd : jd.data || [];
              liveList = arr.map(m => {
                const id = typeof m === 'string' ? m : m.id || m.name || '';
                const name = typeof m === 'string' ? m : m.name || m.id || '';
                return { id, name, author: m.owned_by || 'Custom Endpoint', note: 'Custom Gateway' };
              }).filter(m => m.id);
              if (liveList.length > 0) break;
            }
          } catch {}
        }
      }

      const map = new Map();
      OPENAI_IMAGE_MODELS.forEach(m => map.set(m.id, m));
      liveList.forEach(m => map.set(m.id, m));

      const data = {
        provider,
        updatedAt: new Date().toISOString(),
        source: liveList.length > 0 ? 'custom-endpoint-live' : 'openai-compat-curated',
        imageModels: Array.from(map.values()),
      };
      imgModelsCacheMap.set(provider, { at: now, data });
      return res.json(data);
    }

    // Default / Auto
    const data = {
      provider: 'auto',
      updatedAt: new Date().toISOString(),
      source: 'auto-curated',
      imageModels: AUTO_IMAGE_MODELS,
    };
    imgModelsCacheMap.set('auto', { at: now, data });
    return res.json(data);
  } catch (err) {
    const fallbackList = provider === 'pollinations'
      ? POLLINATIONS_IMAGE_MODELS
      : provider === 'cloudflare'
        ? STATIC_IMAGE_MODELS
        : provider === 'gemini'
          ? GEMINI_IMAGE_MODELS
            : provider === 'huggingface'
            ? HUGGINGFACE_IMAGE_MODELS
            : provider === 'mai'
              ? MAI_IMAGE_MODELS
              : AUTO_IMAGE_MODELS;

    return res.json({
      provider,
      updatedAt: new Date().toISOString(),
      source: 'fallback-snapshot',
      error: err.message,
      imageModels: fallbackList,
    });
  }
});

// ── Live Video Models Catalog ────────────────────────────────────────────────
const VIDEO_MODELS = {
  gemini: [
    { id: 'veo-3.0-generate-001', name: 'Veo 3.0 (Cinematic HD)', author: 'Google DeepMind', note: 'Flagship 1080p Video' },
    { id: 'veo-2.0-generate-001', name: 'Veo 2.0 (High Quality)', author: 'Google DeepMind', note: 'Consistent Physics' },
  ],
  fal: [
    { id: 'fal-ai/ltx-video/v2/text-to-video', name: 'LTX Video v2 (Fast Cinematic)', author: 'Lightricks · fal.ai', note: 'High Resolution & Fast' },
    { id: 'fal-ai/hunyuan-video', name: 'Tencent Hunyuan Video', author: 'Tencent · fal.ai', note: 'Open Source SOTA' },
    { id: 'fal-ai/fast-svd/text-to-video', name: 'Fast SVD', author: 'Stability AI · fal.ai', note: 'Rapid Motion' },
  ],
  replicate: [
    { id: 'wan-video/wan-2.1-t2v-14b', name: 'Wan 2.1 14B Text-to-Video', author: 'Wan Video · Replicate', note: 'SOTA Photorealistic' },
    { id: 'kwaivgi/kling-v1.6-standard', name: 'Kling v1.6 Standard', author: 'Kuaishou · Replicate', note: 'High Fidelity Motion' },
    { id: 'stability-ai/stable-video-diffusion', name: 'Stable Video Diffusion', author: 'Stability AI', note: 'Video Generation' },
  ],
  custom: [
    { id: 'cogvideox-5b', name: 'CogVideoX 5B', author: 'THUDM', note: 'Local / Self-Hosted' },
    { id: 'mochi-1-preview', name: 'Mochi 1 Preview', author: 'Genmo', note: 'High Motion Quality' },
    { id: 'ltx-video', name: 'LTX Video', author: 'Lightricks', note: 'Custom Endpoint' },
  ],
  auto: [
    { id: 'veo-3.0-generate-001', name: 'Veo 3.0 (Google DeepMind)', author: 'Google', note: '✨ Cinematic HD' },
    { id: 'fal-ai/ltx-video/v2/text-to-video', name: 'LTX Video v2 (fal.ai)', author: 'Lightricks', note: '✨ Fast & Cinematic' },
    { id: 'wan-video/wan-2.1-t2v-14b', name: 'Wan 2.1 14B (Replicate)', author: 'Wan Video', note: 'Photorealistic SOTA' },
    { id: 'cogvideox-5b', name: 'CogVideoX 5B (Local / Gateway)', author: 'THUDM', note: 'Self-Hosted' },
  ],
};

app.all('/api/video-models', async (req, res) => {
  const provider = (req.query.provider || req.body?.provider || 'auto').toLowerCase().trim();
  const allSettings = configManager.getSettings();
  const videoGen = allSettings.videoGen || {};
  const baseUrl = req.query.baseUrl || req.body?.baseUrl || videoGen.apiBase || allSettings.providers?.custom?.baseUrl || '';
  const apiKey = req.query.apiKey || req.body?.apiKey || videoGen.apiKey || allSettings.providers?.custom?.apiKey || '';
  const customHeaders = req.query.customHeaders || req.body?.customHeaders || videoGen.customHeaders || '';

  let liveModels = [];
  if (provider === 'custom' && baseUrl) {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const endpoints = cleanBase.endsWith('/v1')
      ? [`${cleanBase}/models`, `${cleanBase.slice(0, -3)}/models`]
      : [`${cleanBase}/v1/models`, `${cleanBase}/models`];
    const headers = { 'User-Agent': 'WindowsHarness/1.0', Accept: 'application/json' };
    if (apiKey && apiKey !== REDACTED_SECRET) {
      headers.Authorization = apiKey.startsWith('Bearer ') ? apiKey : `Bearer ${apiKey}`;
    }
    if (customHeaders) {
      try {
        const extra = typeof customHeaders === 'string' ? JSON.parse(customHeaders) : customHeaders;
        if (extra && typeof extra === 'object') Object.assign(headers, extra);
      } catch {}
    }
    for (const ep of endpoints) {
      try {
        const resp = await fetch(ep, { headers, signal: AbortSignal.timeout(6000) });
        if (resp.ok) {
          const jd = await resp.json();
          const arr = Array.isArray(jd) ? jd : jd.data || [];
          liveModels = arr.map(m => {
            const id = typeof m === 'string' ? m : m.id || m.name || '';
            const name = typeof m === 'string' ? m : m.name || m.id || '';
            return { id, name, author: m.owned_by || 'Custom Video Gateway', note: 'Discovered Video Model' };
          }).filter(m => m.id);
          if (liveModels.length > 0) break;
        }
      } catch {}
    }
  }

  const map = new Map();
  (VIDEO_MODELS[provider] || VIDEO_MODELS.auto).forEach(m => map.set(m.id, m));
  liveModels.forEach(m => map.set(m.id, m));

  return res.json({
    provider,
    updatedAt: new Date().toISOString(),
    source: liveModels.length > 0 ? 'custom-video-live' : `${provider}-catalog`,
    videoModels: Array.from(map.values()),
  });
});

// ── Live Audio & Speech Models Catalog ───────────────────────────────────────
const AUDIO_TTS_MODELS = {
  browser: [
    { id: 'browser', name: 'Native Web Speech API (Local & Offline)', author: 'Web Standard', note: 'Zero Latency · Offline' },
  ],
  openai: [
    { id: 'tts-1', name: 'OpenAI TTS 1 (Standard Speed)', author: 'OpenAI', note: 'Standard Multi-voice' },
    { id: 'tts-1-hd', name: 'OpenAI TTS 1 HD (High Fidelity)', author: 'OpenAI', note: 'Studio Quality' },
  ],
  gemini: [
    { id: 'gemini-2.0-flash', name: 'Gemini 2.0 Flash Audio', author: 'Google DeepMind', note: 'Multimodal Speech' },
    { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash Audio', author: 'Google DeepMind', note: 'High Speed Audio' },
  ],
  elevenlabs: [
    { id: 'eleven_multilingual_v2', name: 'Eleven Multilingual v2', author: 'ElevenLabs', note: 'Emotional Realism' },
    { id: 'eleven_turbo_v2_5', name: 'Eleven Turbo v2.5', author: 'ElevenLabs', note: 'Ultra-Low Latency' },
    { id: 'eleven_monolingual_v1', name: 'Eleven Monolingual v1', author: 'ElevenLabs', note: 'English Native' },
  ],
  custom: [
    { id: 'kokoro-82m', name: 'Kokoro 82M TTS', author: 'Hexgrad', note: 'Fast & Natural SOTA' },
    { id: 'xtts_v2', name: 'Coqui XTTS v2', author: 'Coqui', note: 'Voice Cloning' },
    { id: 'piper-en', name: 'Piper Neural TTS', author: 'Rhasspy', note: 'Ultra-Fast Local' },
    { id: 'tts-1', name: 'OpenAI-Compatible TTS-1', author: 'Custom Endpoint', note: 'Gateway' },
  ],
};

const AUDIO_STT_MODELS = {
  browser: [
    { id: 'browser', name: 'Native Web Speech Recognition (Browser)', author: 'Web Standard', note: 'Built-in Local' },
  ],
  openai: [
    { id: 'whisper-1', name: 'OpenAI Whisper 1', author: 'OpenAI', note: 'Accurate Multi-Language' },
  ],
  custom: [
    { id: 'whisper-1', name: 'Whisper 1 Endpoint', author: 'Custom Endpoint', note: 'OpenAI-Compatible' },
    { id: 'whisper-large-v3', name: 'Whisper Large v3', author: 'OpenAI / Faster-Whisper', note: 'Highest Accuracy' },
    { id: 'whisper-base', name: 'Whisper Base', author: 'OpenAI / Faster-Whisper', note: 'Low Latency' },
  ],
};

app.all('/api/audio-models', async (req, res) => {
  const type = (req.query.type || req.body?.type || 'tts').toLowerCase().trim();
  const provider = (req.query.provider || req.body?.provider || (type === 'stt' ? 'browser' : 'browser')).toLowerCase().trim();
  const allSettings = configManager.getSettings();
  const audGen = allSettings.audioGen || {};
  const baseUrl = req.query.baseUrl || req.body?.baseUrl || (type === 'stt' ? audGen.sttApiBase : audGen.apiBase) || audGen.apiBase || allSettings.providers?.custom?.baseUrl || '';
  const apiKey = req.query.apiKey || req.body?.apiKey || (type === 'stt' ? audGen.sttApiKey : audGen.apiKey) || audGen.apiKey || allSettings.providers?.custom?.apiKey || '';
  const customHeaders = req.query.customHeaders || req.body?.customHeaders || audGen.customHeaders || '';

  let liveModels = [];
  if (provider === 'custom' && baseUrl) {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const endpoints = cleanBase.endsWith('/v1')
      ? [`${cleanBase}/models`, `${cleanBase.slice(0, -3)}/models`]
      : [`${cleanBase}/v1/models`, `${cleanBase}/models`];
    const headers = { 'User-Agent': 'WindowsHarness/1.0', Accept: 'application/json' };
    if (apiKey && apiKey !== REDACTED_SECRET) {
      headers.Authorization = apiKey.startsWith('Bearer ') ? apiKey : `Bearer ${apiKey}`;
    }
    if (customHeaders) {
      try {
        const extra = typeof customHeaders === 'string' ? JSON.parse(customHeaders) : customHeaders;
        if (extra && typeof extra === 'object') Object.assign(headers, extra);
      } catch {}
    }
    for (const ep of endpoints) {
      try {
        const resp = await fetch(ep, { headers, signal: AbortSignal.timeout(6000) });
        if (resp.ok) {
          const jd = await resp.json();
          const arr = Array.isArray(jd) ? jd : jd.data || [];
          liveModels = arr.map(m => {
            const id = typeof m === 'string' ? m : m.id || m.name || '';
            const name = typeof m === 'string' ? m : m.name || m.id || '';
            return { id, name, author: m.owned_by || 'Custom Audio Gateway', note: type === 'stt' ? 'Discovered STT Model' : 'Discovered TTS Model' };
          }).filter(m => m.id);
          if (liveModels.length > 0) break;
        }
      } catch {}
    }
  }

  const baseList = type === 'stt'
    ? (AUDIO_STT_MODELS[provider] || AUDIO_STT_MODELS.browser)
    : (AUDIO_TTS_MODELS[provider] || AUDIO_TTS_MODELS.browser);

  const map = new Map();
  baseList.forEach(m => map.set(m.id, m));
  liveModels.forEach(m => map.set(m.id, m));

  return res.json({
    type,
    provider,
    updatedAt: new Date().toISOString(),
    source: liveModels.length > 0 ? `custom-${type}-live` : `${provider}-catalog`,
    audioModels: Array.from(map.values()),
  });
});

// Generate an image via the workspace generator (scripts/generate-image.mjs)
app.post('/api/generate-image', async (req, res) => {
  const { prompt, provider, model, video, vmodel, width, height } = req.body || {};
  if (!prompt || !String(prompt).trim()) {
    return res.status(400).json({ error: 'prompt is required' });
  }
  try {
    const { spawn } = await import('node:child_process');
    const cwd = (toolRegistry && toolRegistry.workspaceRoot) || process.cwd();

    // Microsoft MAI Image (Web): drive the signed-in harness browser.
    if (!video && String(provider).toLowerCase() === 'mai') {
      const { generateMaiViaBrowser } = await import('./lib/generateMaiWeb.js');
      const r = await generateMaiViaBrowser(browserController, {
        prompt: String(prompt),
        width,
        height,
        seed: req.body.seed,
        model: String(model || ''),
        outDir: path.join(cwd, 'generated-images'),
      });
      return res.json({
        ok: true,
        file: r.file,
        abs: r.abs,
        provider: 'mai',
        model: r.model,
        kind: 'image',
        note: r.note,
      });
    }

    const args = ['scripts/generate-image.mjs', '--prompt', String(prompt).slice(0, 4000)];
    if (video) args.push('--video');

    const allSettings = configManager.getSettings();
    const settings = allSettings.providers || {};
    const cfSettings = settings.cloudflare || {};
    const geminiSettings = settings.gemini || {};
    const customSettings = settings.custom || {};
    const activeProvId = allSettings.activeProvider;
    const activeProv = settings[activeProvId] || {};
    const imageGen = allSettings.imageGen || {};
    const videoGen = allSettings.videoGen || {};

    const effProvider = provider || (video ? (videoGen.provider || 'auto') : (imageGen.provider || 'auto'));
    if (effProvider) args.push('--provider', String(effProvider));
    if (model) args.push('--model', String(model));
    if (vmodel || (video && effProvider)) args.push('--vmodel', String(vmodel || effProvider));
    if (width) args.push('--width', String(width));
    if (height) args.push('--height', String(height));

    if (video) {
      if (videoGen.durationSeconds) args.push('--duration', String(videoGen.durationSeconds));
      if (videoGen.resolution) args.push('--resolution', String(videoGen.resolution));
      if (videoGen.fps) args.push('--fps', String(videoGen.fps));
      if (videoGen.motionBucket) args.push('--motionBucket', String(videoGen.motionBucket));
      if (videoGen.negativePrompt) args.push('--negativePrompt', String(videoGen.negativePrompt));
    } else {
      if (imageGen.steps) args.push('--steps', String(imageGen.steps));
      if (imageGen.cfgScale) args.push('--cfgScale', String(imageGen.cfgScale));
      if (imageGen.sampler && imageGen.sampler !== 'auto') args.push('--sampler', String(imageGen.sampler));
      if (imageGen.negativePrompt) args.push('--negativePrompt', String(imageGen.negativePrompt));
      if (imageGen.format) args.push('--format', String(imageGen.format));
      if (imageGen.seed !== undefined && imageGen.seed !== -1) args.push('--seed', String(imageGen.seed));
    }

    const childEnv = { ...process.env };
    if (cfSettings.apiToken) childEnv.CF_API_TOKEN = cfSettings.apiToken;
    if (cfSettings.accountId) childEnv.CF_ACCOUNT_ID = cfSettings.accountId;
    if (geminiSettings.apiKey) childEnv.GEMINI_API_KEY = geminiSettings.apiKey;

    // Support OpenAI-compatible & custom image endpoints
    const resolvedBaseUrl = imageGen.apiBase || activeProv.baseUrl || customSettings.baseUrl || process.env.IMAGE_API_BASE;
    const resolvedApiKey = imageGen.apiKey || activeProv.apiKey || customSettings.apiKey || process.env.IMAGE_API_KEY;
    if (resolvedBaseUrl) childEnv.IMAGE_API_BASE = resolvedBaseUrl;
    if (resolvedApiKey) childEnv.IMAGE_API_KEY = resolvedApiKey;
    if (imageGen.customHeaders) {
      childEnv.IMAGE_CUSTOM_HEADERS = typeof imageGen.customHeaders === 'object'
        ? JSON.stringify(imageGen.customHeaders)
        : imageGen.customHeaders;
    }

    // Video credentials
    const resolvedVideoBaseUrl = videoGen.apiBase || customSettings.baseUrl || process.env.VIDEO_API_BASE;
    const resolvedVideoApiKey = videoGen.apiKey || customSettings.apiKey || process.env.VIDEO_API_KEY;
    if (resolvedVideoBaseUrl) childEnv.VIDEO_API_BASE = resolvedVideoBaseUrl;
    if (resolvedVideoApiKey) childEnv.VIDEO_API_KEY = resolvedVideoApiKey;
    if (videoGen.customHeaders) {
      childEnv.VIDEO_CUSTOM_HEADERS = typeof videoGen.customHeaders === 'object'
        ? JSON.stringify(videoGen.customHeaders)
        : videoGen.customHeaders;
    }
    if (videoGen.apiKey || process.env.FAL_KEY) childEnv.FAL_KEY = videoGen.apiKey || process.env.FAL_KEY;
    if (imageGen.hfToken || process.env.HF_TOKEN) childEnv.HF_TOKEN = imageGen.hfToken || process.env.HF_TOKEN;
    childEnv.MAI_FOUNDRY_ENDPOINT = settings.mai?.endpoint || process.env.MAI_FOUNDRY_ENDPOINT || '';
    childEnv.MAI_FOUNDRY_KEY = settings.mai?.apiKey || process.env.MAI_FOUNDRY_KEY || '';
    const out = await new Promise((resolve, reject) => {
      const p = spawn(process.execPath, args, { cwd, windowsHide: true, env: childEnv });
      let stdout = '';
      let stderr = '';
      p.stdout.on('data', d => (stdout += d));
      p.stderr.on('data', d => (stderr += d));
      p.on('error', reject);
      p.on('close', code =>
        code === 0 ? resolve(stdout) : reject(new Error(stderr.trim() || `generator exited ${code}`)),
      );
    });
    let parsed = null;
    try {
      parsed = JSON.parse(out);
    } catch {
      /* not JSON */
    }
    if (parsed && parsed.ok) {
      return res.json({
        ok: true,
        file: parsed.file,
        abs: parsed.abs,
        provider: parsed.provider,
        model: parsed.model,
        kind: parsed.kind || (video ? 'video' : 'image'),
        note: parsed.note,
      });
    }
    res.status(500).json({ error: out.slice(0, 300) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Dedicated video generation endpoint
app.post('/api/generate-video', async (req, res) => {
  const { prompt, provider, model, vmodel } = req.body || {};
  if (!prompt || !String(prompt).trim()) {
    return res.status(400).json({ error: 'prompt is required' });
  }
  try {
    const { spawn } = await import('node:child_process');
    const cwd = (toolRegistry && toolRegistry.workspaceRoot) || process.cwd();
    const args = ['scripts/generate-image.mjs', '--prompt', String(prompt).slice(0, 4000), '--video'];

    const allSettings = configManager.getSettings();
    const settings = allSettings.providers || {};
    const cfSettings = settings.cloudflare || {};
    const geminiSettings = settings.gemini || {};
    const customSettings = settings.custom || {};
    const videoGen = allSettings.videoGen || {};

    const effProvider = provider || videoGen.provider || 'auto';
    if (effProvider) args.push('--provider', String(effProvider));
    if (model) args.push('--model', String(model));
    if (vmodel || effProvider) args.push('--vmodel', String(vmodel || effProvider));

    if (videoGen.durationSeconds) args.push('--duration', String(videoGen.durationSeconds));
    if (videoGen.resolution) args.push('--resolution', String(videoGen.resolution));
    if (videoGen.fps) args.push('--fps', String(videoGen.fps));
    if (videoGen.motionBucket) args.push('--motionBucket', String(videoGen.motionBucket));
    if (videoGen.negativePrompt) args.push('--negativePrompt', String(videoGen.negativePrompt));

    const childEnv = { ...process.env };
    if (cfSettings.apiToken) childEnv.CF_API_TOKEN = cfSettings.apiToken;
    if (cfSettings.accountId) childEnv.CF_ACCOUNT_ID = cfSettings.accountId;
    if (geminiSettings.apiKey) childEnv.GEMINI_API_KEY = geminiSettings.apiKey;

    const resolvedVideoBaseUrl = videoGen.apiBase || customSettings.baseUrl || process.env.VIDEO_API_BASE;
    const resolvedVideoApiKey = videoGen.apiKey || customSettings.apiKey || process.env.VIDEO_API_KEY;
    if (resolvedVideoBaseUrl) childEnv.VIDEO_API_BASE = resolvedVideoBaseUrl;
    if (resolvedVideoApiKey) childEnv.VIDEO_API_KEY = resolvedVideoApiKey;
    if (videoGen.customHeaders) {
      childEnv.VIDEO_CUSTOM_HEADERS = typeof videoGen.customHeaders === 'object'
        ? JSON.stringify(videoGen.customHeaders)
        : videoGen.customHeaders;
    }
    if (videoGen.apiKey || process.env.FAL_KEY) childEnv.FAL_KEY = videoGen.apiKey || process.env.FAL_KEY;

    const out = await new Promise((resolve, reject) => {
      const p = spawn(process.execPath, args, { cwd, windowsHide: true, env: childEnv });
      let stdout = '';
      let stderr = '';
      p.stdout.on('data', d => (stdout += d));
      p.stderr.on('data', d => (stderr += d));
      p.on('error', reject);
      p.on('close', code =>
        code === 0 ? resolve(stdout) : reject(new Error(stderr.trim() || `generator exited ${code}`)),
      );
    });
    let parsed = null;
    try {
      parsed = JSON.parse(out);
    } catch {}
    if (parsed && parsed.ok) {
      return res.json({
        ok: true,
        file: parsed.file,
        abs: parsed.abs,
        provider: parsed.provider,
        model: parsed.model,
        kind: 'video',
        note: parsed.note,
      });
    }
    res.status(500).json({ error: out.slice(0, 300) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 3. Workspaces
app.get('/api/workspaces', (req, res) => {
  const current = toolRegistry.workspaceRoot;
  const history = configManager.getSettings().workspaceHistory || [current];
  res.json({ current, history });
});

app.post('/api/workspaces', (req, res) => {
  const { path: newPath } = req.body;
  if (!newPath || !fs.existsSync(newPath)) {
    return res.status(400).json({ error: 'Folder does not exist' });
  }
  const resolved = path.resolve(newPath);
  toolRegistry.setWorkspace(resolved);
  terminalSession.resizeCwd(resolved);
  browserController.setWorkspace(resolved);

  const history = Array.from(new Set([resolved, ...(configManager.getSettings().workspaceHistory || [])]));
  configManager.saveSettings({ currentWorkspace: resolved, workspaceHistory: history.slice(0, 10) });

  res.json({ success: true, current: resolved, history });
});

app.post('/api/workspaces/create', (req, res) => {
  const { path: newPath, template } = req.body;
  if (!newPath) return res.status(400).json({ error: 'Folder path is required' });
  const resolved = path.resolve(newPath);
  try {
    if (!fs.existsSync(resolved)) {
      fs.mkdirSync(resolved, { recursive: true });
    }

    const projectName = path.basename(resolved);

    // Optional Starter Template Seeding
    if (template === 'html5' && !fs.existsSync(path.join(resolved, 'index.html'))) {
      fs.writeFileSync(
        path.join(resolved, 'index.html'),
        `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8">\n  <title>${projectName}</title>\n  <link rel="stylesheet" href="style.css">\n</head>\n<body>\n  <div id="app">\n    <h1>Hello from ${projectName}</h1>\n    <p>Built with Windows Harness AI Agent.</p>\n  </div>\n  <script src="app.js"></script>\n</body>\n</html>\n`,
      );
      fs.writeFileSync(
        path.join(resolved, 'style.css'),
        `body {\n  font-family: system-ui, sans-serif;\n  background: #0f172a;\n  color: #f8fafc;\n  display: flex;\n  justify-content: center;\n  align-items: center;\n  height: 100vh;\n  margin: 0;\n}\n`,
      );
      fs.writeFileSync(path.join(resolved, 'app.js'), `console.log('${projectName} loaded successfully!');\n`);
      fs.writeFileSync(path.join(resolved, 'README.md'), `# ${projectName}\n\nCreated with Windows Harness.\n`);
    } else if (template === 'nodejs' && !fs.existsSync(path.join(resolved, 'package.json'))) {
      fs.writeFileSync(
        path.join(resolved, 'package.json'),
        JSON.stringify(
          {
            name: projectName.toLowerCase().replace(/[^a-z0-9_-]/g, '-'),
            version: '1.0.0',
            main: 'index.js',
            scripts: { start: 'node index.js' },
          },
          null,
          2,
        ),
      );
      fs.writeFileSync(path.join(resolved, 'index.js'), `console.log('Starting ${projectName}...');\n`);
      fs.writeFileSync(
        path.join(resolved, 'README.md'),
        `# ${projectName}\n\nNode.js application created with Windows Harness.\n`,
      );
    } else if (template === 'python' && !fs.existsSync(path.join(resolved, 'main.py'))) {
      fs.writeFileSync(
        path.join(resolved, 'main.py'),
        `def main():\n    print("Hello from ${projectName}!")\n\nif __name__ == "__main__":\n    main()\n`,
      );
      fs.writeFileSync(
        path.join(resolved, 'README.md'),
        `# ${projectName}\n\nPython project created with Windows Harness.\n`,
      );
    } else if (!fs.existsSync(path.join(resolved, 'README.md'))) {
      fs.writeFileSync(
        path.join(resolved, 'README.md'),
        `# ${projectName}\n\nWorkspace created with Windows Harness.\n`,
      );
    }

    toolRegistry.setWorkspace(resolved);
    terminalSession.resizeCwd(resolved);
    browserController.setWorkspace(resolved);

    const history = Array.from(new Set([resolved, ...(configManager.getSettings().workspaceHistory || [])]));
    configManager.saveSettings({ currentWorkspace: resolved, workspaceHistory: history.slice(0, 10) });

    res.json({ success: true, current: resolved, history, message: `Created project at ${resolved}` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Helper to query Windows logical drives
async function getWindowsDrives() {
  try {
    const { stdout } = await execPromise(
      'powershell -NoProfile -Command "Get-CimInstance Win32_LogicalDisk | Select-Object -Property DeviceID, VolumeName | ConvertTo-Json"',
    );
    const parsed = JSON.parse(stdout);
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    return arr.map(d => ({
      path: d.DeviceID + '\\',
      label: `${d.VolumeName || 'Local Disk'} (${d.DeviceID})`,
    }));
  } catch {
    return ['C:', 'D:', 'E:', 'F:']
      .filter(letter => fs.existsSync(letter + '\\'))
      .map(letter => ({ path: letter + '\\', label: `Disk (${letter})` }));
  }
}

// 3.1. File System Explorer Endpoints (For visual folder selection)
app.get('/api/fs/drives', async (req, res) => {
  try {
    const drives = await getWindowsDrives();
    res.json(drives);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/fs/dirs', async (req, res) => {
  try {
    let target = req.query.path ? path.resolve(req.query.path) : toolRegistry.workspaceRoot;
    if (!fs.existsSync(target)) {
      target = toolRegistry.workspaceRoot;
    }

    const drives = await getWindowsDrives();
    const parsed = path.parse(target);
    const isDriveRoot =
      target.toLowerCase() === parsed.root.toLowerCase() || target.endsWith(':\\') || target.endsWith(':\\');
    const parent = isDriveRoot ? null : path.dirname(target);

    const entries = fs.readdirSync(target, { withFileTypes: true });
    const dirs = [];
    const skip = new Set([
      '$recycle.bin',
      'system volume information',
      'recovery',
      'perflogs',
      '.git',
      'node_modules',
      '$winreagent',
    ]);

    for (const ent of entries) {
      if (ent.isDirectory() && !skip.has(ent.name.toLowerCase()) && !ent.name.startsWith('$')) {
        try {
          const fullPath = path.join(target, ent.name);
          dirs.push({
            name: ent.name,
            fullPath,
          });
        } catch {}
      }
    }

    dirs.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

    res.json({
      current: target,
      parent,
      isDriveRoot,
      drives,
      dirs,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/fs/mkdir', (req, res) => {
  const { parentPath, folderName } = req.body;
  if (!parentPath || !folderName) {
    return res.status(400).json({ error: 'parentPath and folderName are required' });
  }
  const cleanName = folderName.replace(/[<>:"/\\|?*]/g, '').trim();
  if (!cleanName) return res.status(400).json({ error: 'Invalid folder name' });
  const fullPath = path.join(path.resolve(parentPath), cleanName);
  try {
    if (!fs.existsSync(fullPath)) {
      fs.mkdirSync(fullPath, { recursive: true });
    }
    res.json({ success: true, path: fullPath });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/fs/pick-folder', async (req, res) => {
  try {
    const psScript = `
      Add-Type -AssemblyName System.Windows.Forms
      $f = New-Object System.Windows.Forms.FolderBrowserDialog
      $f.Description = 'Select Project Folder for Windows Harness'
      $f.ShowNewFolderButton = $true
      if ($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
        Write-Output $f.SelectedPath
      }
    `;
    const { stdout } = await execPromise(
      `powershell.exe -STA -NoProfile -Command "${psScript.replace(/\n\s*/g, ' ')}"`,
      { timeout: 60000 },
    );
    const selected = stdout.trim();
    if (selected && fs.existsSync(selected)) {
      res.json({ success: true, path: selected });
    } else {
      res.json({ success: false, cancelled: true });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 3.2. GitHub Repository Integration Endpoints
app.post('/api/git/clone', async (req, res) => {
  const { url, destPath } = req.body;
  if (!url) return res.status(400).json({ error: 'GitHub repository URL is required' });

  const cleanUrl = url.trim();
  const repoName =
    cleanUrl
      .split('/')
      .pop()
      .replace(/\.git$/i, '') || 'github-project';
  let targetDir = destPath ? path.resolve(destPath) : path.join(path.dirname(toolRegistry.workspaceRoot), repoName);

  if (fs.existsSync(targetDir) && fs.readdirSync(targetDir).length > 0) {
    if (!destPath) {
      targetDir = `${targetDir}-${Date.now()}`;
    } else {
      return res.status(400).json({ error: `Destination directory is not empty: ${targetDir}` });
    }
  }

  try {
    const { stdout, stderr } = await execPromise(`git clone "${cleanUrl}" "${targetDir}"`, {
      timeout: 180000,
      maxBuffer: 20 * 1024 * 1024,
    });

    toolRegistry.setWorkspace(targetDir);
    terminalSession.resizeCwd(targetDir);

    const history = Array.from(new Set([targetDir, ...(configManager.getSettings().workspaceHistory || [])]));
    configManager.saveSettings({ currentWorkspace: targetDir, workspaceHistory: history.slice(0, 10) });

    res.json({
      success: true,
      current: targetDir,
      history,
      message: `Cloned ${cleanUrl} into ${targetDir}`,
      output: (stdout + '\n' + stderr).trim(),
    });
  } catch (err) {
    res.status(500).json({ error: `Git clone failed: ${err.message}` });
  }
});

app.get('/api/git/info', async (req, res) => {
  try {
    const isGit = fs.existsSync(path.join(toolRegistry.workspaceRoot, '.git'));
    if (!isGit) {
      return res.json({ isGit: false });
    }

    let branch = 'unknown';
    let remoteUrl = '';
    let status = '';

    try {
      const b = await execPromise('git rev-parse --abbrev-ref HEAD', { cwd: toolRegistry.workspaceRoot });
      branch = b.stdout.trim();
    } catch {}

    try {
      const r = await execPromise('git remote get-url origin', { cwd: toolRegistry.workspaceRoot });
      remoteUrl = r.stdout.trim();
    } catch {}

    try {
      const s = await execPromise('git status --short', { cwd: toolRegistry.workspaceRoot });
      status = s.stdout.trim();
    } catch {}

    res.json({
      isGit: true,
      branch,
      remoteUrl,
      status: status || 'Clean',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/git/pull', async (req, res) => {
  try {
    const { stdout, stderr } = await execPromise('git pull', {
      cwd: toolRegistry.workspaceRoot,
      timeout: 60000,
    });
    res.json({ success: true, output: (stdout + '\n' + stderr).trim() });
  } catch (err) {
    res.status(500).json({ error: `Git pull failed: ${err.message}` });
  }
});

app.post('/api/git/push', async (req, res) => {
  try {
    const { stdout, stderr } = await execPromise('git push', {
      cwd: toolRegistry.workspaceRoot,
      timeout: 60000,
    });
    res.json({ success: true, output: (stdout + '\n' + stderr).trim() });
  } catch (err) {
    res.status(500).json({ error: `Git push failed: ${err.message}` });
  }
});

// 4. File Explorer & Editor
app.get('/api/files', (req, res) => {
  try {
    const result = toolRegistry.executeTool('list_dir', {
      path: req.query.path || '.',
      recursive: req.query.recursive === 'true',
      maxDepth: 3,
    });
    result.then(data => res.json(data)).catch(e => res.status(500).json({ error: e.message }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Media Library — list all generated media on disk (images/videos/audio)
app.get('/api/media/library', (req, res) => {
  const MEDIA_EXT = {
    image: ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg'],
    video: ['.mp4', '.webm', '.mov', '.mkv'],
    audio: ['.mp3', '.wav', '.ogg', '.m4a', '.aac'],
  };
  const classifyProvider = (name) => {
    const n = String(name).toLowerCase();
    if (n.includes('mai') || n.includes('microsoft')) return 'MAI';
    if (n.includes('flux')) return 'FLUX';
    if (n.includes('dall') || n.includes('openai')) return 'OpenAI';
    if (n.includes('agnes')) return 'Agnes';
    if (n.includes('imagen') || n.includes('gemini')) return 'Gemini';
    if (n.includes('sdxl')) return 'SDXL';
    if (n.includes('veo')) return 'Veo';
    if (n.includes('fal') || n.includes('ltx')) return 'fal.ai';
    return 'Other';
  };
  const root = path.join(toolRegistry.workspaceRoot, 'generated-images');
  const items = [];
  const walk = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { walk(full); continue; }
      const ext = path.extname(e.name).toLowerCase();
      let type = null;
      for (const [t, exts] of Object.entries(MEDIA_EXT)) {
        if (exts.includes(ext)) { type = t; break; }
      }
      if (!type) continue;
      let st;
      try { st = fs.statSync(full); } catch { continue; }
      const rel = path.relative(root, full).replace(/\\/g, '/');
      items.push({
        name: e.name,
        path: rel,
        url: '/generated-images/' + encodeURIComponent(rel),
        type,
        ext,
        size: st.size,
        mtime: st.mtimeMs,
        provider: classifyProvider(e.name),
      });
    }
  };
  walk(root);
  items.sort((a, b) => b.mtime - a.mtime);
  res.json({ ok: true, root, count: items.length, items });
});

app.get('/api/file', async (req, res) => {
  const filePath = req.query.path;
  if (!filePath) return res.status(400).json({ error: 'Path is required' });
  try {
    const full = toolRegistry.resolvePath(filePath);
    if (!fs.existsSync(full)) return res.status(404).json({ error: 'File not found' });
    const content = fs.readFileSync(full, 'utf-8');
    res.json({ path: filePath, content });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Binary file streaming for chat images, media, and artifacts
app.get('/api/file/raw', async (req, res) => {
  let filePath = req.query.path;
  if (!filePath) return res.status(400).json({ error: 'Path is required' });
  try {
    // Strip file:// scheme if present
    filePath = filePath.replace(/^file:\/\/\/?/i, '');
    if (/^\/([a-zA-Z]:[\\\/])/.test(filePath)) {
      filePath = filePath.substring(1);
    }
    try {
      filePath = decodeURIComponent(filePath);
    } catch {}

    const full = toolRegistry.resolvePath(filePath);
    if (!fs.existsSync(full)) return res.status(404).json({ error: 'File not found' });
    const stat = fs.statSync(full);
    if (stat.isDirectory()) return res.status(400).json({ error: 'Path is a directory' });

    res.sendFile(path.resolve(full));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/file', async (req, res) => {
  const { path: filePath, content } = req.body;
  if (!filePath || content === undefined) {
    return res.status(400).json({ error: 'Path and content are required' });
  }
  try {
    const result = await toolRegistry.executeTool('write_file', { path: filePath, content });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 5. Git Diff
app.get('/api/diff', async (req, res) => {
  try {
    const result = await toolRegistry.executeTool('git_diff', {});
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 6. Upstream GitHub Repository Sync & Auto-Update
app.get('/api/upstream/status', async (req, res) => {
  try {
    const status = await repoUpdater.checkUpdates();
    res.json(status);
  } catch (err) {
    res.json({
      repoUrl: 'https://github.com/Sanuu7/AndroidHarness',
      hasUpdate: false,
      error: err.message,
      offline: true,
      lastChecked: new Date().toISOString(),
    });
  }
});

app.post('/api/upstream/preview', async (req, res) => {
  try {
    const result = await repoUpdater.previewSync();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/upstream/sync', async (req, res) => {
  try {
    const result = await repoUpdater.syncUpstream({
      dryRun: !!req.body?.dryRun,
      force: !!req.body?.force,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/upstream/diff', async (req, res) => {
  try {
    const diff = await repoUpdater.getDiff();
    res.json({ diff });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 7. Doctor Self-Test
app.get('/api/doctor', async (req, res) => {
  try {
    const result = await toolRegistry.executeTool('doctor', {});
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 7b. Capability / self-assessment overview (used by the UI and CLI report)
app.get('/api/diagnostics/overview', async (req, res) => {
  const safe = async (fn) => {
    try {
      return { ok: true, value: await fn() };
    } catch (e) {
      return { ok: false, value: null, error: e.message };
    }
  };

  const [systemInfo, git, cost, activity] = await Promise.all([
    safe(() => toolRegistry.executeTool('system_info', {})),
    safe(() => toolRegistry.executeTool('git_status', {})),
    safe(() => costLedger.status()),
    safe(() => activityTracker.getStats()),
  ]);

  let skills = { ok: false, count: 0, names: [] };
  try {
    const list = skillsManager.listSkills ? skillsManager.listSkills() : [];
    const arr = Array.isArray(list) ? list : Object.values(list || {});
    skills = {
      ok: true,
      count: arr.length,
      names: arr.map(s => (typeof s === 'string' ? s : s?.id || s?.name || '')).slice(0, 40),
    };
  } catch (e) {
    skills.error = e.message;
  }

  let gitInfo = git.ok ? git.value : { error: git.error };
  let gitBranch = '';
  let gitClean = null;
  try {
    const b = await execPromise('git branch --show-current', {
      cwd: toolRegistry.workspaceRoot,
      timeout: 5000,
    });
    gitBranch = (b.stdout || '').trim();
  } catch {}
  try {
    const s = await execPromise('git status --porcelain', {
      cwd: toolRegistry.workspaceRoot,
      timeout: 5000,
    });
    gitClean = (s.stdout || '').trim().length === 0;
  } catch {}
  if (gitInfo && typeof gitInfo === 'object') {
    gitInfo.branch = gitBranch;
    gitInfo.clean = gitClean;
  }

  const tools = toolRegistry
    .getToolSchemas()
    .map(t => ({ name: t.name, readOnly: !!t.readOnly }))
    .sort((a, b) => a.name.localeCompare(b.name));

  res.json({
    generatedAt: new Date().toISOString(),
    workspace: toolRegistry.workspaceRoot,
    nodeVersion: process.version,
    systemInfo: systemInfo.ok ? systemInfo.value : { error: systemInfo.error },
    git: gitInfo,
    tools: { count: tools.length, list: tools },
    skills,
    cost: cost.ok ? cost.value : { error: cost.error },
    activity,
    sessionsCount: (() => {
      try {
        return req.scope?.dataDir ? loadAllSessions(req.scope.dataDir).length : 0;
      } catch {
        return 0;
      }
    })(),
  });
});

app.get('/api/diagnostics/activity', (req, res) => {
  const limit = parseInt(req.query.limit, 10) || 50;
  res.json({ events: activityTracker.getActivity(limit), stats: activityTracker.getStats() });
});

// Automation scheduling (Manus "Automations" mirror)
app.get('/api/automations', (req, res) => {
  res.json(automationsScheduler.list());
});

app.post('/api/automations', (req, res) => {
  try {
    const item = automationsScheduler.add(req.body || {});
    res.status(201).json(item);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/automations/:id', (req, res) => {
  res.json({ deleted: automationsScheduler.remove(req.params.id) });
});

// 7c. File History (upstream file_history / file_restore parity)
app.get('/api/file-history', async (req, res) => {
  try {
    const rel = req.query.path;
    if (!rel) return res.status(400).json({ error: 'path query param is required' });
    const abs = path.resolve(toolRegistry.workspaceRoot, rel);
    const list = await fileHistory.list(abs);
    res.json({ path: rel, snapshots: list });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/file-history/restore', async (req, res) => {
  try {
    const { path: rel, sha, ts } = req.body || {};
    if (!rel) return res.status(400).json({ error: 'path is required' });
    const abs = path.resolve(toolRegistry.workspaceRoot, rel);
    const result = await fileHistory.restore(abs, { sha, ts });
    if (!result.success) return res.status(409).json(result);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 7d. Backup / Restore (upstream chat + encrypted-settings backup parity)
app.get('/api/backup/chat', (req, res) => {
  try {
    const payload = exportChats(req.scope.dataDir);
    res.json(payload);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/backup/chat', (req, res) => {
  try {
    const result = importChats(req.scope.dataDir, req.body, { mode: req.body?.mode === 'merge' ? 'merge' : 'replace' });
    if (!result.ok) return res.status(400).json(result);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/backup/settings', async (req, res) => {
  try {
    const full = configManager.getSettings();
    const result = await exportSettingsEncrypted(full);
    if (!result.ok) return res.status(503).json(result);
    res.json({ ok: true, payload: result.payload, version: result.version, schema: result.schema, kind: result.kind });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/backup/settings', async (req, res) => {
  try {
    const { payload } = req.body || {};
    if (typeof payload !== 'string' || !payload) {
      return res.status(400).json({ ok: false, error: 'payload (base64 DPAPI blob) is required' });
    }
    const result = await importSettingsEncrypted(payload);
    if (!result.ok) return res.status(400).json(result);
    configManager.saveSettings(result.settings);
    res.json({ ok: true, restored: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 8. Sessions & Chat History
const sessionsFile = (dataDir) => path.join(dataDir, 'sessions.json');
const historyFile = (dataDir) => path.join(dataDir, 'chat-history.json');

function loadAllSessions(dataDir) {
  try {
    const f = sessionsFile(dataDir);
    if (fs.existsSync(f)) {
      const list = JSON.parse(fs.readFileSync(f, 'utf-8'));
      if (Array.isArray(list)) {
        // Sort by updatedAt descending
        return list.sort(
          (a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0),
        );
      }
    }
  } catch {}
  return [];
}

function saveAllSessions(dataDir, sessions) {
  try {
    fs.writeFileSync(sessionsFile(dataDir), JSON.stringify(sessions, null, 2), 'utf-8');
  } catch {}
}

app.get('/api/sessions', (req, res) => {
  let sessions = loadAllSessions(req.scope.dataDir);
  const q = req.query.q || '';
  if (q) sessions = filterSessions(sessions, q);
  const limitRaw = parseInt(req.query.limit, 10);
  if (Number.isInteger(limitRaw) && limitRaw >= 0) {
    return res.json(paginateSessions(sessions, req.query.offset, limitRaw));
  }
  res.json(sessions);
});

app.get('/api/sessions/:id', (req, res) => {
  const sessions = loadAllSessions(req.scope.dataDir);
  const session = sessions.find(s => s.id === req.params.id);
  if (session) {
    res.json(session);
  } else {
    res.status(404).json({ error: 'Session not found' });
  }
});

app.post('/api/sessions', (req, res) => {
  const { id, title, workspace, messages } = req.body;
  let sessions = loadAllSessions(req.scope.dataDir);
  const existingIdx = id ? sessions.findIndex(s => s.id === id) : -1;
  const now = new Date().toISOString();
  const targetId = id || `session_${Date.now()}`;

  if (existingIdx >= 0) {
    sessions[existingIdx] = {
      ...sessions[existingIdx],
      id: targetId,
      title: title || sessions[existingIdx].title,
      workspace: workspace || sessions[existingIdx].workspace,
      messages: messages !== undefined ? messages : sessions[existingIdx].messages,
      updatedAt: now,
    };
  } else {
    sessions.unshift({
      id: targetId,
      title: title || 'New Conversation',
      workspace: workspace || toolRegistry.workspaceRoot,
      messages: messages || [],
      createdAt: now,
      updatedAt: now,
    });
  }

  saveAllSessions(req.scope.dataDir, sessions);
  res.json({ success: true, sessionId: targetId, sessions });
});

// Quick side question (/btw) — a one-shot LLM call that does not touch the
// active conversation, its history, or any running agent. Returns the plain
// text answer from the resilient fallback provider chain.
app.post('/api/chat/quick', async (req, res) => {
  try {
    const prompt = String(req.body?.prompt || '').trim();
    if (!prompt) return res.status(400).json({ ok: false, error: 'prompt is required' });
    const { callResilient } = await import('./lib/llm-call.js');
    const result = await callResilient(`You are a quick side assistant inside Windows Harness. Answer the user's brief question concisely (2-6 sentences), no preamble, no markdown headers. Question: ${prompt}`, {
      maxTokens: req.body?.maxTokens || 800,
    });
    if (result.ok) return res.json({ ok: true, provider: result.provider, text: result.text });
    return res.status(502).json({ ok: false, error: result.errors.join(' | ') });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/sessions/bulk-delete', (req, res) => {
  try {
    const result = bulkDeleteSessions(loadAllSessions(req.scope.dataDir), req.body?.ids);
    saveAllSessions(req.scope.dataDir, result.sessions);
    res.json({ success: true, deleted: result.deleted, remaining: result.remaining });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/sessions/:id', (req, res) => {
  let sessions = loadAllSessions(req.scope.dataDir);
  sessions = sessions.filter(s => s.id !== req.params.id);
  saveAllSessions(req.scope.dataDir, sessions);
  res.json({ success: true, sessions });
});

app.delete('/api/sessions', (req, res) => {
  saveAllSessions(req.scope.dataDir, []);
  res.json({ success: true, sessions: [] });
});

app.get('/api/history', (req, res) => {
  try {
    const f = historyFile(req.scope.dataDir);
    if (fs.existsSync(f)) {
      const data = JSON.parse(fs.readFileSync(f, 'utf-8'));
      return res.json(data);
    }
  } catch {}
  res.json({ messages: [] });
});

app.post('/api/history', (req, res) => {
  try {
    fs.writeFileSync(historyFile(req.scope.dataDir), JSON.stringify(req.body, null, 2), 'utf-8');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/history', (req, res) => {
  try {
    const f = historyFile(req.scope.dataDir);
    if (fs.existsSync(f)) fs.unlinkSync(f);
    if (agentEngine && agentEngine.activeRun) {
      agentEngine.cancel();
    }
    res.json({ success: true, message: 'History cleared' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 8.1. Checkpoint Undo
app.post('/api/history/undo', (req, res) => {
  try {
    const result = checkpointManager.rollbackLastTurn();
    if (!result.success) {
      return res.json({ success: false, message: result.message || 'No modifications to undo' });
    }

    // Also pop the last agent turn from chat-history.json if present
    let history = [];
    const f = historyFile(req.scope.dataDir);
    if (fs.existsSync(f)) {
      try {
        const data = JSON.parse(fs.readFileSync(f, 'utf-8'));
        history = data.messages || [];
        // Pop back to the last user message or remove the last assistant message
        while (history.length > 0 && history[history.length - 1].role !== 'user') {
          history.pop();
        }
        if (history.length > 0) {
          history.pop(); // remove user message too so turn is fully rolled back
        }
        fs.writeFileSync(f, JSON.stringify({ messages: history }, null, 2), 'utf-8');
      } catch {}
    }

    res.json({
      success: true,
      turnId: result.turnId,
      timestamp: result.timestamp,
      reverted: result.reverted,
      remainingMessages: history.length,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 8.2. History Micro-Compaction
app.post('/api/history/compact', (req, res) => {
  try {
    const f = historyFile(req.scope.dataDir);
    if (!fs.existsSync(f)) {
      return res.json({ success: true, message: 'History is empty', compacted: 0 });
    }

    const data = JSON.parse(fs.readFileSync(f, 'utf-8'));
    const messages = data.messages || [];
    if (messages.length <= 4) {
      return res.json({ success: true, message: 'History is already compact', compacted: 0, messages });
    }

    let tokensSavedEst = 0;
    // Keep the last 4 messages intact, compact older tool responses
    const cutoff = messages.length - 4;
    for (let i = 0; i < cutoff; i++) {
      const msg = messages[i];
      if (msg.role === 'tool' && typeof msg.content === 'string' && msg.content.length > 300) {
        const origLen = msg.content.length;
        const preview = msg.content.slice(0, 160).replace(/\n/g, ' ');
        msg.content = `[Output compacted to save context: ${preview}... (${origLen} chars total)]`;
        tokensSavedEst += Math.round((origLen - msg.content.length) / 4);
      } else if (msg.role === 'assistant' && msg.thinking && msg.thinking.length > 200) {
        const origLen = msg.thinking.length;
        msg.thinking = msg.thinking.slice(0, 150) + '... [older reasoning compacted]';
        tokensSavedEst += Math.round((origLen - msg.thinking.length) / 4);
      }
    }

    fs.writeFileSync(f, JSON.stringify({ messages }, null, 2), 'utf-8');
    res.json({
      success: true,
      compactedCount: cutoff,
      tokensSavedEst,
      messages,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 8.3. Tiered Sieve Memory (lossless long-context continuation)
app.get('/api/history/tiered/stats', async (req, res) => {
  try {
    const { getTieredMemory } = await import('./lib/tieredMemory.js');
    const sessionId = req.query.sessionId || 'default';
    const mem = getTieredMemory({ sessionId, dataDir: path.join(req.scope.dataDir, 'tiered') });
    res.json({ success: true, memory: mem.stats() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/history/tiered/compact', async (req, res) => {
  try {
    const { getTieredMemory } = await import('./lib/tieredMemory.js');
    const sessionId = req.body?.sessionId || 'default';
    let messages = req.body?.messages || [];
    const f = historyFile(req.scope.dataDir);
    if (!messages.length && fs.existsSync(f)) {
      try {
        const data = JSON.parse(fs.readFileSync(f, 'utf-8'));
        messages = data.messages || [];
      } catch {
        /* ignore */
      }
    }
    const mem = getTieredMemory({ sessionId, dataDir: path.join(req.scope.dataDir, 'tiered') });
    mem.ingest(messages);
    const result = await mem.buildResident(messages, { skipCompaction: false });
    res.json({
      success: true,
      compacted: result.compacted,
      messageCount: result.messages.length,
      originalCount: messages.length,
      compaction: result.compaction || null,
      utilization: mem.utilization(result.messages),
      stats: mem.stats(),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 8.4. Token & Cost Stats
app.get('/api/history/stats', (req, res) => {
  try {
    let messages = [];
    const f = historyFile(req.scope.dataDir);
    if (fs.existsSync(f)) {
      const data = JSON.parse(fs.readFileSync(f, 'utf-8'));
      messages = data.messages || [];
    }

    let charCount = 0;
    for (const msg of messages) {
      if (msg.content)
        charCount += typeof msg.content === 'string' ? msg.content.length : JSON.stringify(msg.content).length;
      if (msg.thinking) charCount += msg.thinking.length;
      if (msg.toolCalls) charCount += JSON.stringify(msg.toolCalls).length;
    }

    const estimatedTokens = Math.round(charCount / 4);
    const maxTokens = 128000;
    const percentUsed = Math.min(100, Math.round((estimatedTokens / maxTokens) * 100));

    res.json({
      messageCount: messages.length,
      estimatedTokens,
      maxTokens,
      percentUsed,
      canUndo: checkpointManager.canUndo(),
      lastModifiedFiles: checkpointManager.getLastCheckpointFiles(),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 8.4. AGENTS.md Init & Stack Scanner
app.post('/api/agents/init', async (req, res) => {
  const wsRoot = toolRegistry.workspaceRoot;
  const agentsMdPath = path.join(wsRoot, 'AGENTS.md');

  try {
    const projectName = path.basename(wsRoot);
    let files = [];
    try {
      files = fs.readdirSync(wsRoot);
    } catch {}

    let techStack = [];
    let runCommands = [];
    let testCommands = [];

    const hasPkg = fs.existsSync(path.join(wsRoot, 'package.json'));
    const hasPy =
      fs.existsSync(path.join(wsRoot, 'requirements.txt')) || fs.existsSync(path.join(wsRoot, 'pyproject.toml'));
    const hasCargo = fs.existsSync(path.join(wsRoot, 'Cargo.toml'));
    const hasGo = fs.existsSync(path.join(wsRoot, 'go.mod'));
    const hasCsProj = files.some(f => f.endsWith('.csproj') || f.endsWith('.sln'));

    if (hasPkg) {
      techStack.push('Node.js / JavaScript / TypeScript');
      try {
        const pkg = JSON.parse(fs.readFileSync(path.join(wsRoot, 'package.json'), 'utf-8'));
        if (pkg.scripts) {
          if (pkg.scripts.start) runCommands.push(`- Start: \`npm start\` or \`npm run start\``);
          if (pkg.scripts.dev) runCommands.push(`- Dev: \`npm run dev\``);
          if (pkg.scripts.build) runCommands.push(`- Build: \`npm run build\``);
          if (pkg.scripts.test) testCommands.push(`- Test: \`npm test\``);
          if (pkg.scripts.lint) testCommands.push(`- Lint: \`npm run lint\``);
        }
      } catch {}
    }
    if (hasPy) {
      techStack.push('Python');
      runCommands.push('- Run: `python main.py`');
      testCommands.push('- Test: `pytest`');
    }
    if (hasCargo) {
      techStack.push('Rust');
      runCommands.push('- Build: `cargo build`');
      testCommands.push('- Test: `cargo test`');
    }
    if (hasGo) {
      techStack.push('Go');
      runCommands.push('- Run: `go run .`');
      testCommands.push('- Test: `go test ./...`');
    }
    if (hasCsProj) {
      techStack.push('C# / .NET');
      runCommands.push('- Build: `dotnet build`');
      testCommands.push('- Test: `dotnet test`');
    }
    if (techStack.length === 0) {
      techStack.push('General / Multi-language');
    }

    const content = `# AGENTS.md — Development Rules for ${projectName}

> This file provides project context, build commands, and architectural rules for Windows Harness AI Agent.

## 1. Project Overview
- **Project Name:** ${projectName}
- **Primary Environment:** Microsoft Windows (PowerShell)
- **Tech Stack:** ${techStack.join(', ')}

## 2. Common Commands
${runCommands.length > 0 ? runCommands.join('\n') : '- Build/Run: Check project documentation'}
${testCommands.length > 0 ? testCommands.join('\n') : '- Test: Add project tests'}

## 3. Code & Architecture Guidelines
- Always explore files using \`search_files\` or \`grep\` before making changes.
- Prefer \`edit_file\` for targeted updates; use \`write_file\` when creating new components.
- Run tests or builds via \`shell\` to verify changes before completing tasks.
- Keep components modular and maintainable.
- Respect existing code formatting and styling conventions.

## 4. Windows Development Specifics
- Shell commands run in \`powershell.exe\`. Use valid PowerShell syntax.
- Paths should use forward slashes or standard Windows relative paths.
`;

    checkpointManager.recordBeforeEdit(agentsMdPath);
    fs.writeFileSync(agentsMdPath, content, 'utf-8');
    checkpointManager.commitTurn();

    res.json({
      success: true,
      path: 'AGENTS.md',
      content,
      message: `Generated AGENTS.md for ${projectName}`,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 8.5. Aider-Inspired AST & Symbol-Level Repo Map Generator
app.get('/api/agents/repomap', (req, res) => {
  try {
    const wsRoot = toolRegistry.workspaceRoot;
    const depth = parseInt(req.query.depth) || 3;
    const targetSubpath = req.query.path || '.';
    const mapResult = generateRepoMap(wsRoot, { path: targetSubpath, maxDepth: depth });
    res.json(mapResult);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 8.6. Git Endpoints (Aider-Inspired Auto-Commit & Workspace Diffing)
app.get('/api/git/status', async (req, res) => {
  try {
    const wsRoot = toolRegistry.workspaceRoot;
    const { stdout } = await execPromise('git status --short --branch', { cwd: wsRoot });
    res.json({ status: stdout.trim() || '## clean' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/git/diff', async (req, res) => {
  try {
    const wsRoot = toolRegistry.workspaceRoot;
    const unstaged = await execPromise('git diff', { cwd: wsRoot }).catch(() => ({ stdout: '' }));
    const staged = await execPromise('git diff --cached', { cwd: wsRoot }).catch(() => ({ stdout: '' }));
    const combined = [
      staged.stdout ? `=== STAGED CHANGES ===\n${staged.stdout}` : '',
      unstaged.stdout ? `=== UNSTAGED CHANGES ===\n${unstaged.stdout}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    res.json({ diff: combined.trim() || 'No changes detected in workspace.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/git/commit/auto', async (req, res) => {
  try {
    const wsRoot = toolRegistry.workspaceRoot;
    const statusRes = await execPromise('git status --short', { cwd: wsRoot });
    const statusLines = statusRes.stdout.trim().split('\n').filter(Boolean);

    if (statusLines.length === 0) {
      return res.json({ success: false, message: 'Working tree is clean. Nothing to commit.' });
    }

    // Extract changed file names to synthesize a high-quality conventional commit
    const changedFiles = statusLines.map(l => l.slice(3).trim());
    let scope = 'workspace';
    let type = 'feat';

    if (changedFiles.some(f => f.includes('server/agentEngine') || f.includes('persona') || f.includes('mode'))) {
      scope = 'agent';
      type = 'feat';
    } else if (changedFiles.some(f => f.includes('browser') || f.includes('puppeteer'))) {
      scope = 'browser';
      type = 'feat';
    } else if (changedFiles.some(f => f.includes('tools'))) {
      scope = 'tools';
      type = 'feat';
    } else if (changedFiles.some(f => f.includes('test') || f.includes('spec'))) {
      scope = 'test';
      type = 'test';
    } else if (changedFiles.some(f => f.endsWith('.md'))) {
      scope = 'docs';
      type = 'docs';
    } else if (changedFiles.some(f => f.includes('public/') || f.endsWith('.css') || f.endsWith('.html'))) {
      scope = 'ui';
      type = 'feat';
    }

    // Synthesize concise summary
    let summary = req.body?.message;
    if (!summary) {
      if (changedFiles.length === 1) {
        summary = `update ${path.basename(changedFiles[0])}`;
      } else {
        const primary = path.basename(changedFiles[0]);
        summary = `update ${primary} and ${changedFiles.length - 1} related files`;
      }
    }

    const commitMessage = `${type}(${scope}): ${summary}`;

    // Stage all changes
    await execPromise('git add -A', { cwd: wsRoot });
    const commitRes = await execPromise(`git commit -m "${commitMessage.replace(/"/g, '\\"')}"`, { cwd: wsRoot });

    res.json({
      success: true,
      commitMessage,
      output: commitRes.stdout.trim(),
    });
  } catch (err) {
    res.status(500).json({ error: `Auto-commit failed: ${err.message}` });
  }
});

// 8.7. MCP (Model Context Protocol) Server Hub (Cline & OpenHands Compatible)
app.get('/api/mcp/servers', (req, res) => {
  try {
    const servers = mcpManager.getServers();
    res.json(servers);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Curated MCP server presets (drawn from the OpenManus / Browser Use ecosystems).
// Users can POST one of these to /api/mcp/servers to register it instantly.
app.get('/api/mcp/presets', (req, res) => {
  res.json([
    {
      id: 'browser-use-mcp',
      name: 'Browser Use (MCP)',
      type: 'stdio',
      command: 'uvx',
      args: ['browser-use', '--cli-mcp'],
      env: {},
      enabled: false,
      description:
        'Browser Use CLI 3.0 MCP server (the browser automation layer OpenManus/Manus rely on). Gives canonical browser_exec / browser_screenshot tools and auto-attaches to local Chrome/Chromium. Requires uv (https://astral.sh/uv).',
    },
    {
      id: 'openmanus-mcp',
      name: 'OpenManus (MCP server mode)',
      type: 'stdio',
      command: 'python',
      args: ['run_mcp_server.py'],
      env: {},
      enabled: false,
      description:
        'Expose an OpenManus checkout (github.com/FoundationAgents/OpenManus) as an MCP server. Requires Python 3.12 + uv, a config/config.toml with LLM keys, and running from the repo root.',
    },
  ]);
});

app.post('/api/mcp/servers', (req, res) => {
  try {
    const created = mcpManager.addServer(req.body);
    res.json(created);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/mcp/servers/:id', (req, res) => {
  try {
    const updated = mcpManager.updateServer(req.params.id, req.body);
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/mcp/servers/:id/toggle', (req, res) => {
  try {
    const updated = mcpManager.toggleServer(req.params.id, req.body.enabled);
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/mcp/servers/:id', (req, res) => {
  try {
    const result = mcpManager.deleteServer(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Live MCP connection endpoints
app.post('/api/mcp/connect/:id', async (req, res) => {
  try {
    const result = await mcpManager.connectServer(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/mcp/disconnect/:id', async (req, res) => {
  try {
    const result = await mcpManager.disconnectServer(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/mcp/connect-all', async (req, res) => {
  try {
    const results = await mcpManager.connectEnabled();
    res.json({ results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/mcp/tools', async (req, res) => {
  try {
    const tools = await mcpManager.listAvailableTools();
    res.json({ tools });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/mcp/call', async (req, res) => {
  try {
    const { serverId, tool, args } = req.body || {};
    if (!serverId || !tool) {
      return res.status(400).json({ error: 'serverId and tool are required' });
    }
    const result = await mcpManager.callServerTool(serverId, tool, args || {});
    const content = result && result.content !== undefined ? result.content : result;
    res.json({ success: true, content });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// OAuth for remote MCP servers
app.post('/api/mcp/auth/start', async (req, res) => {
  try {
    const { id } = req.body || {};
    if (!id) return res.status(400).json({ error: 'id is required' });
    const url = await mcpManager.startAuthentication(id);
    res.json({ success: true, url });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/mcp/auth/complete', async (req, res) => {
  try {
    const { state, code } = req.body || {};
    if (!state || !code) return res.status(400).json({ error: 'state and code are required' });
    const serverName = await mcpManager.completeAuthentication(state, code);
    res.json({ success: true, serverName });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Workspace .harness/mcp.json status + approval gate (security-battery D1)
app.get('/api/mcp/workspace', (req, res) => {
  try {
    const workspaceRoot = req.query.path || process.cwd();
    const approved = mcpManager.isWorkspaceApproved(workspaceRoot);
    const workspaceServers = mcpManager.workspaceConfigs(workspaceRoot).map(s => ({
      name: s.name,
      type: s.type,
      url: s.url || '',
      command: s.command || '',
      enabled: s.enabled,
      status: approved ? (s.enabled ? 'idle' : 'disabled') : 'blocked',
    }));
    res.json({
      approved,
      fingerprint: mcpManager.approvalFingerprint(workspaceRoot),
      hasConfig: workspaceServers.length > 0,
      servers: workspaceServers,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/mcp/workspace/approve', (req, res) => {
  try {
    const workspaceRoot = (req.body && req.body.path) || process.cwd();
    mcpManager.approveWorkspace(workspaceRoot);
    res.json({ success: true, approved: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/mcp/workspace/revoke', (req, res) => {
  try {
    const workspaceRoot = (req.body && req.body.path) || process.cwd();
    mcpManager.revokeWorkspaceApproval(workspaceRoot);
    res.json({ success: true, approved: false });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Parse a pasted MCP config (JSON or `claude mcp add …`) into server entries.
app.post('/api/mcp/parse-paste', (req, res) => {
  try {
    const text = (req.body && req.body.paste) || '';
    const servers = parsePaste(text);
    if (!servers.length) {
      return res.status(400).json({ error: 'Nothing parseable found. Paste JSON ({"mcpServers":{…}}) or a `claude mcp add …` command.' });
    }
    res.json({ success: true, servers });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Token usage & cost ledger endpoints
app.get('/api/cost', (req, res) => {
  try {
    res.json(costLedger.status());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/cost/record', (req, res) => {
  try {
    const entry = costLedger.record(req.body || {});
    res.json({ success: true, entry });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/cost', (req, res) => {
  try {
    costLedger.reset();
    res.json({ success: true, message: 'Cost ledger cleared' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 8.8. Skills Library & Custom Skills Manager
app.get('/api/skills', (req, res) => {
  try {
    skillsManager.setWorkspace(toolRegistry.workspaceRoot);
    const skills = skillsManager.getAllSkills();
    res.json({ skills, count: skills.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/skills/:id', (req, res) => {
  try {
    skillsManager.setWorkspace(toolRegistry.workspaceRoot);
    const skill = skillsManager.getSkill(req.params.id);
    if (!skill) return res.status(404).json({ error: 'Skill not found' });
    res.json(skill);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/skills', (req, res) => {
  try {
    const created = skillsManager.createCustomSkill(req.body);
    res.json({ success: true, skill: created });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/skills/import', async (req, res) => {
  try {
    const imported = await skillsManager.importSkill(req.body);
    res.json({ success: true, skill: imported });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/skills/:id', (req, res) => {
  try {
    const result = skillsManager.deleteCustomSkill(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 8.9. Direct Tool Execution (Diagnostic, Testing, Linter & Security triggers)
app.post('/api/tools/execute', async (req, res) => {
  const toolName = req.body.tool || req.body.name;
  const args = req.body.args || {};
  if (!toolName) return res.status(400).json({ error: 'Tool name is required' });
  const started = Date.now();
  try {
    const result = await toolRegistry.executeTool(toolName, args, {
      fullAccess: configManager.getSettings().permissionMode === 'FULL_ACCESS',
    });
    activityTracker.record({
      source: 'api',
      tool: toolName,
      argsSummary: Object.keys(args)
        .slice(0, 5)
        .join(', '),
      durationMs: Date.now() - started,
      ok: true,
    });
    res.json({ success: true, tool: toolName, result });
  } catch (err) {
    activityTracker.record({
      source: 'api',
      tool: toolName,
      durationMs: Date.now() - started,
      ok: false,
      error: err.message,
    });
    res.status(500).json({ error: err.message });
  }
});

// Favicon route
app.get('/favicon.ico', (req, res) => {
  const icoPath = path.join(ROOT_DIR, 'public', 'favicon.ico');
  if (fs.existsSync(icoPath)) {
    res.sendFile(icoPath);
  } else {
    res.status(204).end();
  }
});

// 9. Dedicated Browser Endpoints (Ported from AndroidHarness repowiki/42)
app.get('/api/browser/state', (req, res) => {
  const latestPath = path.join(toolRegistry.workspaceRoot, '.harness', 'screenshots', 'latest.png');
  res.json({
    ...browserController.latestState,
    hasScreenshot: fs.existsSync(latestPath),
  });
});

app.get('/api/browser/preview', (req, res) => {
  if (browserController.lastFrameData) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Content-Type', 'image/jpeg');
    return res.send(Buffer.from(browserController.lastFrameData, 'base64'));
  }
  const latestPath = path.join(toolRegistry.workspaceRoot, '.harness', 'screenshots', 'latest.png');
  if (fs.existsSync(latestPath)) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Content-Type', 'image/png');
    return res.sendFile(latestPath);
  }
  // Return 1x1 transparent png placeholder if no screenshot captured yet
  const blankPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64',
  );
  res.setHeader('Content-Type', 'image/png');
  res.send(blankPng);
});

app.get('/api/browser/logs', (req, res) => {
  res.json({ logs: browserController.consoleLogs });
});

app.post('/api/browser/navigate', async (req, res) => {
  try {
    const result = await browserController.navigate(req.body.url);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/new-tab', async (req, res) => {
  try {
    const result = await browserController.openNewTab(req.body.url);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/browser/tabs', async (req, res) => {
  try {
    res.json(await browserController.listTabs());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/switch-tab', async (req, res) => {
  try {
    res.json(await browserController.switchToTab(req.body.index));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/close-tab', async (req, res) => {
  try {
    res.json(await browserController.closeTab(req.body.index));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/click', async (req, res) => {
  try {
    const result = await browserController.click({ id: req.body.id, selector: req.body.selector });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/back', async (req, res) => {
  try {
    const result = await browserController.back();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/forward', async (req, res) => {
  try {
    const result = await browserController.forward();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/refresh', async (req, res) => {
  try {
    const result = await browserController.refresh();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/screenshot', async (req, res) => {
  try {
    const result = await browserController.screenshot();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/browser/mode', (req, res) => {
  res.json({ headless: browserController.isHeadless });
});

app.post('/api/browser/mode', async (req, res) => {
  try {
    const headless = req.body.headless !== false;
    const result = await browserController.setHeadlessMode(headless);
    configManager.saveSettings({ browserHeadless: headless });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Cookie import from the user's real Edge/Chrome profile. This lets the harness
// carry over real-browser logins (cookies) without re-authenticating.
app.get('/api/browser/cookies/stores', (req, res) => {
  try {
    const stores = cookieImporter.findCookieStores();
    res.json({ stores });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/cookies/import', async (req, res) => {
  try {
    const { domains } = req.body || {};
    await browserController.ensureBrowser();
    const result = await cookieImporter.importCookiesIntoController(browserController, { domains });
    res.json({ success: true, ...result });
  } catch (err) {
    // A locked source browser (the user's Edge/Chrome is open) is a recoverable
    // condition, not a server fault — surface it as a 409 conflict.
    const locked = /locked|running|could not read|close edge/i.test(String(err.message));
    res.status(locked ? 409 : 500).json({ error: err.message });
  }
});

// Interactive Browser Viewport Endpoints
app.post('/api/browser/click-coords', async (req, res) => {
  try {
    const { x, y, button, clickCount } = req.body;
    const result = await browserController.clickCoords({ x, y, button, clickCount });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/mouse', async (req, res) => {
  try {
    const result = await browserController.dispatchMouseEvent(req.body);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/mouse-move', async (req, res) => {
  try {
    const result = await browserController.humanMouseMove(req.body || {});
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/drag', async (req, res) => {
  try {
    const result = await browserController.drag(req.body || {});
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/wait-popup', async (req, res) => {
  try {
    const result = await browserController.waitForNewTab(req.body || {});
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/oauth-approve', async (req, res) => {
  try {
    const result = await browserController.approveOAuth(req.body || {});
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/key-event', async (req, res) => {
  try {
    const result = await browserController.dispatchKeyEvent(req.body);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/paste', async (req, res) => {
  try {
    const result = await browserController.pasteText(req.body);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/browser/selection', async (req, res) => {
  try {
    const result = await browserController.getSelection();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/viewport', async (req, res) => {
  try {
    const { width, height } = req.body;
    const result = await browserController.setViewport({ width, height });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/screencast/start', async (req, res) => {
  try {
    const result = await browserController.startScreencast(req.body);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/screencast/stop', async (req, res) => {
  try {
    const result = await browserController.stopScreencast();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/browser/frame', (req, res) => {
  if (browserController.lastFrameData) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Content-Type', 'image/jpeg');
    return res.send(Buffer.from(browserController.lastFrameData, 'base64'));
  }
  res.redirect('/api/browser/preview');
});

app.post('/api/browser/type', async (req, res) => {
  try {
    const { text, pressEnter } = req.body;
    const result = await browserController.typeText({ text, pressEnter });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/scroll', async (req, res) => {
  try {
    const { direction, amount } = req.body;
    const result = await browserController.scroll({ direction, amount });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/select', async (req, res) => {
  try {
    const { id, selector, value } = req.body;
    const result = await browserController.selectOption({ id, selector, value });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/key', async (req, res) => {
  try {
    const { keys } = req.body;
    const result = await browserController.keyCombination({ keys });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/browser/text', async (req, res) => {
  try {
    const { selector, include_links, max_length } = req.query;
    const result = await browserController.getText({
      selector,
      include_links: include_links !== 'false',
      max_length: max_length ? Number(max_length) : 8000,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/browser/proxy', async (req, res) => {
  const target = req.query.url;
  if (!target || !target.startsWith('http')) return res.status(400).send('Invalid url');
  try {
    const fetchResp = await fetch(target, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
    let html = await fetchResp.text();
    const baseTag = `<base href="${target}">`;
    html = html.replace(/<head>/i, `<head>${baseTag}`);
    // Strip meta CSP tags from the proxied HTML to allow evaluation and rendering
    html = html.replace(/<meta[^>]*http-equiv=["']?Content-Security-Policy["']?[^>]*>/gi, '');
    res.removeHeader('X-Frame-Options');
    res.removeHeader('Content-Security-Policy');
    res.setHeader(
      'Content-Security-Policy',
      "default-src * 'unsafe-inline' 'unsafe-eval' data: blob:; script-src * 'unsafe-inline' 'unsafe-eval' blob:; style-src * 'unsafe-inline';",
    );
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch (e) {
    res.status(500).send(`Proxy error: ${e.message}`);
  }
});

// 10. Live Model Catalog Fetcher (Upstream Port of HarnessProvider.parseKiloCatalog)
app.all('/api/providers/catalog', async (req, res) => {
  const providerId = req.query.provider || req.body?.provider || 'harness';
  const settings = configManager.getSettings();
  const provider = settings.providers[providerId] || settings.providers.harness;

  // Extract any real-time form inputs passed from client
  const inputApiKey = req.body?.apiKey !== undefined ? req.body.apiKey : req.query.apiKey;
  const inputBaseUrl = req.body?.baseUrl !== undefined ? req.body.baseUrl : req.query.baseUrl;
  const inputHeaders = req.body?.customHeaders !== undefined ? req.body.customHeaders : req.query.customHeaders;

  const effectiveApiKey = (inputApiKey !== undefined ? String(inputApiKey) : provider?.apiKey || '').trim();
  let effectiveBaseUrl =
    inputBaseUrl !== undefined && String(inputBaseUrl).trim()
      ? String(inputBaseUrl).trim()
      : (provider?.baseUrl || '').trim();

  try {
    if (providerId === 'kilo' || providerId === 'harness') {
      const resp = await fetch('https://api.kilo.ai/api/gateway/models', {
        headers: {
          'User-Agent': 'WindowsHarness/1.0',
          Authorization: 'Bearer harness-keyless',
        },
      });
      if (resp.ok) {
        const data = await resp.json();
        const rawList = data.data || [];
        // Upstream filter: isFree == true and supported_parameters contains 'tools'
        const freeModels = rawList
          .filter(m => {
            const isFree = m.isFree === true || m.id === 'kilo-auto/free' || (m.pricing && m.pricing.prompt === 0);
            const hasTools = Array.isArray(m.supported_parameters) ? m.supported_parameters.includes('tools') : true;
            return isFree && hasTools;
          })
          .map(m => ({
            id: m.id,
            name: m.name || m.id,
            contextLength: m.context_length || 128000,
            note: 'Kilo · ~200 req/hr per IP (Free Keyless)',
          }));

        const list = [
          { id: 'kilo-auto/free', name: 'Kilo Auto (Free Router)', note: 'Kilo · ~200 req/hr per IP' },
          ...freeModels.filter(m => m.id !== 'kilo-auto/free'),
          { id: 'openai-fast', name: 'Pollinations Fast', note: 'Pollinations · ~4 req/min per IP' },
        ];
        return res.json({ provider: providerId, models: list });
      }
    }

    if (providerId === 'openrouter') {
      const resp = await fetch('https://openrouter.ai/api/v1/models', {
        headers: { 'User-Agent': 'WindowsHarness/1.0' },
      });
      if (resp.ok) {
        const data = await resp.json();
        const rawList = data.data || [];
        // OpenRouter free models that are gated to approved "agentic harnesses"
        // (see https://openrouter.ai/apps) and will 403 from WindowsHarness.
        const GATED_FREE_MODEL_PREFIXES = ['thinkingmachines/inkling'];

        const freeModels = rawList
          .filter(m => m.id.endsWith(':free') || (m.pricing && Number(m.pricing.prompt) === 0))
          .map(m => {
            const isGated = GATED_FREE_MODEL_PREFIXES.some(g => m.id.startsWith(g));
            return {
              id: m.id,
              name: m.name || m.id,
              contextLength: m.context_length,
              gated: isGated || undefined,
              note: isGated
                ? 'OpenRouter Free Model · ⚠️ restricted to approved agentic apps (will 403)'
                : 'OpenRouter Free Model',
            };
          });
        if (freeModels.length > 0) {
          return res.json({ provider: 'openrouter', models: freeModels });
        }
      }
    }

    if (providerId === 'ollama') {
      const resp = await fetch('http://localhost:11434/api/tags').catch(() => null);
      if (resp && resp.ok) {
        const data = await resp.json();
        const models = (data.models || []).map(m => ({
          id: m.name,
          name: m.name,
          note: 'Local Offline',
        }));
        return res.json({ provider: 'ollama', models });
      }
    }

    // Cloudflare Workers AI — OpenAI-compatible, but requires an Account ID + API Token.
    if (providerId === 'cloudflare') {
      const tokenInput = req.body?.apiToken !== undefined ? req.body.apiToken : req.query.apiToken;
      const token = String(tokenInput !== undefined ? tokenInput : provider?.apiToken || provider?.apiKey || '').trim();
      const accountInput = req.body?.accountId !== undefined ? req.body.accountId : req.query.accountId;
      const account = String(
        accountInput !== undefined && String(accountInput).trim() ? accountInput : provider?.accountId || '',
      ).trim();

      if (!account) {
        return res.json({
          provider: providerId,
          models: provider?.models || [],
          error: 'Cloudflare Account ID required (paste it from your Cloudflare dashboard).',
        });
      }

      // Query live Cloudflare models catalog (search endpoint) filtered strictly for Text Generation / Chat
      const searchUrl = `https://api.cloudflare.com/client/v4/accounts/${account}/ai/models/search?per_page=100`;
      try {
        const resp = await fetch(searchUrl, {
          headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'WindowsHarness/1.0' },
          signal: AbortSignal.timeout(10000),
        });
        if (resp.ok) {
          const j = await resp.json();
          const rawList = (j.result && (j.result.models || j.result)) || [];
          const IMG_EXCLUDE_RE = /flux|sdxl|diffusion|dreamshaper|leonardo|kolors|playground|stable|dall|image|whisper|aura|tts|asr|embedding|bge|reranker|smart-turn/i;
          const models = rawList
            .filter(m => {
              const taskName = m.task?.name || m.task_type || '';
              const isTextGen = /Text Generation|Chat|Language/i.test(taskName);
              const isExcluded = /Image|Audio|Speech|Embedding/i.test(taskName) || IMG_EXCLUDE_RE.test(m.name || '');
              return isTextGen && !isExcluded;
            })
            .map(m => {
              const id = m.name || m.id;
              let category = 'General';
              const low = (id + ' ' + (m.description || '')).toLowerCase();
              if (low.includes('deepseek-r1') || low.includes('qwq') || low.includes('reason')) {
                category = 'Reasoning';
              } else if (low.includes('coder') || low.includes('code') || low.includes('glm-5')) {
                category = 'Coding';
              } else if (low.includes('flash') || low.includes('micro') || low.includes('mini') || low.includes('8b') || low.includes('1b') || low.includes('3b')) {
                category = 'Fast';
              }
              const cleanName = m.name ? m.name.replace(/^@cf\/[^/]+\//, '') : id;
              return {
                id,
                name: cleanName,
                category,
                note: `Cloudflare · ${category}`
              };
            });
          if (models.length > 0) {
            return res.json({ provider: providerId, models, count: models.length });
          }
        }
      } catch {
        /* fall through to cached list */
      }
      return res.json({ provider: providerId, models: provider?.models || [] });
    }

    if (providerId === 'pollinations') {
      const list = [
        { id: 'openai-fast', name: 'Pollinations Fast (OpenAI-compatible)', category: 'Fast', note: 'Pollinations · 100% Free & Keyless' },
        { id: 'openai', name: 'OpenAI GPT-4o-Mini (Keyless)', category: 'General', note: 'Pollinations · Free' },
        { id: 'mistral', name: 'Mistral Nemo (Keyless)', category: 'General', note: 'Pollinations · Free' },
        { id: 'deepseek', name: 'DeepSeek V3 (Keyless)', category: 'General', note: 'Pollinations · Free' },
        { id: 'qwen-coder', name: 'Qwen 2.5 Coder 32B (Keyless)', category: 'Coding', note: 'Pollinations · Free' },
      ];
      return res.json({ provider: providerId, models: list });
    }

    if (providerId === 'gemini') {
      const apiKey = effectiveApiKey || process.env.GEMINI_API_KEY || '';
      let discovered = [];
      if (apiKey && apiKey !== REDACTED_SECRET) {
        try {
          const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`, {
            signal: AbortSignal.timeout(8000),
          });
          if (resp.ok) {
            const data = await resp.json();
            discovered = (data.models || [])
              .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
              .map(m => {
                const id = (m.name || '').replace(/^models\//, '');
                let category = 'General';
                if (/flash|lite/i.test(id)) category = 'Fast';
                else if (/pro|ultra/i.test(id)) category = 'Reasoning';
                return {
                  id,
                  name: m.displayName || id,
                  category,
                  note: `Google Gemini · ${category}`,
                };
              });
          }
        } catch {}
      }

      const defaultGemini = [
        { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash', category: 'Fast', note: 'Google · 1M Context (Recommended)' },
        { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', category: 'Reasoning', note: 'Google · Advanced Reasoning' },
        { id: 'gemini-2.0-flash', name: 'Gemini 2.0 Flash', category: 'Fast', note: 'Google · Multimodal Live' },
        { id: 'gemini-2.0-flash-lite', name: 'Gemini 2.0 Flash Lite', category: 'Fast', note: 'Google · Ultra-Lightweight' },
        { id: 'gemini-1.5-pro', name: 'Gemini 1.5 Pro', category: 'General', note: 'Google · 2M Context' },
      ];

      const models = discovered.length > 0 ? discovered : defaultGemini;
      return res.json({ provider: providerId, models, count: models.length });
    }

    if (providerId === 'groq') {
      const apiKey = effectiveApiKey || process.env.GROQ_API_KEY || '';
      let discovered = [];
      if (apiKey && apiKey !== REDACTED_SECRET) {
        try {
          const resp = await fetch('https://api.groq.com/openai/v1/models', {
            headers: { Authorization: `Bearer ${apiKey}`, 'User-Agent': 'WindowsHarness/1.0' },
            signal: AbortSignal.timeout(8000),
          });
          if (resp.ok) {
            const data = await resp.json();
            discovered = (data.data || []).map(m => {
              const id = m.id;
              let category = 'General';
              if (/8b|instant/i.test(id)) category = 'Fast';
              else if (/r1|reason/i.test(id)) category = 'Reasoning';
              else if (/code/i.test(id)) category = 'Coding';
              return { id, name: id, category, note: `Groq · ${category}` };
            });
          }
        } catch {}
      }

      const defaultGroq = [
        { id: 'llama-3.3-70b-versatile', name: 'Llama 3.3 70B Versatile', category: 'General', note: 'Groq · Fast 70B' },
        { id: 'llama-3.1-8b-instant', name: 'Llama 3.1 8B Instant', category: 'Fast', note: 'Groq · Ultra-Fast' },
        { id: 'deepseek-r1-distill-llama-70b', name: 'DeepSeek R1 Distill Llama 70B', category: 'Reasoning', note: 'Groq · Distilled R1' },
        { id: 'mixtral-8x7b-32768', name: 'Mixtral 8x7B 32k', category: 'General', note: 'Groq · High Throughput' },
      ];

      const models = discovered.length > 0 ? discovered : defaultGroq;
      return res.json({ provider: providerId, models, count: models.length });
    }

    if (providerId === 'openai') {
      const apiKey = effectiveApiKey || process.env.OPENAI_API_KEY || '';
      let discovered = [];
      if (apiKey && apiKey !== REDACTED_SECRET) {
        try {
          const resp = await fetch('https://api.openai.com/v1/models', {
            headers: { Authorization: `Bearer ${apiKey}`, 'User-Agent': 'WindowsHarness/1.0' },
            signal: AbortSignal.timeout(8000),
          });
          if (resp.ok) {
            const data = await resp.json();
            discovered = (data.data || [])
              .filter(m => /gpt|o1|o3/i.test(m.id) && !/realtime|audio|embedding|tts|whisper/i.test(m.id))
              .map(m => {
                const id = m.id;
                let category = 'General';
                if (/mini/i.test(id)) category = 'Fast';
                else if (/o1|o3/i.test(id)) category = 'Reasoning';
                return { id, name: id, category, note: `OpenAI · ${category}` };
              });
          }
        } catch {}
      }

      const defaultOpenAI = [
        { id: 'gpt-4o', name: 'GPT-4o (Omni Flagship)', category: 'General', note: 'OpenAI · Flagship' },
        { id: 'gpt-4o-mini', name: 'GPT-4o Mini', category: 'Fast', note: 'OpenAI · Fast & Efficient' },
        { id: 'o3-mini', name: 'o3-mini', category: 'Reasoning', note: 'OpenAI · STEM Reasoning' },
        { id: 'o1', name: 'o1', category: 'Reasoning', note: 'OpenAI · Deep Reasoning' },
        { id: 'gpt-4-turbo', name: 'GPT-4 Turbo', category: 'General', note: 'OpenAI · 128k Context' },
      ];

      const models = discovered.length > 0 ? discovered : defaultOpenAI;
      return res.json({ provider: providerId, models, count: models.length });
    }

    if (providerId === 'deepseek') {
      const apiKey = effectiveApiKey || process.env.DEEPSEEK_API_KEY || '';
      let discovered = [];
      if (apiKey && apiKey !== REDACTED_SECRET) {
        try {
          const resp = await fetch('https://api.deepseek.com/models', {
            headers: { Authorization: `Bearer ${apiKey}`, 'User-Agent': 'WindowsHarness/1.0' },
            signal: AbortSignal.timeout(8000),
          });
          if (resp.ok) {
            const data = await resp.json();
            discovered = (data.data || []).map(m => {
              const id = m.id;
              const isReason = /reason/i.test(id);
              return {
                id,
                name: id,
                category: isReason ? 'Reasoning' : 'General',
                note: `DeepSeek · ${isReason ? 'Chain of Thought' : 'General & Code'}`,
              };
            });
          }
        } catch {}
      }

      const defaultDeepSeek = [
        { id: 'deepseek-chat', name: 'DeepSeek-V3 (Chat)', category: 'General', note: 'DeepSeek · General & Code' },
        { id: 'deepseek-reasoner', name: 'DeepSeek-R1 (Reasoner)', category: 'Reasoning', note: 'DeepSeek · Chain of Thought' },
      ];

      const models = discovered.length > 0 ? discovered : defaultDeepSeek;
      return res.json({ provider: providerId, models, count: models.length });
    }

    if (providerId === 'anthropic') {
      const defaultAnthropic = [
        { id: 'claude-3-7-sonnet-20250219', name: 'Claude 3.7 Sonnet', category: 'Reasoning', note: 'Anthropic · Hybrid Reasoning & Coding' },
        { id: 'claude-3-5-sonnet-20241022', name: 'Claude 3.5 Sonnet', category: 'Coding', note: 'Anthropic · Coding Standard' },
        { id: 'claude-3-5-haiku-20241022', name: 'Claude 3.5 Haiku', category: 'Fast', note: 'Anthropic · Ultra-Fast' },
        { id: 'claude-3-opus-20240229', name: 'Claude 3 Opus', category: 'General', note: 'Anthropic · Deep Analysis' },
      ];
      return res.json({ provider: providerId, models: defaultAnthropic });
    }

    if (providerId === 'lmstudio') {
      const resp = await fetch('http://localhost:1234/v1/models').catch(() => null);
      if (resp && resp.ok) {
        const data = await resp.json();
        const models = (data.data || []).map(m => ({
          id: m.id,
          name: m.id,
          note: 'LM Studio · Local Offline',
        }));
        if (models.length > 0) return res.json({ provider: 'lmstudio', models });
      }
    }

    const isCustomProvider =
      providerId === 'custom' ||
      Boolean(provider?.isCustom) ||
      String(providerId).startsWith('custom') ||
      (![
        'harness',
        'kilo',
        'openrouter',
        'pollinations',
        'ollama',
        'lmstudio',
        'groq',
        'deepseek',
        'openai',
        'anthropic',
        'gemini',
      ].includes(providerId) &&
        provider?.type === 'OPENAI_COMPAT');

    if (isCustomProvider) {
      if (!effectiveBaseUrl) {
        effectiveBaseUrl = 'https://api.openai.com/v1';
      }

      const cleanBase = effectiveBaseUrl.replace(/\/+$/, '');
      const endpointsToTry = [];
      if (cleanBase.endsWith('/v1')) {
        endpointsToTry.push(`${cleanBase}/models`);
        endpointsToTry.push(`${cleanBase.slice(0, -3)}/models`);
      } else {
        endpointsToTry.push(`${cleanBase}/v1/models`);
        endpointsToTry.push(`${cleanBase}/models`);
      }

      const headers = {
        'User-Agent': 'WindowsHarness/1.0',
        Accept: 'application/json',
      };
      if (effectiveApiKey) {
        headers['Authorization'] = effectiveApiKey.startsWith('Bearer ')
          ? effectiveApiKey
          : `Bearer ${effectiveApiKey}`;
      }

      const rawHeaders = inputHeaders !== undefined ? inputHeaders : provider?.customHeaders;
      if (rawHeaders) {
        let extra = rawHeaders;
        if (typeof extra === 'string') {
          try {
            extra = JSON.parse(extra);
          } catch {}
        }
        if (typeof extra === 'object' && extra !== null) {
          Object.assign(headers, extra);
        }
      }

      let lastError = null;
      for (const endpoint of endpointsToTry) {
        try {
          const resp = await fetch(endpoint, { headers, signal: AbortSignal.timeout(8000) });
          if (!resp.ok) {
            const errText = await resp.text().catch(() => '');
            if (resp.status === 401 || resp.status === 403) {
              return res.json({
                provider: providerId,
                models: [],
                error: `Authentication failed (HTTP ${resp.status}): Invalid API Key or Unauthorized`,
              });
            }
            lastError = `HTTP ${resp.status}: ${errText.slice(0, 100)}`;
            continue;
          }

          const data = await resp.json();
          const rawList = Array.isArray(data) ? data : data.data || [];
          const models = rawList
            .map(m => {
              const id = typeof m === 'string' ? m : m.id || m.name || '';
              const name = typeof m === 'string' ? m : m.name || m.id || '';
              const note = m.owned_by ? `Owned by ${m.owned_by}` : 'Custom Endpoint';
              return { id, name, note };
            })
            .filter(m => m.id);

          if (models.length > 0) {
            models.sort((a, b) => a.id.localeCompare(b.id));
            return res.json({ provider: providerId, models, count: models.length });
          }
        } catch (e) {
          lastError = e.message;
        }
      }

      return res.json({
        provider: providerId,
        models: [],
        error: lastError || 'No models returned from endpoint',
      });
    }

    res.json({ provider: providerId, models: provider?.models || [] });
  } catch (err) {
    console.warn(`Catalog refresh fallback for ${providerId}:`, err.message);
    res.json({ provider: providerId, models: provider?.models || [], note: 'Using cached models' });
  }
});

// Test LLM / Image / Video / Audio endpoint connectivity and latency
app.post('/api/providers/test', async (req, res) => {
  try {
    const { provider: provId, baseUrl, apiKey, customHeaders, accountId, apiToken } = req.body || {};
    const allSettings = configManager.getSettings();
    const provider = (allSettings.providers && allSettings.providers[provId]) || {};
    const imageGen = allSettings.imageGen || {};
    const videoGen = allSettings.videoGen || {};
    const audioGen = allSettings.audioGen || {};

    let effectiveBaseUrl = (baseUrl || '').trim();
    let effectiveApiKey = (apiKey || '').trim();
    if (effectiveApiKey === REDACTED_SECRET) effectiveApiKey = '';

    if (!effectiveBaseUrl) {
      if (provId === 'custom' || String(provId).startsWith('custom')) {
        effectiveBaseUrl = provider.baseUrl || imageGen.apiBase || videoGen.apiBase || audioGen.apiBase || '';
      } else if (provId === 'ollama') {
        effectiveBaseUrl = provider.baseUrl || 'http://localhost:11434';
      } else if (provId === 'lmstudio') {
        effectiveBaseUrl = provider.baseUrl || 'http://localhost:1234';
      } else if (provId === 'groq') {
        effectiveBaseUrl = 'https://api.groq.com/openai/v1';
      } else if (provId === 'deepseek') {
        effectiveBaseUrl = 'https://api.deepseek.com';
      } else if (provId === 'openai') {
        effectiveBaseUrl = 'https://api.openai.com/v1';
      } else if (provId === 'anthropic') {
        effectiveBaseUrl = 'https://api.anthropic.com/v1';
      }
    }

    if (!effectiveApiKey) {
      if (provId === 'openai') effectiveApiKey = provider.apiKey || process.env.OPENAI_API_KEY || '';
      else if (provId === 'groq') effectiveApiKey = provider.apiKey || process.env.GROQ_API_KEY || '';
      else if (provId === 'deepseek') effectiveApiKey = provider.apiKey || process.env.DEEPSEEK_API_KEY || '';
      else if (provId === 'anthropic') effectiveApiKey = provider.apiKey || process.env.ANTHROPIC_API_KEY || '';
      else if (provider.apiKey && provider.apiKey !== REDACTED_SECRET) effectiveApiKey = provider.apiKey;
      else if (imageGen.apiKey && imageGen.apiKey !== REDACTED_SECRET) effectiveApiKey = imageGen.apiKey;
      else if (videoGen.apiKey && videoGen.apiKey !== REDACTED_SECRET) effectiveApiKey = videoGen.apiKey;
      else if (audioGen.apiKey && audioGen.apiKey !== REDACTED_SECRET) effectiveApiKey = audioGen.apiKey;
    }

    if (provId === 'browser') {
      return res.json({ ok: true, latencyMs: 0, message: 'Browser Speech Synthesis API ready' });
    }
    if (provId === 'harness') {
      return res.json({ ok: true, latencyMs: 25, message: 'Windows Harness default provider active' });
    }
    if (provId === 'cloudflare') {
      const acc = accountId || provider.accountId || process.env.CLOUDFLARE_ACCOUNT_ID;
      const tok = apiToken || provider.apiToken || process.env.CLOUDFLARE_API_TOKEN;
      if (!acc || !tok) {
        return res.json({ ok: false, error: 'Missing Cloudflare Account ID or API Token' });
      }
      const start = Date.now();
      try {
        const cfResp = await fetch(`https://api.cloudflare.com/client/v4/accounts/${acc}/ai/models/search`, {
          headers: { Authorization: `Bearer ${tok}` },
          signal: AbortSignal.timeout(6000),
        });
        const latencyMs = Date.now() - start;
        if (cfResp.ok) {
          return res.json({ ok: true, latencyMs, message: 'Connected to Cloudflare Workers AI successfully' });
        }
        return res.json({ ok: false, latencyMs, error: `Cloudflare API returned HTTP ${cfResp.status}` });
      } catch (e) {
        return res.json({ ok: false, error: `Cloudflare connection failed: ${e.message}` });
      }
    }

    if (!effectiveBaseUrl) {
      return res.json({ ok: false, error: 'Base URL is required to test custom endpoint' });
    }

    const cleanBase = effectiveBaseUrl.replace(/\/+$/, '');
    const headers = {
      'User-Agent': 'WindowsHarness/1.0',
      Accept: 'application/json',
    };
    if (effectiveApiKey) {
      headers['Authorization'] = effectiveApiKey.startsWith('Bearer ')
        ? effectiveApiKey
        : `Bearer ${effectiveApiKey}`;
    }

    const rawHeaders = customHeaders !== undefined ? customHeaders : provider.customHeaders;
    if (rawHeaders) {
      let extra = rawHeaders;
      if (typeof extra === 'string') {
        try { extra = JSON.parse(extra); } catch {}
      }
      if (typeof extra === 'object' && extra !== null) {
        Object.assign(headers, extra);
      }
    }

    const endpointsToTry = [];
    if (cleanBase.endsWith('/v1')) {
      endpointsToTry.push(`${cleanBase}/models`);
      endpointsToTry.push(`${cleanBase.slice(0, -3)}/models`);
      endpointsToTry.push(cleanBase);
    } else {
      endpointsToTry.push(`${cleanBase}/v1/models`);
      endpointsToTry.push(`${cleanBase}/models`);
      endpointsToTry.push(`${cleanBase}/api/tags`);
      endpointsToTry.push(cleanBase);
    }

    let lastError = null;
    let fastestLatency = 9999;
    for (const url of endpointsToTry) {
      const start = Date.now();
      try {
        const resp = await fetch(url, { headers, signal: AbortSignal.timeout(6000) });
        const latencyMs = Date.now() - start;
        if (resp.ok) {
          let pathname = '';
          try { pathname = new URL(url).pathname; } catch {}
          return res.json({
            ok: true,
            latencyMs,
            message: `Connected successfully (${resp.status} ${resp.statusText}) via ${pathname || url}`,
            status: resp.status,
            endpoint: url,
          });
        }
        if (resp.status === 401 || resp.status === 403) {
          return res.json({
            ok: false,
            latencyMs,
            error: `Authentication failed (HTTP ${resp.status}): Invalid API Key or Unauthorized`,
          });
        }
        lastError = `HTTP ${resp.status}: ${resp.statusText}`;
        if (latencyMs < fastestLatency) fastestLatency = latencyMs;
      } catch (e) {
        lastError = e.message;
      }
    }

    return res.json({
      ok: false,
      latencyMs: fastestLatency < 9999 ? fastestLatency : undefined,
      error: lastError || 'Unable to connect to endpoint',
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Audio / Voice Synthesis Generation (TTS)
app.post('/api/generate-audio', async (req, res) => {
  try {
    const { text, provider: inputProv, voice: inputVoice, model: inputModel, apiBase, apiKey, customHeaders, speed: inputSpeed, format: inputFormat } = req.body || {};
    const allSettings = configManager.getSettings();
    const audioGen = allSettings.audioGen || {};

    const provider = (inputProv || audioGen.provider || 'browser').toLowerCase().trim();
    const voice = inputVoice || audioGen.voice || 'alloy';
    const model = inputModel || audioGen.model || 'tts-1';
    const format = inputFormat || audioGen.format || 'mp3';
    const speed = parseFloat(inputSpeed) || audioGen.speed || 1.0;
    const promptText = (text || 'Windows Harness audio synthesis test: Voice connection operational.').trim();

    if (provider === 'browser') {
      return res.json({ ok: true, note: 'Synthesized via client SpeechSynthesis API', text: promptText });
    }

    let effectiveBaseUrl = (apiBase || audioGen.apiBase || allSettings.providers?.custom?.baseUrl || '').trim();
    let effectiveApiKey = (apiKey || audioGen.apiKey || allSettings.providers?.custom?.apiKey || '').trim();
    if (effectiveApiKey === REDACTED_SECRET) effectiveApiKey = '';

    if (provider === 'openai') {
      effectiveBaseUrl = effectiveBaseUrl || 'https://api.openai.com/v1';
      effectiveApiKey = effectiveApiKey || process.env.OPENAI_API_KEY || '';
    } else if (provider === 'elevenlabs') {
      effectiveApiKey = effectiveApiKey || process.env.ELEVENLABS_API_KEY || '';
      if (!effectiveApiKey) {
        return res.status(400).json({ ok: false, error: 'ElevenLabs API Key is required' });
      }
      const voiceId = voice || '21m00Tcm4TlvDq8ikWAM';
      const elResp = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
        method: 'POST',
        headers: {
          'xi-api-key': effectiveApiKey,
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg',
        },
        body: JSON.stringify({
          text: promptText,
          model_id: model || 'eleven_monolingual_v1',
          voice_settings: { stability: 0.5, similarity_boost: 0.75 },
        }),
        signal: AbortSignal.timeout(30000),
      });

      if (!elResp.ok) {
        const errText = await elResp.text().catch(() => '');
        return res.status(elResp.status).json({ ok: false, error: `ElevenLabs error (${elResp.status}): ${errText.slice(0, 200)}` });
      }

      const audioBuffer = Buffer.from(await elResp.arrayBuffer());
      const cwd = (toolRegistry && toolRegistry.workspaceRoot) || process.cwd();
      const outputDir = path.join(cwd, 'generated-images');
      if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });
      const filename = `audio-${Date.now()}.mp3`;
      fs.writeFileSync(path.join(outputDir, filename), audioBuffer);

      return res.json({
        ok: true,
        audioBase64: `data:audio/mp3;base64,${audioBuffer.toString('base64')}`,
        url: `/generated-images/${filename}`,
        provider: 'elevenlabs',
        voice: voiceId,
      });
    }

    // Default to OpenAI-compatible TTS (vLLM, Kokoro, XTTS, Piper, LocalAI, OpenAI)
    if (!effectiveBaseUrl) {
      effectiveBaseUrl = 'https://api.openai.com/v1';
    }
    const cleanBase = effectiveBaseUrl.replace(/\/+$/, '');
    const ttsUrl = cleanBase.endsWith('/v1') ? `${cleanBase}/audio/speech` : `${cleanBase}/v1/audio/speech`;

    const headers = {
      'Content-Type': 'application/json',
      'User-Agent': 'WindowsHarness/1.0',
    };
    if (effectiveApiKey) {
      headers['Authorization'] = effectiveApiKey.startsWith('Bearer ')
        ? effectiveApiKey
        : `Bearer ${effectiveApiKey}`;
    }

    const rawHeaders = customHeaders !== undefined ? customHeaders : audioGen.customHeaders;
    if (rawHeaders) {
      let extra = rawHeaders;
      if (typeof extra === 'string') {
        try { extra = JSON.parse(extra); } catch {}
      }
      if (typeof extra === 'object' && extra !== null) {
        Object.assign(headers, extra);
      }
    }

    const ttsResp = await fetch(ttsUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: model || 'tts-1',
        input: promptText,
        voice: voice || 'alloy',
        speed: speed || 1.0,
        response_format: format || 'mp3',
      }),
      signal: AbortSignal.timeout(30000),
    });

    if (!ttsResp.ok) {
      const errText = await ttsResp.text().catch(() => '');
      return res.status(ttsResp.status).json({
        ok: false,
        error: `TTS Endpoint error (${ttsResp.status}): ${errText.slice(0, 250)}`,
      });
    }

    const audioBuffer = Buffer.from(await ttsResp.arrayBuffer());
    const cwd = (toolRegistry && toolRegistry.workspaceRoot) || process.cwd();
    const outputDir = path.join(cwd, 'generated-images');
    if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });
    const filename = `audio-${Date.now()}.${format || 'mp3'}`;
    fs.writeFileSync(path.join(outputDir, filename), audioBuffer);

    return res.json({
      ok: true,
      audioBase64: `data:audio/${format || 'mp3'};base64,${audioBuffer.toString('base64')}`,
      url: `/generated-images/${filename}`,
      provider,
      model,
      voice,
    });
  } catch (err) {
    console.error('generate-audio error:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Speech-to-Text Transcription (STT)
app.post('/api/transcribe-audio', async (req, res) => {
  try {
    const { audioBase64, language, provider: inputProv, model: inputModel, apiBase, apiKey, customHeaders } = req.body || {};
    const allSettings = configManager.getSettings();
    const audioGen = allSettings.audioGen || {};

    const provider = (inputProv || audioGen.sttProvider || 'browser').toLowerCase().trim();
    const model = inputModel || audioGen.sttModel || 'whisper-1';

    if (provider === 'browser') {
      return res.json({ ok: true, note: 'Transcribed via client Web Speech API' });
    }

    if (!audioBase64) {
      return res.status(400).json({ ok: false, error: 'audioBase64 payload required for server STT' });
    }

    const matches = audioBase64.match(/^data:([^;]+);base64,(.+)$/);
    const mimeType = matches ? matches[1] : 'audio/wav';
    const base64Data = matches ? matches[2] : audioBase64;
    const buffer = Buffer.from(base64Data, 'base64');

    let effectiveBaseUrl = (apiBase || audioGen.sttApiBase || allSettings.providers?.custom?.baseUrl || '').trim();
    let effectiveApiKey = (apiKey || audioGen.sttApiKey || allSettings.providers?.custom?.apiKey || '').trim();
    if (effectiveApiKey === REDACTED_SECRET) effectiveApiKey = '';

    if (provider === 'openai') {
      effectiveBaseUrl = effectiveBaseUrl || 'https://api.openai.com/v1';
      effectiveApiKey = effectiveApiKey || process.env.OPENAI_API_KEY || '';
    }

    if (!effectiveBaseUrl) {
      effectiveBaseUrl = 'https://api.openai.com/v1';
    }

    const cleanBase = effectiveBaseUrl.replace(/\/+$/, '');
    const sttUrl = cleanBase.endsWith('/v1') ? `${cleanBase}/audio/transcriptions` : `${cleanBase}/v1/audio/transcriptions`;

    const ext = mimeType.includes('mp3') ? 'mp3' : mimeType.includes('webm') ? 'webm' : 'wav';
    const blob = new Blob([buffer], { type: mimeType });
    const formData = new FormData();
    formData.append('file', blob, `audio.${ext}`);
    formData.append('model', model || 'whisper-1');
    if (language) formData.append('language', language);

    const headers = {
      'User-Agent': 'WindowsHarness/1.0',
    };
    if (effectiveApiKey) {
      headers['Authorization'] = effectiveApiKey.startsWith('Bearer ')
        ? effectiveApiKey
        : `Bearer ${effectiveApiKey}`;
    }

    const rawHeaders = customHeaders !== undefined ? customHeaders : audioGen.customHeaders;
    if (rawHeaders) {
      let extra = rawHeaders;
      if (typeof extra === 'string') {
        try { extra = JSON.parse(extra); } catch {}
      }
      if (typeof extra === 'object' && extra !== null) {
        Object.assign(headers, extra);
      }
    }

    const sttResp = await fetch(sttUrl, {
      method: 'POST',
      headers,
      body: formData,
      signal: AbortSignal.timeout(30000),
    });

    if (!sttResp.ok) {
      const errText = await sttResp.text().catch(() => '');
      return res.status(sttResp.status).json({ ok: false, error: `STT Error (${sttResp.status}): ${errText.slice(0, 200)}` });
    }

    const data = await sttResp.json();
    return res.json({ ok: true, text: data.text || '', provider, model });
  } catch (err) {
    console.error('transcribe-audio error:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Fast / Router Model Execution (Adaptive Routing)
app.post('/api/models/fast-route', async (req, res) => {
  try {
    const { prompt, messages, systemPrompt, maxTokens, temperature } = req.body || {};
    const allSettings = configManager.getSettings();
    const adaptive = allSettings.adaptiveMediaRouting || {};
    const routerModel = (adaptive.fastRouterModel || '').trim() || 'kilo-auto/free';

    const msgs = Array.isArray(messages) ? messages : [{ role: 'user', content: prompt || 'ping' }];
    const sys = systemPrompt || 'You are an ultra-fast routing model. Return concise analysis or routing decision.';

    const provId = allSettings.activeProvider || 'harness';
    const pConfig = allSettings.providers?.[provId] || allSettings.providers?.harness || {};

    const providerInstance = pConfig.id === 'harness' ? new HarnessKeylessProvider() : getProviderInstance(pConfig.type);
    let fullText = '';
    await providerInstance.streamChat(
      {
        config: pConfig,
        systemPrompt: sys,
        messages: msgs,
        tools: [],
        options: {
          model: routerModel,
          maxTokens: maxTokens || 512,
          temperature: temperature !== undefined ? temperature : 0.2,
        },
      },
      evt => {
        if (evt.type === 'text') fullText += evt.delta;
      },
    );

    res.json({ ok: true, text: fullText, model: routerModel, provider: pConfig.id });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Embedding Model Query (Adaptive Routing)
app.post('/api/embeddings', async (req, res) => {
  try {
    const { input, model: inputModel } = req.body || {};
    if (!input) return res.status(400).json({ ok: false, error: 'input string or array required' });

    const allSettings = configManager.getSettings();
    const adaptive = allSettings.adaptiveMediaRouting || {};
    const embedModel = (inputModel || adaptive.embeddingModel || 'text-embedding-3-small').trim();

    const provId = allSettings.activeProvider || 'custom';
    const pConfig = allSettings.providers?.[provId] || allSettings.providers?.custom || {};
    const baseUrl = pConfig.baseUrl || 'https://api.openai.com/v1';
    const apiKey = pConfig.apiKey && pConfig.apiKey !== REDACTED_SECRET ? pConfig.apiKey : process.env.OPENAI_API_KEY || '';

    const cleanBase = baseUrl.replace(/\/+$/, '');
    const embedUrl = cleanBase.endsWith('/v1') ? `${cleanBase}/embeddings` : `${cleanBase}/v1/embeddings`;

    const headers = {
      'Content-Type': 'application/json',
      'User-Agent': 'WindowsHarness/1.0',
    };
    if (apiKey) headers['Authorization'] = apiKey.startsWith('Bearer ') ? apiKey : `Bearer ${apiKey}`;

    const resp = await fetch(embedUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: embedModel,
        input,
      }),
      signal: AbortSignal.timeout(15000),
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      return res.status(resp.status).json({ ok: false, error: `Embedding Error (${resp.status}): ${errText.slice(0, 200)}` });
    }

    const data = await resp.json();
    res.json({ ok: true, model: embedModel, data: data.data || [] });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Serve Generated Interactive Artifacts
app.use('/api/artifacts', (req, res, next) => {
  express.static(path.join(toolRegistry.workspaceRoot, '.harness', 'artifacts'))(req, res, next);
});

// Serve Generated Images & Screenshots statically
app.use('/generated-images', (req, res, next) => {
  express.static(path.join(toolRegistry.workspaceRoot, 'generated-images'))(req, res, next);
});
app.use('/.harness/screenshots', (req, res, next) => {
  express.static(path.join(toolRegistry.workspaceRoot, '.harness', 'screenshots'))(req, res, next);
});

// Serve Frontend Static Files
app.use(
  express.static(path.join(ROOT_DIR, 'public'), {
    etag: false,
    maxAge: 0,
    setHeaders: res => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    },
  }),
);

// Fallback for unmatched API routes
app.use('/api/*', (req, res) => {
  console.log(`[HTTP 404] API route not found: ${req.method} ${req.originalUrl}`);
  res.status(404).json({ error: `Endpoint ${req.originalUrl} not found` });
});

// Create HTTP and WebSocket server
const server = http.createServer(app);

// Allowed origins for WebSocket connections (loopback only). The Origin header
// is parsed as a URL and validated against a real loopback hostname. This is
// stricter than naive substring matching, which would accept spoofed origins
// such as "http://localhost.evil.com" or "http://bank.com.127.0.0.1".
const wss = new WebSocketServer({
  server,
  verifyClient: (info, cb) => {
    const host = info.req?.headers?.host || '';
    const origin = info.origin || '';
    cb(isLoopbackHost(host) && isAllowedWsOrigin(origin));
  },
});

// Broadcast helper
function broadcast(type, payload) {
  const msg = JSON.stringify({ type, payload });
  wss.clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(msg);
    }
  });
}

// Forward repo update notifications
repoUpdater.on('update-available', status => {
  broadcast('upstream_update_available', status);
});

// Terminal output forwarding (with live secret masking)
terminalSession.on('data', data => {
  broadcast('term_output', { data: maskSecrets(data) });
});

// Dedicated browser state, screencast & logs forwarding
browserController.on('state_changed', state => {
  broadcast('browser_state_changed', state);
});
browserController.on('screencast_frame', frame => {
  broadcast('browser_frame', {
    data: frame.data,
    metadata: frame.metadata,
    timestamp: frame.timestamp,
  });
});
browserController.on('console_log', log => {
  broadcast('browser_console_log', log);
});

// WebSocket message handling
wss.on('connection', ws => {
  ws.on('message', async raw => {
    try {
      const data = JSON.parse(raw);
      const { type, payload } = data;

      if (type === 'start_run') {
        const runSessionId = payload.sessionId || `session_${Date.now()}`;

        // Wire engine events directly to websocket, strictly filtered by runSessionId
        const onText = e => {
          if ((!e.sessionId || e.sessionId === runSessionId) && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'agent_text', payload: maskSecrets(e) }));
          }
        };
        const onThinking = e => {
          if ((!e.sessionId || e.sessionId === runSessionId) && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'agent_thinking', payload: maskSecrets(e) }));
          }
        };
        const onToolStart = e => {
          if ((!e.sessionId || e.sessionId === runSessionId) && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'agent_tool_start', payload: e }));
          }
        };
        const onToolFinish = e => {
          if ((!e.sessionId || e.sessionId === runSessionId) && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'agent_tool_finish', payload: e }));
          }
        };
        const onApproval = e => {
          if ((!e.sessionId || e.sessionId === runSessionId) && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'agent_approval_needed', payload: e }));
          }
        };
        const onQuestion = e => {
          if ((!e.sessionId || e.sessionId === runSessionId) && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'agent_question_needed', payload: e }));
          }
        };
        const onFinished = e => {
          if ((!e.sessionId || e.sessionId === runSessionId) && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'agent_run_finished', payload: e }));
          }
        };
        const onCancelled = e => {
          if ((!e.sessionId || e.sessionId === runSessionId) && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'cancelled', payload: e }));
          }
        };
        const onError = e => {
          if ((!e.sessionId || e.sessionId === runSessionId) && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'agent_error', payload: e }));
          }
        };
        const onInjected = e => {
          if ((!e.sessionId || e.sessionId === runSessionId) && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'message_injected', payload: e }));
          }
        };
        const onCompacted = e => {
          if ((!e.sessionId || e.sessionId === runSessionId) && ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'context_compacted',
                payload: {
                  sessionId: runSessionId,
                  epochCount: e.compaction?.newEpochs ?? 0,
                  newFacts: e.compaction?.newFacts ?? 0,
                  utilization: e.utilization,
                },
              }),
            );
          }
        };

        agentEngine.on('text_delta', onText);
        agentEngine.on('thinking_delta', onThinking);
        agentEngine.on('tool_started', onToolStart);
        agentEngine.on('tool_finished', onToolFinish);
        agentEngine.on('approval_needed', onApproval);
        agentEngine.on('question_needed', onQuestion);
        agentEngine.on('run_finished', onFinished);
        agentEngine.on('cancelled', onCancelled);
        agentEngine.on('error', onError);
        agentEngine.on('message_injected', onInjected);
        agentEngine.on('context_compacted', onCompacted);

        const cleanup = () => {
          agentEngine.off('text_delta', onText);
          agentEngine.off('thinking_delta', onThinking);
          agentEngine.off('tool_started', onToolStart);
          agentEngine.off('tool_finished', onToolFinish);
          agentEngine.off('approval_needed', onApproval);
          agentEngine.off('question_needed', onQuestion);
          agentEngine.off('run_finished', onFinished);
          agentEngine.off('cancelled', onCancelled);
          agentEngine.off('error', onError);
          agentEngine.off('message_injected', onInjected);
          agentEngine.off('context_compacted', onCompacted);
        };

        // Run non-blocking so other sessions can execute in parallel without waiting
        agentEngine
          .run({
            sessionId: runSessionId,
            prompt: payload.prompt,
            history: payload.history || [],
            workspaceRoot: toolRegistry.workspaceRoot,
            permissionMode: payload.permissionMode,
            agentMode: payload.agentMode,
            providerConfig: payload.providerConfig,
            activeModel: payload.activeModel,
            onApprovalNeeded: true,
            onQuestionNeeded: true,
          })
          .catch(e => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(
                JSON.stringify({ type: 'agent_error', payload: { sessionId: runSessionId, message: e.message } }),
              );
            }
          })
          .finally(cleanup);
      } else if (type === 'inject_message' || type === 'steer_run') {
        const text = payload?.text || payload?.prompt || '';
        const targetSessionId = payload?.sessionId;
        const ok = agentEngine.injectUserMessage(text, targetSessionId);
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'message_injected_ack',
              payload: { success: ok, text, sessionId: targetSessionId },
            }),
          );
        }
      } else if (type === 'cancel_run') {
        const targetSid =
          typeof payload?.sessionId === 'string' && payload.sessionId.trim()
            ? payload.sessionId.trim()
            : null;
        agentEngine.cancel(targetSid);
      } else if (type === 'resolve_approval') {
        agentEngine.resolveApproval(payload.approved, payload?.sessionId);
      } else if (type === 'resolve_question') {
        agentEngine.resolveQuestion(payload.answer, payload?.sessionId);
      } else if (type === 'term_input') {
        terminalSession.write(payload.input);
      } else if (type === 'browser_start_screencast') {
        await browserController.startScreencast(payload || {});
        if (browserController.lastFrameData && ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'browser_frame',
              payload: { data: browserController.lastFrameData, timestamp: Date.now() },
            }),
          );
        }
      } else if (type === 'browser_stop_screencast') {
        await browserController.stopScreencast();
      } else if (type === 'browser_mouse_event') {
        const result = await browserController.dispatchMouseEvent(payload || {});
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'browser_mouse_ack', payload: result }));
        }
      } else if (type === 'browser_mouse_move') {
        const result = await browserController.humanMouseMove(payload || {});
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'browser_mouse_move_ack', payload: result }));
        }
      } else if (type === 'browser_drag') {
        const result = await browserController.drag(payload || {});
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'browser_drag_ack', payload: result }));
        }
      } else if (type === 'browser_wait_popup') {
        const result = await browserController.waitForNewTab(payload || {});
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'browser_wait_popup_ack', payload: result }));
        }
      } else if (type === 'browser_oauth_approve') {
        const result = await browserController.approveOAuth(payload || {});
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'browser_oauth_approve_ack', payload: result }));
        }
      } else if (type === 'browser_key_event') {
        const result = await browserController.dispatchKeyEvent(payload || {});
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'browser_key_ack', payload: result }));
        }
      } else if (type === 'browser_paste') {
        const result = await browserController.pasteText(payload || {});
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'browser_paste_ack', payload: result }));
        }
      } else if (type === 'browser_set_viewport') {
        const result = await browserController.setViewport(payload || {});
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'browser_viewport_ack', payload: result }));
        }
      }
    } catch (err) {
      console.error('WebSocket message handling error:', err);
    }
  });
});

const PORT = process.env.PORT || 38888;
server.listen(PORT, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${PORT}`;
  console.log(`====================================================`);
  console.log(`🚀 Windows Harness Server running at ${url}`);
  console.log(`📂 Active Workspace: ${toolRegistry.workspaceRoot}`);
  console.log(`🔄 Upstream Repo: https://github.com/Sanuu7/AndroidHarness`);
  console.log(`====================================================`);

  // Auto-start local helper tools (Secret Box + Workflow Console)
  if (process.env.DISABLE_LOCAL_TOOLS !== '1') {
    try {
      startLocalTools(toolRegistry.workspaceRoot);
    } catch (err) {
      console.error('local tools autostart error:', err.message);
    }
  }

  // If launched with --launch, open Microsoft Edge in App Mode
  if (process.argv.includes('--launch')) {
    launchEdgeApp(url);
  }
});

function startLocalTools(wsRoot) {
  try {
    const script = path.join(wsRoot, 'scripts', 'start-tools.mjs');
    if (!fs.existsSync(script)) return;
    const child = spawn(process.execPath, [script], { cwd: wsRoot, detached: true, stdio: 'ignore' });
    child.unref();
    console.log('🛠 Local tools autostart triggered (Secret Box + Workflow Console)');
  } catch (err) {
    console.error('local tools autostart failed:', err.message);
  }
}

function launchEdgeApp(url) {
  const edgePaths = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  let edgeExe = edgePaths.find(p => fs.existsSync(p));

  const profileDir = path.join(ROOT_DIR, '.harness-data', 'browser-profile');
  if (edgeExe) {
    console.log(`🌐 Launching Windows Harness App Window via Microsoft Edge...`);
    spawn(edgeExe, [`--app=${url}`, `--user-data-dir=${profileDir}`, '--window-size=1400,880'], {
      detached: true,
      stdio: 'ignore',
    });
  } else {
    // Fallback: open default browser
    spawn('cmd.exe', ['/c', 'start', url], { detached: true, stdio: 'ignore' });
  }
}

// Process safety: Prevent unexpected crashes from background timers or network failures
process.on('uncaughtException', err => {
  console.error('Unhandled Exception caught by server process:', err);
});

process.on('unhandledRejection', reason => {
  console.warn('Unhandled Promise Rejection caught by server process:', reason);
});

// --- Graceful shutdown ---
let shuttingDown = false;
async function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\nReceived ${signal}. Shutting down gracefully...`);
  const closeTasks = [];
  // Stop accepting new WS connections
  closeTasks.push(
    new Promise(resolve => {
      try {
        wss.close(() => resolve());
      } catch {
        resolve();
      }
    }),
  );
  // Close the HTTP server
  closeTasks.push(
    new Promise(resolve => {
      try {
        server.close(() => resolve());
      } catch {
        resolve();
      }
    }),
  );
  // Close terminal session
  closeTasks.push(
    new Promise(resolve => {
      try {
        terminalSession.destroy();
      } catch {}
      resolve();
    }),
  );
  // Close the browser (if any)
  closeTasks.push(
    new Promise(resolve => {
      (async () => {
        try {
          await browserController.close?.();
        } catch {}
        resolve();
      })();
    }),
  );
  // Stop upstream polling
  try {
    repoUpdater.stopAutoPolling?.();
  } catch {}
  // Close live MCP clients
  closeTasks.push(
    new Promise(resolve => {
      (async () => {
        try {
          await mcpManager.closeAll();
        } catch {}
        resolve();
      })();
    }),
  );
  await Promise.all(closeTasks);
  // Hard-exit after a short grace period in case anything is stuck
  setTimeout(() => process.exit(0), 1500);
}
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
