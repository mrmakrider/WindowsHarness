/**
 * routes/media.routes.js
 *
 * Media endpoints, extracted incrementally from server/index.js.
 * Currently contains: /api/img-models (image model discovery).
 * All dependencies are module-level singletons — no injection needed.
 */
import { Router } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { getBrowserController } from '../browser/browserController.js';
import { configManager, configStore, REDACTED_SECRET } from '../config.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const resolveUserCfg = req =>
  req.scope?.dataDir ? configStore.getForUser(req.scope.userId, req.scope.dataDir) : configManager;
import {
  imgModelsCacheMap,
  STATIC_IMAGE_MODELS,
  POLLINATIONS_IMAGE_MODELS,
  GEMINI_IMAGE_MODELS,
  HUGGINGFACE_IMAGE_MODELS,
  MAI_IMAGE_MODELS,
  EZMAKER_IMAGE_MODELS,
  OPENAI_IMAGE_MODELS,
  AUTO_IMAGE_MODELS,
} from '../lib/image-models.js';
import { VIDEO_MODELS, AUDIO_TTS_MODELS, AUDIO_STT_MODELS } from '../lib/audio-video-models.js';

export function createMediaRouter({ toolRegistry } = {}) {
  const router = Router();

  // 1. GET /api/img-models — Multi-provider live image models discovery
  router.get('/img-models', async (req, res) => {
    const provider = (req.query.provider || req.body?.provider || 'auto').toLowerCase().trim();
    const force = req.query.refresh === '1' || req.query.force === '1';
    const now = Date.now();
    const CACHE_TTL = 30 * 60 * 1000; // 30 minutes cache per provider

    const cached = imgModelsCacheMap.get(provider);
    if (cached && !force && now - cached.at < CACHE_TTL) {
      return res.json(cached.data);
    }

    const allSettings = resolveUserCfg(req).getSettings();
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
        const token =
          req.query.apiKey ||
          req.query.apiToken ||
          process.env.CF_API_TOKEN ||
          cfSettings.apiToken ||
          imageGen.apiKey ||
          '';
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
        const apiKey =
          req.query.apiKey ||
          process.env.GEMINI_API_KEY ||
          allSettings.providers?.gemini?.apiKey ||
          imageGen.apiKey ||
          '';
        let liveList = [];
        if (apiKey && apiKey !== REDACTED_SECRET) {
          try {
            const resp = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
              {
                signal: AbortSignal.timeout(8000),
              },
            );
            if (resp.ok) {
              const data = await resp.json();
              const rawModels = data.models || [];
              liveList = rawModels
                .filter(
                  m =>
                    /image|imagen|vision/i.test(m.name || '') ||
                    (m.supportedGenerationMethods && m.supportedGenerationMethods.some(g => /image/i.test(g))),
                )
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

      if (provider === 'ezmaker') {
        const data = {
          provider: 'ezmaker',
          updatedAt: new Date().toISOString(),
          source: 'ezmaker-curated',
          imageModels: EZMAKER_IMAGE_MODELS,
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
              try {
                extra = JSON.parse(extra);
              } catch {}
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
                liveList = arr
                  .map(m => {
                    const id = typeof m === 'string' ? m : m.id || m.name || '';
                    const name = typeof m === 'string' ? m : m.name || m.id || '';
                    return { id, name, author: m.owned_by || 'Custom Endpoint', note: 'Custom Gateway' };
                  })
                  .filter(m => m.id);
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
      const fallbackList =
        provider === 'pollinations'
          ? POLLINATIONS_IMAGE_MODELS
          : provider === 'cloudflare'
            ? STATIC_IMAGE_MODELS
            : provider === 'gemini'
              ? GEMINI_IMAGE_MODELS
              : provider === 'huggingface'
                ? HUGGINGFACE_IMAGE_MODELS
                : provider === 'mai'
                  ? MAI_IMAGE_MODELS
                  : provider === 'ezmaker'
                    ? EZMAKER_IMAGE_MODELS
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

  // Generate an image via the workspace generator (scripts/generate-image.mjs)
  router.post('/generate-image', async (req, res) => {
    const { prompt, provider, model, video, vmodel, width, height, apiBase, baseUrl, apiKey } = req.body || {};
    if (!prompt || !String(prompt).trim()) {
      return res.status(400).json({ error: 'prompt is required' });
    }
    try {
      const { spawn } = await import('node:child_process');
      const cwd = (toolRegistry && toolRegistry.workspaceRoot) || process.cwd();

      // Microsoft MAI Image (Web): drive the signed-in harness browser.
      if (!video && String(provider).toLowerCase() === 'mai') {
        const maiModuleUrl = new URL('../lib/generateMaiWeb.js', import.meta.url).href;
        const { generateMaiViaBrowser } = await import(maiModuleUrl);
        const r = await generateMaiViaBrowser(getBrowserController(req?.scope?.dataDir, toolRegistry?.workspaceRoot), {
          prompt: String(prompt),
          width,
          height,
          seed: req.body.seed,
          model: String(model || ''),
          outDir: path.join(cwd, 'generated-images'),
        });
        return res.json({
          ok: true,
          file: String(r.file || '').replace(/^(\.\.[/\\])+/, ''),
          abs: r.abs,
          provider: 'mai',
          model: r.model,
          kind: 'image',
          note: r.note,
        });
      }

      // EzMaker AI Image (Web): drive the free, no-sign-up playground.
      if (!video && String(provider).toLowerCase() === 'ezmaker') {
        const ezModuleUrl = new URL('../lib/generateEzmakerWeb.js', import.meta.url).href;
        const { generateEzmakerViaBrowser } = await import(ezModuleUrl);
        const r = await generateEzmakerViaBrowser(
          getBrowserController(req?.scope?.dataDir, toolRegistry?.workspaceRoot),
          {
            prompt: String(prompt),
            width,
            height,
            seed: req.body.seed,
            model: String(model || ''),
            outDir: path.join(cwd, 'generated-images'),
          },
        );
        return res.json({
          ok: true,
          file: String(r.file || '').replace(/^(\\.\\.[/\\\\])+/, ''),
          abs: r.abs,
          provider: 'ezmaker',
          model: r.model,
          kind: 'image',
          note: r.note,
        });
      }

      const args = [path.join(ROOT_DIR, 'scripts', 'generate-image.mjs'), '--prompt', String(prompt).slice(0, 4000)];
      if (video) args.push('--video');

      const allSettings = resolveUserCfg(req).getSettings();
      const settings = allSettings.providers || {};
      const cfSettings = settings.cloudflare || {};
      const geminiSettings = settings.gemini || {};
      const customSettings = settings.custom || {};
      const activeProvId = allSettings.activeProvider;
      const activeProv = settings[activeProvId] || {};
      const imageGen = allSettings.imageGen || {};
      const videoGen = allSettings.videoGen || {};

      const effProvider = provider || (video ? videoGen.provider || 'auto' : imageGen.provider || 'auto');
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
      const resolvedBaseUrl =
        apiBase ||
        baseUrl ||
        imageGen.apiBase ||
        activeProv.baseUrl ||
        customSettings.baseUrl ||
        process.env.IMAGE_API_BASE;
      const resolvedApiKey =
        apiKey || imageGen.apiKey || activeProv.apiKey || customSettings.apiKey || process.env.IMAGE_API_KEY;
      if (resolvedBaseUrl) childEnv.IMAGE_API_BASE = resolvedBaseUrl;
      if (resolvedApiKey) childEnv.IMAGE_API_KEY = resolvedApiKey;
      if (imageGen.customHeaders) {
        childEnv.IMAGE_CUSTOM_HEADERS =
          typeof imageGen.customHeaders === 'object' ? JSON.stringify(imageGen.customHeaders) : imageGen.customHeaders;
      }

      // Video credentials
      const resolvedVideoBaseUrl = videoGen.apiBase || customSettings.baseUrl || process.env.VIDEO_API_BASE;
      const resolvedVideoApiKey = videoGen.apiKey || customSettings.apiKey || process.env.VIDEO_API_KEY;
      if (resolvedVideoBaseUrl) childEnv.VIDEO_API_BASE = resolvedVideoBaseUrl;
      if (resolvedVideoApiKey) childEnv.VIDEO_API_KEY = resolvedVideoApiKey;
      if (videoGen.customHeaders) {
        childEnv.VIDEO_CUSTOM_HEADERS =
          typeof videoGen.customHeaders === 'object' ? JSON.stringify(videoGen.customHeaders) : videoGen.customHeaders;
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
  router.post('/generate-video', async (req, res) => {
    const { prompt, provider, model, vmodel } = req.body || {};
    if (!prompt || !String(prompt).trim()) {
      return res.status(400).json({ error: 'prompt is required' });
    }
    try {
      const { spawn } = await import('node:child_process');
      const cwd = (toolRegistry && toolRegistry.workspaceRoot) || process.cwd();
      const args = [
        path.join(ROOT_DIR, 'scripts', 'generate-image.mjs'),
        '--prompt',
        String(prompt).slice(0, 4000),
        '--video',
      ];

      const allSettings = resolveUserCfg(req).getSettings();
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
        childEnv.VIDEO_CUSTOM_HEADERS =
          typeof videoGen.customHeaders === 'object' ? JSON.stringify(videoGen.customHeaders) : videoGen.customHeaders;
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

  router.all('/video-models', async (req, res) => {
    const provider = (req.query.provider || req.body?.provider || 'auto').toLowerCase().trim();
    const allSettings = resolveUserCfg(req).getSettings();
    const videoGen = allSettings.videoGen || {};
    const baseUrl =
      req.query.baseUrl || req.body?.baseUrl || videoGen.apiBase || allSettings.providers?.custom?.baseUrl || '';
    const apiKey =
      req.query.apiKey || req.body?.apiKey || videoGen.apiKey || allSettings.providers?.custom?.apiKey || '';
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
            liveModels = arr
              .map(m => {
                const id = typeof m === 'string' ? m : m.id || m.name || '';
                const name = typeof m === 'string' ? m : m.name || m.id || '';
                return { id, name, author: m.owned_by || 'Custom Video Gateway', note: 'Discovered Video Model' };
              })
              .filter(m => m.id);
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

  router.all('/audio-models', async (req, res) => {
    const type = (req.query.type || req.body?.type || 'tts').toLowerCase().trim();
    const provider = (req.query.provider || req.body?.provider || (type === 'stt' ? 'browser' : 'browser'))
      .toLowerCase()
      .trim();
    const allSettings = resolveUserCfg(req).getSettings();
    const audGen = allSettings.audioGen || {};
    const baseUrl =
      req.query.baseUrl ||
      req.body?.baseUrl ||
      (type === 'stt' ? audGen.sttApiBase : audGen.apiBase) ||
      audGen.apiBase ||
      allSettings.providers?.custom?.baseUrl ||
      '';
    const apiKey =
      req.query.apiKey ||
      req.body?.apiKey ||
      (type === 'stt' ? audGen.sttApiKey : audGen.apiKey) ||
      audGen.apiKey ||
      allSettings.providers?.custom?.apiKey ||
      '';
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
            liveModels = arr
              .map(m => {
                const id = typeof m === 'string' ? m : m.id || m.name || '';
                const name = typeof m === 'string' ? m : m.name || m.id || '';
                return {
                  id,
                  name,
                  author: m.owned_by || 'Custom Audio Gateway',
                  note: type === 'stt' ? 'Discovered STT Model' : 'Discovered TTS Model',
                };
              })
              .filter(m => m.id);
            if (liveModels.length > 0) break;
          }
        } catch {}
      }
    }

    let ttsCatalog = AUDIO_TTS_MODELS;
    let sttCatalog = AUDIO_STT_MODELS;
    try {
      const audioVideoUrl = new URL('../lib/audio-video-models.js', import.meta.url).href;
      const dynMod = await import(audioVideoUrl);
      if (dynMod.AUDIO_TTS_MODELS) ttsCatalog = dynMod.AUDIO_TTS_MODELS;
      if (dynMod.AUDIO_STT_MODELS) sttCatalog = dynMod.AUDIO_STT_MODELS;
    } catch {}

    const baseList =
      type === 'stt' ? sttCatalog[provider] || sttCatalog.browser : ttsCatalog[provider] || ttsCatalog.browser;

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
  router.post('/generate-audio', async (req, res) => {
    try {
      const {
        text,
        provider: inputProv,
        voice: inputVoice,
        model: inputModel,
        apiBase,
        apiKey,
        customHeaders,
        speed: inputSpeed,
        format: inputFormat,
      } = req.body || {};
      const allSettings = resolveUserCfg(req).getSettings();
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
          return res
            .status(elResp.status)
            .json({ ok: false, error: `ElevenLabs error (${elResp.status}): ${errText.slice(0, 200)}` });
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

      // Default to OpenAI-compatible TTS (vLLM, Kokoro, XTTS, Piper, LocalAI, OpenAI, Microsoft MAI)
      if (!effectiveBaseUrl) {
        if (provider === 'mai') {
          effectiveBaseUrl = (process.env.MAI_FOUNDRY_ENDPOINT || '').trim();
        } else {
          effectiveBaseUrl = 'https://api.openai.com/v1';
        }
      }
      const cleanBase = effectiveBaseUrl.replace(/\/+$/, '');
      const ttsUrl = cleanBase.endsWith('/v1') ? `${cleanBase}/audio/speech` : `${cleanBase}/v1/audio/speech`;

      const headers = {
        'Content-Type': 'application/json',
        'User-Agent': 'WindowsHarness/1.0',
      };
      if (provider === 'mai') {
        const maiKey = (effectiveApiKey || process.env.MAI_FOUNDRY_KEY || '').trim();
        const entra = (process.env.AZURE_ENTRA_TOKEN || '').trim();
        if (entra) {
          headers['Authorization'] = `Bearer ${entra}`;
        } else if (maiKey) {
          headers['api-key'] = maiKey;
          headers['Authorization'] = `Bearer ${maiKey}`;
        }
      } else if (effectiveApiKey) {
        headers['Authorization'] = effectiveApiKey.startsWith('Bearer ')
          ? effectiveApiKey
          : `Bearer ${effectiveApiKey}`;
      }

      const rawHeaders = customHeaders !== undefined ? customHeaders : audioGen.customHeaders;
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

  router.post('/transcribe-audio', async (req, res) => {
    try {
      const {
        audioBase64,
        language,
        provider: inputProv,
        model: inputModel,
        apiBase,
        apiKey,
        customHeaders,
      } = req.body || {};
      const allSettings = resolveUserCfg(req).getSettings();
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
      } else if (provider === 'mai') {
        const maiEndpoint = (process.env.MAI_FOUNDRY_ENDPOINT || '').trim();
        if (!effectiveBaseUrl && maiEndpoint) effectiveBaseUrl = maiEndpoint;
        effectiveApiKey = effectiveApiKey || process.env.MAI_FOUNDRY_KEY || '';
      }

      if (!effectiveBaseUrl) {
        effectiveBaseUrl = 'https://api.openai.com/v1';
      }

      const cleanBase = effectiveBaseUrl.replace(/\/+$/, '');
      const sttUrl = cleanBase.endsWith('/v1')
        ? `${cleanBase}/audio/transcriptions`
        : `${cleanBase}/v1/audio/transcriptions`;

      const ext = mimeType.includes('mp3') ? 'mp3' : mimeType.includes('webm') ? 'webm' : 'wav';
      const blob = new Blob([buffer], { type: mimeType });
      const formData = new FormData();
      formData.append('file', blob, `audio.${ext}`);
      formData.append('model', model || (provider === 'mai' ? 'mai-transcribe-2' : 'whisper-1'));
      if (language) formData.append('language', language);

      const headers = {
        'User-Agent': 'WindowsHarness/1.0',
      };
      if (provider === 'mai') {
        const entra = (process.env.AZURE_ENTRA_TOKEN || '').trim();
        if (entra) {
          headers['Authorization'] = `Bearer ${entra}`;
        } else if (effectiveApiKey) {
          headers['api-key'] = effectiveApiKey;
          headers['Authorization'] = `Bearer ${effectiveApiKey}`;
        }
      } else if (effectiveApiKey) {
        headers['Authorization'] = effectiveApiKey.startsWith('Bearer ')
          ? effectiveApiKey
          : `Bearer ${effectiveApiKey}`;
      }

      const rawHeaders = customHeaders !== undefined ? customHeaders : audioGen.customHeaders;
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

      const sttResp = await fetch(sttUrl, {
        method: 'POST',
        headers,
        body: formData,
        signal: AbortSignal.timeout(30000),
      });

      if (!sttResp.ok) {
        const errText = await sttResp.text().catch(() => '');
        return res
          .status(sttResp.status)
          .json({ ok: false, error: `STT Error (${sttResp.status}): ${errText.slice(0, 200)}` });
      }

      const data = await sttResp.json();
      return res.json({ ok: true, text: data.text || '', provider, model });
    } catch (err) {
      console.error('transcribe-audio error:', err);
      res.status(500).json({ ok: false, error: err.message });
    }
  });
  return router;
}
