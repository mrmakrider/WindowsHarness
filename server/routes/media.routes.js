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
import { HarnessKeylessProvider } from '../llm/adapters/index.js';
import { getProviderInstance } from '../llm/router.js';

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
  UNCENSORED_IMAGE_MODELS,
} from '../lib/image-models.js';
import { VIDEO_MODELS, AUDIO_TTS_MODELS, AUDIO_STT_MODELS } from '../lib/audio-video-models.js';
import { resolveMediaSelection } from '../tools/executors/media.tools.js';
import { createStudioJobQueue } from '../lib/studioJobQueue.js';
import {
  getPromptLibraryMeta,
  getPromptLibraryItemById,
  queryPromptLibrary,
  syncPromptLibraryFromSite,
} from '../lib/promptLibraryStore.js';

// Keyless providers use non-secret placeholder strings; these and the redaction
// placeholder must never be forwarded as a real Bearer token to a keyed gateway.
const KEYLESS_PLACEHOLDERS = new Set(['harness-keyless', 'pollinations-free', 'ollama', 'lm-studio']);
function cleanSecret(v) {
  const s = String(v ?? '').trim();
  if (!s || s === REDACTED_SECRET || KEYLESS_PLACEHOLDERS.has(s)) return '';
  return s;
}

// Read a gateway credential/base from the workspace .env when not already in
// process.env. This guarantees the known-good key is used even if the running
// server was not started with env injection.
function dotEnvValue(name) {
  if (process.env[name]) return process.env[name];
  try {
    const file = path.join(process.cwd(), '.env');
    if (!fs.existsSync(file)) return '';
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (m && m[1] === name) {
        let v = m[2].trim();
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
        return v;
      }
    }
  } catch { /* ignore */ }
  return '';
}

// A provider is treated as a custom OpenAI-compatible endpoint if it is the
// generic "custom"/"openai-compat" slot, an id that clearly marks a custom
// entry (custom_… / custom-…), or a named provider flagged isCustom/OPENAI_COMPAT.
function isCustomProviderId(provider, allSettings) {
  if (!provider) return false;
  if (provider === 'custom' || provider === 'openai-compat') return true;
  if (String(provider).startsWith('custom_') || String(provider).startsWith('custom-')) return true;
  const cfg = allSettings?.providers?.[provider];
  return Boolean(cfg && (cfg.isCustom || cfg.type === 'OPENAI_COMPAT'));
}

export function createMediaRouter({ toolRegistry } = {}) {
  const router = Router();
  const workspaceRoot = (toolRegistry && toolRegistry.workspaceRoot) || process.cwd();
  // Real, persistent, self-executing job queue (image/video).
  const studioQueue = createStudioJobQueue({
    dataDir: path.join(workspaceRoot, '.harness-data'),
    workspaceRoot,
  });
  studioQueue.start();

  // ── Persistent Studio job queue (image/video) ──
  router.get('/studio/jobs', (req, res) => res.json({ ok: true, jobs: studioQueue.list() }));
  router.get('/studio/jobs/:id', (req, res) => {
    const job = studioQueue.get(String(req.params.id));
    if (!job) return res.status(404).json({ ok: false, error: 'Job not found' });
    res.json({ ok: true, job });
  });
  router.post('/studio/jobs', (req, res) => {
    const input = req.body?.job || req.body || {};
    try {
      const job = studioQueue.add(input);
      res.status(201).json({ ok: true, job });
    } catch (e) {
      res.status(400).json({ ok: false, error: String(e.message || e) });
    }
  });
  router.post('/studio/jobs/:id/cancel', (req, res) => {
    const out = studioQueue.cancel(String(req.params.id));
    if (!out.ok) return res.status(out.error === 'Job not found' ? 404 : 409).json(out);
    res.json(out);
  });
  router.delete('/studio/jobs/:id', (req, res) => {
    const out = studioQueue.remove(String(req.params.id));
    if (!out.ok) return res.status(out.error === 'Job not found' ? 404 : 409).json(out);
    res.json(out);
  });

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

      if (provider === 'uncensored') {
        const data = {
          provider: 'uncensored',
          updatedAt: new Date().toISOString(),
          source: 'uncensored-curated',
          imageModels: UNCENSORED_IMAGE_MODELS,
        };
        imgModelsCacheMap.set(provider, { at: now, data });
        return res.json(data);
      }

      if (provider === 'openai-compat' || provider === 'custom' || isCustomProviderId(provider, allSettings)) {
        const provCfg = allSettings.providers?.[provider] || {};
        const baseUrl =
          req.query.baseUrl || imageGen.apiBase || provCfg.baseUrl || allSettings.providers?.custom?.baseUrl || '';
        const apiKey =
          req.query.apiKey || imageGen.apiKey || provCfg.apiKey || allSettings.providers?.custom?.apiKey || '';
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
          const rawHeaders = req.query.customHeaders || imageGen.customHeaders || provCfg.customHeaders;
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

        // Custom endpoints must surface ONLY their own discovered models — never the
        // built-in OpenAI catalog. Otherwise refreshing a custom provider populates
        // every known model instead of just that endpoint's own.
        const data = {
          provider,
          updatedAt: new Date().toISOString(),
          source: liveList.length > 0 ? 'custom-endpoint-live' : 'custom-endpoint-empty',
          imageModels: liveList,
        };
        imgModelsCacheMap.set(provider, { at: now, data });
        return res.json(data);
      }

      if (provider === 'agnes') {
        const map = new Map();
        OPENAI_IMAGE_MODELS.filter(m => String(m.id).startsWith('agnes-image')).forEach(m => map.set(m.id, m));
        const data = {
          provider: 'agnes',
          updatedAt: new Date().toISOString(),
          source: 'agnes-curated',
          note: 'Agnes AI · OpenAI-compatible gateway (uses IMAGE_API_KEY / IMAGE_API_BASE)',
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

  // 2. POST /api/check-model — lightweight per-provider/model connectivity & auth probe.
  // Kept intentionally cheap (no image generation): verifies credential presence and
  // contacts the provider's auth/model endpoint to report OK / auth-fail / no-cred.
  router.post('/check-model', async (req, res) => {
    const provider = String(req.body?.provider || req.query?.provider || 'auto').toLowerCase().trim();
    const model = String(req.body?.model || req.query?.model || '').trim();

    const allSettings = resolveUserCfg(req).getSettings();
    const providers = allSettings.providers || {};
    const imageGen = allSettings.imageGen || {};

    const base = (p, alt) => (p && p.baseUrl && String(p.baseUrl).trim()) || alt || '';
    const key = (p, alt) => {
      const v = p && (p.apiKey || p.apiToken) ? p.apiKey || p.apiToken : undefined;
      return v || process.env[alt] || '';
    };

    const probe = async (url, opts = {}) => {
      try {
        const r = await fetch(url, { signal: AbortSignal.timeout(8000), ...opts });
        return { status: r.status, ok: r.ok, body: (await r.text()).slice(0, 300) };
      } catch (e) {
        return { status: 0, ok: false, error: e.message };
      }
    };

    try {
      switch (provider) {
        case 'pollinations': {
          const r = await probe('https://image.pollinations.ai/models');
          return res.json({
            ok: true,
            provider,
            model,
            status: r.ok ? 'keyless' : 'keyless-unreachable',
            message: r.ok
              ? 'Keyless — no credentials required. Pollinations reachable.'
              : `Keyless — endpoint unreachable right now (${r.status || r.error}). May be rate-limited or down.`,
            detail: r.error ? r.error : `HTTP ${r.status}`,
          });
        }

        case 'cloudflare': {
          const cf = providers.cloudflare || {};
          const token = cf.apiToken || process.env.CF_API_TOKEN;
          const account = cf.accountId || process.env.CF_ACCOUNT_ID;
          if (!token || !account) {
            return res.json({ ok: false, provider, model, status: 'no-cred', message: 'Cloudflare API token & account ID are not configured (Settings → Cloudflare).' });
          }
          const r = await probe(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/ai/models/search?per_page=1`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (r.ok) return res.json({ ok: true, provider, model, status: 'ok', message: 'Cloudflare authenticated — token & account ID valid.', detail: `HTTP ${r.status}` });
          return res.json({ ok: false, provider, model, status: r.status === 401 ? 'auth' : 'error', message: r.status === 401 ? 'Cloudflare authentication failed (401) — token invalid or expired.' : `Cloudflare error (${r.status}).`, detail: r.body.slice(0, 160) });
        }

        case 'gemini': {
          const gm = providers.gemini || {};
          const apiKey = key(gm, 'GEMINI_API_KEY');
          if (!apiKey) {
            return res.json({ ok: false, provider, model, status: 'no-cred', message: 'Gemini API key is not configured (Settings → Gemini).' });
          }
          const apiBase = (gm.baseUrl && String(gm.baseUrl).trim()) || 'https://generativelanguage.googleapis.com/v1beta';
          const r = await probe(`${apiBase.replace(/\/$/, '')}/models?key=${encodeURIComponent(apiKey)}`);
          if (r.ok) return res.json({ ok: true, provider, model, status: 'ok', message: 'Gemini authenticated — API key valid.', detail: `HTTP ${r.status}` });
          if (r.status === 400 || r.status === 401) {
            return res.json({ ok: false, provider, model, status: 'auth', message: 'Gemini API key rejected (400/401) — key invalid or expired.', detail: r.body.slice(0, 160) });
          }
          return res.json({ ok: false, provider, model, status: 'error', message: `Gemini probe error (${r.status}).`, detail: r.body.slice(0, 160) });
        }

        case 'openai-compat':
        case 'custom': {
          const customSettings = providers.custom || {};
          const apiBase = base(imageGen, 'IMAGE_API_BASE') || base(customSettings, 'IMAGE_API_BASE') || '';
          const apiKey = key(imageGen, 'IMAGE_API_KEY') || key(customSettings, 'IMAGE_API_KEY');
          if (!apiBase) {
            return res.json({ ok: false, provider, model, status: 'no-cred', message: 'No custom/OpenAI-compatible base URL configured (Settings → Custom).' });
          }
          const r = await probe(`${apiBase.replace(/\/$/, '')}/v1/models`, {
            headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
          });
          if (r.ok) return res.json({ ok: true, provider, model, status: 'ok', message: apiKey ? 'OpenAI-compatible endpoint authenticated.' : 'OpenAI-compatible endpoint reachable (no key set).', detail: `HTTP ${r.status}` });
          if (r.status === 401 || r.status === 403) {
            return res.json({ ok: false, provider, model, status: 'auth', message: 'Endpoint returned 401/403 — API key missing, invalid, or not authorized.', detail: r.body.slice(0, 160) });
          }
          return res.json({ ok: false, provider, model, status: 'error', message: `Endpoint error (${r.status}).`, detail: (r.error || r.body).slice(0, 160) });
        }

        case 'huggingface': {
          const hf = key({ apiKey: process.env.HF_TOKEN }, 'HF_TOKEN') || process.env.HF_TOKEN;
          if (!hf) {
            return res.json({ ok: false, provider, model, status: 'no-cred', message: 'HuggingFace token (HF_TOKEN) is not configured.' });
          }
          const m = model || 'black-forest-labs/FLUX.1-dev';
          const r = await probe(`https://router.huggingface.co/hf-inference/models/${encodeURIComponent(m)}`, {
            headers: { Authorization: `Bearer ${hf}` },
          });
          if (r.ok) return res.json({ ok: true, provider, model: m, status: 'ok', message: 'HuggingFace authenticated — token valid.', detail: `HTTP ${r.status}` });
          return res.json({ ok: false, provider, model: m, status: r.status === 401 || r.status === 403 ? 'auth' : 'error', message: `HuggingFace ${r.status === 401 || r.status === 403 ? 'auth failed (401/403)' : `error (${r.status})`} — token invalid or model unavailable.`, detail: r.body.slice(0, 160) });
        }

        case 'mai':
        case 'ezmaker': {
          return res.json({ ok: true, provider, model, status: 'web', message: `${provider === 'mai' ? 'MAI' : 'EzMaker'} uses your signed-in browser session — not probeable headlessly. Validate by generating in the Studio.` });
        }

        default: {
          return res.json({ ok: false, provider, model, status: 'auto', message: 'Select a concrete provider to run a connectivity check (or use a model from the catalog).' });
        }
      }
    } catch (err) {
      res.status(500).json({ ok: false, provider, model, status: 'error', message: `Check failed: ${err.message}` });
    }
  });

  // Generate an image via the workspace generator (scripts/generate-image.mjs)
  router.post('/generate-image', async (req, res) => {
    const {
      prompt,
      provider,
      model,
      video,
      vmodel,
      width,
      height,
      apiBase,
      baseUrl,
      apiKey,
      steps,
      cfgScale,
      sampler,
      negativePrompt,
      format,
      seed,
      enhance,
      durationSeconds,
      resolution,
      fps,
      motionBucket,
    } = req.body || {};
    if (!prompt || !String(prompt).trim()) {
      return res.status(400).json({ error: 'prompt is required' });
    }
    try {
      const { spawn } = await import('node:child_process');
      const cwd = (toolRegistry && toolRegistry.workspaceRoot) || process.cwd();

      const allSettings = resolveUserCfg(req).getSettings();
      const settings = allSettings.providers || {};
      const cfSettings = settings.cloudflare || {};
      const geminiSettings = settings.gemini || {};
      const customSettings = settings.custom || {};
      const activeProvId = allSettings.activeProvider;
      const activeProv = settings[activeProvId] || {};
      const imageGen = allSettings.imageGen || {};
      const videoGen = allSettings.videoGen || {};

      const resolved = resolveMediaSelection({
        args: { provider, model, width, height },
        settings: allSettings,
        video: Boolean(video),
      });
      const effProvider = resolved.provider;
      const effModel = resolved.model;
      const effWidth = resolved.width;
      const effHeight = resolved.height;
      const effSeed = seed !== undefined && seed !== null && seed !== '' ? Number(seed) : imageGen.seed;

      // Microsoft MAI Image (Web): drive the signed-in harness browser.
      if (!video && String(effProvider).toLowerCase() === 'mai') {
        const maiModuleUrl = new URL('../lib/generateMaiWeb.js', import.meta.url).href;
        const { generateMaiViaBrowser } = await import(maiModuleUrl);
        const r = await generateMaiViaBrowser(getBrowserController(req?.scope?.dataDir, toolRegistry?.workspaceRoot), {
          prompt: String(prompt),
          width: effWidth,
          height: effHeight,
          seed: Number.isFinite(effSeed) && effSeed !== -1 ? effSeed : undefined,
          model: String(effModel || ''),
          outDir: path.join(cwd, 'generated-images'),
        });
        return res.json({
          ok: true,
          file: String(r.file || '').replace(/^(\.\.[/\\])+/, ''),
          abs: r.abs,
          provider: 'mai',
          model: r.model,
          kind: 'image',
          width: effWidth,
          height: effHeight,
          seed: effSeed,
          note: r.note,
        });
      }

      // Uncensored AI Image (Web): drive the signed-in harness browser.
      // The web app generates via internal.chatuncensored.ai, which is reachable
      // even when the api.uncensored.com host is filtered on this network.
      if (!video && String(effProvider).toLowerCase() === 'uncensored') {
        const uncModuleUrl = new URL('../lib/generateUncensoredWeb.js', import.meta.url).href;
        const { generateUncensoredViaBrowser } = await import(uncModuleUrl);
        const r = await generateUncensoredViaBrowser(
          getBrowserController(req?.scope?.dataDir, toolRegistry?.workspaceRoot),
          {
            prompt: String(prompt),
            width: effWidth,
            height: effHeight,
            seed: Number.isFinite(effSeed) && effSeed !== -1 ? effSeed : undefined,
            model: String(effModel || ''),
            outDir: path.join(cwd, 'generated-images'),
          },
        );
        return res.json({
          ok: true,
          file: String(r.file || '').replace(/^(\.\.[/\\\\])+/, ''),
          abs: r.abs,
          provider: 'uncensored',
          model: r.model,
          kind: 'image',
          width: effWidth,
          height: effHeight,
          seed: effSeed,
          note: r.note,
        });
      }

      // EzMaker AI Image (Web): drive the free, no-sign-up playground.
      if (!video && String(effProvider).toLowerCase() === 'ezmaker') {
        const ezModuleUrl = new URL('../lib/generateEzmakerWeb.js', import.meta.url).href;
        const { generateEzmakerViaBrowser } = await import(ezModuleUrl);
        const r = await generateEzmakerViaBrowser(
          getBrowserController(req?.scope?.dataDir, toolRegistry?.workspaceRoot),
          {
            prompt: String(prompt),
            width: effWidth,
            height: effHeight,
            seed: Number.isFinite(effSeed) && effSeed !== -1 ? effSeed : undefined,
            model: String(effModel || ''),
            outDir: path.join(cwd, 'generated-images'),
          },
        );
        return res.json({
          ok: true,
          file: String(r.file || '').replace(/^(\.\.[/\\])+/, ''),
          abs: r.abs,
          provider: 'ezmaker',
          model: r.model,
          kind: 'image',
          width: effWidth,
          height: effHeight,
          seed: effSeed,
          note: r.note,
        });
      }

      const args = [path.join(ROOT_DIR, 'scripts', 'generate-image.mjs'), '--prompt', String(prompt).slice(0, 4000)];
      if (video) args.push('--video');

      if (effProvider) args.push('--provider', String(effProvider));
      if (effModel) args.push('--model', String(effModel));
      if (vmodel || (video && effProvider)) args.push('--vmodel', String(vmodel || effProvider));
      if (effWidth) args.push('--width', String(effWidth));
      if (effHeight) args.push('--height', String(effHeight));
      if (enhance === false) args.push('--enhance', 'false');

      if (video) {
        const effDur = durationSeconds || videoGen.durationSeconds;
        const effRes = resolution || videoGen.resolution;
        const effFps = fps || videoGen.fps;
        const effMotion = motionBucket || videoGen.motionBucket;
        const effNeg = negativePrompt !== undefined ? negativePrompt : videoGen.negativePrompt;
        if (effDur) args.push('--duration', String(effDur));
        if (effRes) args.push('--resolution', String(effRes));
        if (effFps) args.push('--fps', String(effFps));
        if (effMotion) args.push('--motionBucket', String(effMotion));
        if (effNeg) args.push('--negativePrompt', String(effNeg));
      } else {
        const effSteps = steps || imageGen.steps;
        const effCfg = cfgScale || imageGen.cfgScale;
        const effSampler = sampler || imageGen.sampler;
        const effNeg = negativePrompt !== undefined ? negativePrompt : imageGen.negativePrompt;
        const effFmt = format || imageGen.format;
        if (effSteps) args.push('--steps', String(effSteps));
        if (effCfg) args.push('--cfgScale', String(effCfg));
        if (effSampler && effSampler !== 'auto') args.push('--sampler', String(effSampler));
        if (effNeg) args.push('--negativePrompt', String(effNeg));
        if (effFmt) args.push('--format', String(effFmt));
        if (Number.isFinite(effSeed) && effSeed !== -1) args.push('--seed', String(effSeed));
      }

      const childEnv = { ...process.env };
      if (cfSettings.apiToken) childEnv.CF_API_TOKEN = cfSettings.apiToken;
      if (cfSettings.accountId) childEnv.CF_ACCOUNT_ID = cfSettings.accountId;
      if (geminiSettings.apiKey) childEnv.GEMINI_API_KEY = geminiSettings.apiKey;

      // Support OpenAI-compatible & custom image endpoints. Prefer a real
      // credential; never forward keyless/redaction placeholders as a Bearer key.
      // For gateways the verified environment/.env credential takes precedence so a
      // stale key saved in Settings cannot cause auth failures.
      const envImageBase = process.env.IMAGE_API_BASE || dotEnvValue('IMAGE_API_BASE');
      const envImageKey = process.env.IMAGE_API_KEY || dotEnvValue('AGNES_API_KEY') || dotEnvValue('IMAGE_API_KEY');
      const resolvedBaseUrl =
        cleanSecret(apiBase) ||
        cleanSecret(baseUrl) ||
        cleanSecret(imageGen.apiBase) ||
        cleanSecret(activeProv.baseUrl) ||
        cleanSecret(customSettings.baseUrl) ||
        envImageBase ||
        '';
      const resolvedApiKey =
        cleanSecret(apiKey) ||
        cleanSecret(envImageKey) ||
        cleanSecret(imageGen.apiKey) ||
        cleanSecret(activeProv.apiKey) ||
        cleanSecret(customSettings.apiKey) ||
        '';
      if (resolvedBaseUrl) childEnv.IMAGE_API_BASE = resolvedBaseUrl;
      if (resolvedApiKey) childEnv.IMAGE_API_KEY = resolvedApiKey;
      if (imageGen.customHeaders) {
        childEnv.IMAGE_CUSTOM_HEADERS =
          typeof imageGen.customHeaders === 'object' ? JSON.stringify(imageGen.customHeaders) : imageGen.customHeaders;
      }

      // Video credentials
      const envVideoBase = process.env.VIDEO_API_BASE || dotEnvValue('VIDEO_API_BASE');
      const envVideoKey = process.env.VIDEO_API_KEY || dotEnvValue('AGNES_API_KEY') || dotEnvValue('VIDEO_API_KEY');
      const resolvedVideoBaseUrl =
        cleanSecret(apiBase) ||
        cleanSecret(baseUrl) ||
        cleanSecret(videoGen.apiBase) ||
        cleanSecret(customSettings.baseUrl) ||
        envVideoBase ||
        '';
      const resolvedVideoApiKey =
        cleanSecret(apiKey) ||
        cleanSecret(envVideoKey) ||
        cleanSecret(videoGen.apiKey) ||
        cleanSecret(customSettings.apiKey) ||
        '';
      if (resolvedVideoBaseUrl) childEnv.VIDEO_API_BASE = resolvedVideoBaseUrl;
      if (resolvedVideoApiKey) childEnv.VIDEO_API_KEY = resolvedVideoApiKey;
      if (videoGen.customHeaders) {
        childEnv.VIDEO_CUSTOM_HEADERS =
          typeof videoGen.customHeaders === 'object' ? JSON.stringify(videoGen.customHeaders) : videoGen.customHeaders;
      }
      if (apiKey || videoGen.apiKey || process.env.FAL_KEY) childEnv.FAL_KEY = apiKey || videoGen.apiKey || process.env.FAL_KEY;
      if (apiKey || imageGen.hfToken || process.env.HF_TOKEN) childEnv.HF_TOKEN = apiKey || imageGen.hfToken || process.env.HF_TOKEN;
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
          seed: parsed.seed,
          width: parsed.width,
          height: parsed.height,
          format: parsed.format,
          note: parsed.note,
        });
      }
      res.status(500).json({ error: out.slice(0, 300) });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── Per-model connectivity probe (lightweight — no full generation) ──────
  // Validates the config/auth/route for a provider+model so the Studio can show
  // a quick "Check" result next to the model dropdown without spending a render.
  const MODEL_PROVIDER_MAP = new Map([
    // Pollinations (keyless)
    ['flux', 'pollinations'], ['flux-realism', 'pollinations'], ['flux-anime', 'pollinations'],
    ['flux-3d', 'pollinations'], ['flux-pro', 'pollinations'], ['turbo', 'pollinations'],
    ['any-dark', 'pollinations'], ['sana', 'pollinations'],
    // Cloudflare Workers AI
    ['flux-2-dev', 'cloudflare'], ['flux-1-schnell', 'cloudflare'], ['flux-2-klein-4b', 'cloudflare'],
    ['flux-2-klein-9b', 'cloudflare'], ['sdxl-lightning', 'cloudflare'], ['dreamshaper-8-lcm', 'cloudflare'],
    // Gemini / Imagen
    ['gemini-2.5-flash-image', 'gemini'], ['imagen-3.0-generate-002', 'gemini'],
    ['imagen-3.0-fast-generate-001', 'gemini'], ['imagen-3.0-capability-001', 'gemini'],
    // OpenAI-compatible gateway
    ['dall-e-3', 'openai-compat'], ['dall-e-2', 'openai-compat'], ['agnes-image-2.5-flash', 'openai-compat'],
    ['agnes-image-2.1-flash', 'openai-compat'], ['agnes-image-2.0-flash', 'openai-compat'],
    ['agnes-video-2.5-flash', 'openai-compat'], ['agnes-video-2.5', 'openai-compat'],
    // HuggingFace
    ['black-forest-labs/FLUX.1-dev', 'huggingface'], ['black-forest-labs/FLUX.1-schnell', 'huggingface'],
    ['stabilityai/stable-diffusion-xl-base-1.0', 'huggingface'],
    ['stabilityai/stable-diffusion-3.5-large', 'huggingface'],
    ['ByteDance/SDXL-Lightning', 'huggingface'], ['runwayml/stable-diffusion-v1-5', 'huggingface'],
    // MAI / EzMaker web
    ['microsoft/mai-image-2.7', 'mai'], ['microsoft/mai-image-2.7-flash', 'mai'],
    ['microsoft/mai-image-2.6', 'mai'], ['microsoft/mai-image-2.5', 'mai'],
    ['ezmaker/default', 'ezmaker'], ['ezmaker/photorealistic', 'ezmaker'],
    ['ezmaker/anime', 'ezmaker'], ['ezmaker/3d', 'ezmaker'], ['ezmaker/cyberpunk', 'ezmaker'],
  ]);

  function normalizeProvider(reqProvider, model, settings) {
    if (reqProvider && reqProvider !== 'auto' && reqProvider !== '') return String(reqProvider).toLowerCase();
    const mapped = MODEL_PROVIDER_MAP.get(String(model || ''));
    if (mapped) return mapped;
    const prov = settings.providers || {};
    if (prov.gemini?.apiKey) return 'gemini';
    if (prov.cloudflare?.apiToken && prov.cloudflare?.accountId) return 'cloudflare';
    if (prov.openai?.apiKey || process.env.IMAGE_API_KEY) return 'openai-compat';
    return 'pollinations';
  }

  router.post('/check-model', async (req, res) => {
    const { provider: reqProvider, model } = req.body || {};
    try {
      const settings = resolveUserCfg(req).getSettings();
      const prov = settings.providers || {};
      const provider = normalizeProvider(reqProvider, model, settings);

      // Browser-driven web providers — can't probe headlessly.
      if (provider === 'mai' || provider === 'ezmaker') {
        const note = provider === 'mai' ? 'MAI Image (web) drives your signed-in Microsoft browser session' : 'EzMaker (web) is free & keyless, driven via browser';
        return res.json({ ok: true, provider, model: model || '', status: 'browser', message: `${note} — connectivity is confirmed at render time.` });
      }

      const timeout = ms => AbortSignal.timeout(ms);

      // Pollinations — keyless. Probe with a tiny image request.
      if (provider === 'pollinations') {
        const url = `https://image.pollinations.ai/prompt/${encodeURIComponent('connectivity probe')}?width=32&height=32&nologo=true&seed=1&enhance=false`;
        try {
          const resp = await fetch(url, { method: 'GET', signal: timeout(10000) });
          if (resp.ok) return res.json({ ok: true, provider, model: model || 'flux', status: 'ok', message: 'Pollinations reachable (keyless, 100% free).' });
          if (resp.status === 402) return res.json({ ok: false, provider, model, status: 'ratelimited', message: 'Pollinations is rate-limiting this IP right now (HTTP 402). Wait ~30s and retry.' });
          if (resp.status === 503) return res.json({ ok: false, provider, model, status: 'unavailable', message: 'Pollinations upstream unavailable (HTTP 503). Try again shortly.' });
          return res.json({ ok: false, provider, model, status: 'unavailable', message: `Pollinations responded HTTP ${resp.status}.` });
        } catch (e) {
          return res.json({ ok: false, provider, model, status: 'unreachable', message: `Pollinations unreachable: ${e.name === 'TimeoutError' ? 'timeout' : e.message}` });
        }
      }

      // Cloudflare — validate token + account via the models catalog endpoint.
      if (provider === 'cloudflare') {
        const token = prov.cloudflare?.apiToken;
        const acct = prov.cloudflare?.accountId;
        if (!token || !acct) return res.json({ ok: false, provider, model, status: 'misconfig', message: 'Cloudflare API token & account ID are not configured (Settings → Cloudflare).' });
        try {
          const resp = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(acct)}/ai/models/search?per_page=1`, {
            headers: { Authorization: `Bearer ${token}` }, signal: timeout(10000),
          });
          if (resp.status === 401) return res.json({ ok: false, provider, model, status: 'auth', message: 'Cloudflare token rejected (HTTP 401). Refresh the API token in Settings.' });
          if (!resp.ok) return res.json({ ok: false, provider, model, status: 'error', message: `Cloudflare HTTP ${resp.status}.` });
          return res.json({ ok: true, provider, model, status: 'ok', message: 'Cloudflare token & account are valid (Workers AI reachable).' });
        } catch (e) {
          return res.json({ ok: false, provider, model, status: 'unreachable', message: `Cloudflare unreachable: ${e.name === 'TimeoutError' ? 'timeout' : e.message}` });
        }
      }

      // Gemini / Imagen — validate the API key via the models list endpoint.
      if (provider === 'gemini') {
        const key = prov.gemini?.apiKey;
        if (!key) return res.json({ ok: false, provider, model, status: 'misconfig', message: 'Gemini API key is not configured (Settings → Gemini).' });
        const base = prov.gemini?.baseUrl || 'https://generativelanguage.googleapis.com/v1beta';
        try {
          const resp = await fetch(`${base.replace(/\/$/, '')}/models?key=${encodeURIComponent(key)}`, { signal: timeout(10000) });
          if (resp.status === 400 || resp.status === 403 || resp.status === 401) {
            return res.json({ ok: false, provider, model, status: 'auth', message: 'Gemini API key rejected ("API key not valid"). Refresh it in Google AI Studio.' });
          }
          if (!resp.ok) return res.json({ ok: false, provider, model, status: 'error', message: `Gemini HTTP ${resp.status}.` });
          const list = await resp.json().catch(() => ({}));
          const hasImage = Array.isArray(list?.models) && list.models.some(m => /image|imagen/i.test(m.name || ''));
          return res.json({ ok: true, provider, model, status: 'ok', message: hasImage ? 'Gemini key valid & image models available.' : 'Gemini key valid.' });
        } catch (e) {
          return res.json({ ok: false, provider, model, status: 'unreachable', message: `Gemini unreachable: ${e.name === 'TimeoutError' ? 'timeout' : e.message}` });
        }
      }

      // OpenAI-compatible gateway.
      if (provider === 'openai-compat') {
        const base = prov.openai?.baseUrl || prov.custom?.baseUrl || process.env.IMAGE_API_BASE;
        const key = prov.openai?.apiKey || prov.custom?.apiKey || process.env.IMAGE_API_KEY;
        if (!base) return res.json({ ok: false, provider, model, status: 'misconfig', message: 'No OpenAI-compatible base URL configured (Settings → OpenAI / Custom).' });
        if (!key) return res.json({ ok: false, provider, model, status: 'misconfig', message: 'OpenAI-compatible base URL set but no API key configured.' });
        try {
          const resp = await fetch(`${base.replace(/\/$/, '')}/models`, { headers: { Authorization: `Bearer ${key}` }, signal: timeout(10000) });
          if (resp.status === 401) return res.json({ ok: false, provider, model, status: 'auth', message: 'Gateway rejected the key (HTTP 401).' });
          if (!resp.ok) return res.json({ ok: false, provider, model, status: 'error', message: `Gateway HTTP ${resp.status}.` });
          return res.json({ ok: true, provider, model, status: 'ok', message: 'OpenAI-compatible gateway reachable with valid key.' });
        } catch (e) {
          return res.json({ ok: false, provider, model, status: 'unreachable', message: `Gateway unreachable: ${e.name === 'TimeoutError' ? 'timeout' : e.message}` });
        }
      }

      // HuggingFace.
      if (provider === 'huggingface') {
        const token = process.env.HF_TOKEN || prov.huggingface?.apiToken;
        if (!token) return res.json({ ok: false, provider, model, status: 'misconfig', message: 'HuggingFace token (HF_TOKEN) is not configured.' });
        try {
          const resp = await fetch('https://router.huggingface.co/hf-inference/models', { headers: { Authorization: `Bearer ${token}` }, signal: timeout(10000) });
          if (resp.status === 401) return res.json({ ok: false, provider, model, status: 'auth', message: 'HuggingFace token rejected (HTTP 401).' });
          if (!resp.ok) return res.json({ ok: false, provider, model, status: 'error', message: `HuggingFace HTTP ${resp.status}.` });
          return res.json({ ok: true, provider, model, status: 'ok', message: 'HuggingFace token valid.' });
        } catch (e) {
          return res.json({ ok: false, provider, model, status: 'unreachable', message: `HuggingFace unreachable: ${e.name === 'TimeoutError' ? 'timeout' : e.message}` });
        }
      }

      // Unknown / custom provider.
      return res.json({ ok: false, provider, model, status: 'unknown', message: `Provider "${provider}" has no lightweight probe; run a test generation instead.` });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Dedicated video generation endpoint
  router.post('/generate-video', async (req, res) => {
    const {
      prompt,
      provider,
      model,
      vmodel,
      durationSeconds,
      resolution,
      fps,
      motionBucket,
      negativePrompt,
      width,
      height,
      seed,
      apiBase,
      baseUrl,
      apiKey,
    } = req.body || {};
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
      const effModel = model || videoGen.model || '';
      if (effProvider) args.push('--provider', String(effProvider));
      if (effModel) args.push('--model', String(effModel));
      if (vmodel || effProvider) args.push('--vmodel', String(vmodel || effProvider));
      if (width) args.push('--width', String(width));
      if (height) args.push('--height', String(height));
      if (seed !== undefined && seed !== null && seed !== '' && Number(seed) !== -1) {
        args.push('--seed', String(seed));
      }

      const effDur = durationSeconds || videoGen.durationSeconds;
      const effRes = resolution || videoGen.resolution;
      const effFps = fps || videoGen.fps;
      const effMotion = motionBucket || videoGen.motionBucket;
      const effNeg = negativePrompt !== undefined ? negativePrompt : videoGen.negativePrompt;
      if (effDur) args.push('--duration', String(effDur));
      if (effRes) args.push('--resolution', String(effRes));
      if (effFps) args.push('--fps', String(effFps));
      if (effMotion) args.push('--motionBucket', String(effMotion));
      if (effNeg) args.push('--negativePrompt', String(effNeg));

      const childEnv = { ...process.env };
      if (cfSettings.apiToken) childEnv.CF_API_TOKEN = cfSettings.apiToken;
      if (cfSettings.accountId) childEnv.CF_ACCOUNT_ID = cfSettings.accountId;
      if (geminiSettings.apiKey) childEnv.GEMINI_API_KEY = geminiSettings.apiKey;

      const envVideoBase = process.env.VIDEO_API_BASE || dotEnvValue('VIDEO_API_BASE');
      const envVideoKey = process.env.VIDEO_API_KEY || dotEnvValue('AGNES_API_KEY') || dotEnvValue('VIDEO_API_KEY');
      const resolvedVideoBaseUrl =
        cleanSecret(apiBase) ||
        cleanSecret(baseUrl) ||
        cleanSecret(videoGen.apiBase) ||
        cleanSecret(customSettings.baseUrl) ||
        envVideoBase ||
        '';
      const resolvedVideoApiKey =
        cleanSecret(apiKey) ||
        cleanSecret(envVideoKey) ||
        cleanSecret(videoGen.apiKey) ||
        cleanSecret(customSettings.apiKey) ||
        '';
      if (resolvedVideoBaseUrl) childEnv.VIDEO_API_BASE = resolvedVideoBaseUrl;
      if (resolvedVideoApiKey) childEnv.VIDEO_API_KEY = resolvedVideoApiKey;
      if (videoGen.customHeaders) {
        childEnv.VIDEO_CUSTOM_HEADERS =
          typeof videoGen.customHeaders === 'object' ? JSON.stringify(videoGen.customHeaders) : videoGen.customHeaders;
      }
      if (apiKey || videoGen.apiKey || process.env.FAL_KEY) childEnv.FAL_KEY = apiKey || videoGen.apiKey || process.env.FAL_KEY;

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
          seed: parsed.seed,
          width: parsed.width,
          height: parsed.height,
          format: parsed.format,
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
    const provCfg = allSettings.providers?.[provider] || {};
    const baseUrl =
      req.query.baseUrl ||
      req.body?.baseUrl ||
      videoGen.apiBase ||
      provCfg.baseUrl ||
      allSettings.providers?.custom?.baseUrl ||
      '';
    const apiKey =
      req.query.apiKey ||
      req.body?.apiKey ||
      videoGen.apiKey ||
      provCfg.apiKey ||
      allSettings.providers?.custom?.apiKey ||
      '';
    const customHeaders =
      req.query.customHeaders || req.body?.customHeaders || videoGen.customHeaders || provCfg.customHeaders || '';

    let liveModels = [];
    if (isCustomProviderId(provider, allSettings) && baseUrl) {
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

    if (provider === 'uncensored') {
      // Uncensored is an OpenAI-compatible gateway, but its video catalog is a
      // curated static list (VIDEO_MODELS.uncensored), not discovered at runtime.
      // Serve it directly so the discovery endpoint doesn't attempt a live
      // fetch against an empty baseUrl and return nothing.
      return res.json({
        provider: 'uncensored',
        updatedAt: new Date().toISOString(),
        source: 'uncensored-curated',
        videoModels: VIDEO_MODELS.uncensored || [],
      });
    }

    let videoModels;
    let source = `${provider}-catalog`;
    if (isCustomProviderId(provider, allSettings)) {
      // Custom endpoints show only their own discovered models — never the full
      // built-in video catalog (VIDEO_MODELS.auto).
      videoModels = liveModels;
      source = liveModels.length > 0 ? 'custom-video-live' : 'custom-video-empty';
    } else {
      const map = new Map();
      (VIDEO_MODELS[provider] || VIDEO_MODELS.auto).forEach(m => map.set(m.id, m));
      liveModels.forEach(m => map.set(m.id, m));
      videoModels = Array.from(map.values());
    }

    return res.json({
      provider,
      updatedAt: new Date().toISOString(),
      source,
      videoModels,
    });
  });

  router.all('/audio-models', async (req, res) => {
    const type = (req.query.type || req.body?.type || 'tts').toLowerCase().trim();
    const provider = (req.query.provider || req.body?.provider || (type === 'stt' ? 'browser' : 'browser'))
      .toLowerCase()
      .trim();
    const allSettings = resolveUserCfg(req).getSettings();
    const audGen = allSettings.audioGen || {};
    const provCfg = allSettings.providers?.[provider] || {};
    const baseUrl =
      req.query.baseUrl ||
      req.body?.baseUrl ||
      (type === 'stt' ? audGen.sttApiBase : audGen.apiBase) ||
      audGen.apiBase ||
      provCfg.baseUrl ||
      allSettings.providers?.custom?.baseUrl ||
      '';
    const apiKey =
      req.query.apiKey ||
      req.body?.apiKey ||
      (type === 'stt' ? audGen.sttApiKey : audGen.apiKey) ||
      audGen.apiKey ||
      provCfg.apiKey ||
      allSettings.providers?.custom?.apiKey ||
      '';
    const customHeaders =
      req.query.customHeaders || req.body?.customHeaders || audGen.customHeaders || provCfg.customHeaders || '';

    let liveModels = [];
    if (isCustomProviderId(provider, allSettings) && baseUrl) {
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

    let audioModels;
    let source = `${provider}-catalog`;
    if (isCustomProviderId(provider, allSettings)) {
      // Custom endpoints show only their own discovered models — never the full
      // built-in browser/TTS catalog.
      audioModels = liveModels;
      source = liveModels.length > 0 ? `custom-${type}-live` : `custom-${type}-empty`;
    } else {
      const baseList =
        type === 'stt' ? sttCatalog[provider] || sttCatalog.browser : ttsCatalog[provider] || ttsCatalog.browser;
      const map = new Map();
      baseList.forEach(m => map.set(m.id, m));
      liveModels.forEach(m => map.set(m.id, m));
      audioModels = Array.from(map.values());
    }

    return res.json({
      type,
      provider,
      updatedAt: new Date().toISOString(),
      source,
      audioModels,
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

  // Media Studio: AI Prompt Refinement using the configured LLM provider (with heuristic fallback)
  router.post('/studio/refine-prompt', async (req, res) => {
    const body = req.body || {};
    const currentPrompt = String(body.currentPrompt || '').trim();
    const subject = String(body.subject || '').trim();
    if (!currentPrompt && !subject) {
      return res.status(400).json({ ok: false, error: 'currentPrompt or subject is required' });
    }

    const mediaType = String(body.mediaType || 'image');
    const style = String(body.style || 'photorealistic');
    const quality = String(body.quality || 'professional');
    const targetModel = String(body.targetModel || 'auto');
    const instruction = String(body.instruction || '').trim();
    const cameraTelemetry = String(body.cameraTelemetry || '').trim();
    const lightingTelemetry = String(body.lightingTelemetry || '').trim();
    const materialTelemetry = String(body.materialTelemetry || '').trim();

    const buildHeuristic = () => {
      const base = currentPrompt || subject;
      const clean = base.replace(/^\[[A-Z0-9 _-]+\]\s*/i, '').trim();
      const cameraBit = cameraTelemetry ? `, ${cameraTelemetry}` : '';
      const lightingBit = lightingTelemetry ? `, ${lightingTelemetry}` : '';
      const materialBit = materialTelemetry ? `, ${materialTelemetry}` : '';
      const sensory =
        mediaType === 'video'
          ? 'smooth cinematic camera movement, temporal coherence, fluid motion, natural physics, 24fps film cadence'
          : 'intricate micro-textures, physically accurate global illumination, crisp depth of field, color-graded';
      return {
        refinedPrompt: `${clean}${cameraBit}${lightingBit}${materialBit}, ${sensory}`.replace(/,\s*,/g, ', ').trim(),
        negativePrompt:
          mediaType === 'video'
            ? 'flickering, jitter, temporal artifacts, morphing limbs, watermark, text, blurry'
            : 'blurry, low resolution, jpeg artifacts, deformed anatomy, oversaturated, watermark, signature, cropped',
        tips: 'Enhanced with spatial camera, lighting, and surface physics cues.',
        source: 'heuristic',
      };
    };

    try {
      const allSettings = resolveUserCfg(req).getSettings();
      const provId = allSettings.activeProvider || 'harness';
      const pConfig = allSettings.providers?.[provId] || allSettings.providers?.harness || { id: 'harness' };
      const adaptive = allSettings.adaptiveMediaRouting || {};
      const model = (adaptive.fastRouterModel || '').trim() || pConfig.defaultModel || 'kilo-auto/free';
      const providerInstance =
        pConfig.id === 'harness' ? new HarnessKeylessProvider() : getProviderInstance(pConfig.type);

      const sys = [
        'You are an expert Cinematographer, 3D Art Director, and Generative Media Prompt Engineer.',
        'Transform the user scene specification and 3D viewport telemetry into a vivid, coherent, production-ready generation prompt.',
        'Return ONLY valid JSON with keys: "refinedPrompt" (string), "negativePrompt" (string), "tips" (short string).',
        'Do not wrap with commentary outside JSON. Keep refinedPrompt concrete, visual, and tailored to the target model dialect.',
      ].join(' ');

      const userMsg = JSON.stringify({
        mediaType,
        targetModel,
        style,
        quality,
        subject,
        details: body.details || '',
        mood: body.mood || '',
        environment: body.environment || '',
        additionalElements: body.additionalElements || '',
        composition: body.composition || '',
        cameraTelemetry,
        lightingTelemetry,
        materialTelemetry,
        currentPrompt,
        instruction: instruction || 'Elevate visual storytelling, light falloff, lens optics, and material realism.',
      });

      let fullText = '';
      await Promise.race([
        providerInstance.streamChat(
          {
            config: pConfig,
            systemPrompt: sys,
            messages: [{ role: 'user', content: userMsg }],
            tools: [],
            options: { model, maxTokens: 600, temperature: 0.5 },
          },
          evt => {
            if (evt.type === 'text') fullText += evt.delta;
          },
        ),
        new Promise((_, reject) => setTimeout(() => reject(new Error('LLM refine timeout')), 15000)),
      ]);

      const cleaned = fullText
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      let parsed = null;
      try {
        parsed = JSON.parse(cleaned);
      } catch {
        const match = cleaned.match(/\{[\s\S]*\}/);
        if (match) {
          try {
            parsed = JSON.parse(match[0]);
          } catch {}
        }
      }

      if (parsed && typeof parsed.refinedPrompt === 'string' && parsed.refinedPrompt.trim()) {
        return res.json({
          ok: true,
          refinedPrompt: parsed.refinedPrompt.trim(),
          negativePrompt: typeof parsed.negativePrompt === 'string' ? parsed.negativePrompt.trim() : '',
          tips: typeof parsed.tips === 'string' ? parsed.tips.trim() : 'Refined by AI Art Director',
          model,
          source: 'llm',
        });
      }

      if (cleaned && cleaned.length > 20 && !cleaned.startsWith('{')) {
        return res.json({
          ok: true,
          refinedPrompt: cleaned,
          negativePrompt: buildHeuristic().negativePrompt,
          tips: 'Refined by AI Art Director',
          model,
          source: 'llm',
        });
      }

      return res.json({ ok: true, ...buildHeuristic() });
    } catch {
      return res.json({ ok: true, ...buildHeuristic() });
    }
  });

  // Media Studio: Analyze a raw prompt via LLM and map it into structured
  // subject, details, environment, 3D objects, camera, material, and lighting.
  router.post('/studio/analyze-prompt', async (req, res) => {
    const rawPrompt = String(req.body?.prompt || '').trim();
    if (!rawPrompt) {
      return res.status(400).json({ ok: false, error: 'prompt is required' });
    }

    const clampNum = (v, lo, hi, fb) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fb;
    };
    const VALID_STYLES = new Set([
      'photorealistic',
      'realistic',
      'cinematic',
      'filmic',
      'artistic',
      'minimalist',
      'dramatic',
      'vintage',
      'retro',
      'cyberpunk',
      'fantasy',
      'isometric-3d',
      '3d',
      'editorial',
      'illustration',
      'graphic',
      'anime',
      'abstract',
    ]);
    const VALID_MOODS = new Set([
      'confident',
      'mysterious',
      'joyful',
      'dramatic',
      'peaceful',
      'elegant',
      'futuristic',
      'melancholic',
    ]);
    const VALID_QUALITY = new Set(['draft', 'standard', 'professional', 'masterpiece']);
    const VALID_COMP = new Set(['rule-of-thirds', 'centered', 'golden-ratio', 'leading-lines', 'symmetrical']);
    const VALID_SHAPES = new Set([
      'personality',
      'sphere',
      'cube',
      'cylinder',
      'cone',
      'torus',
      'pyramid',
      'arch',
      'plane',
    ]);
    const VALID_ASPECTS = new Set(['1:1', '16:9', '9:16', '4:3', '3:4', '21:9']);
    const VALID_LIGHTS = new Set([
      'three-point',
      'studio',
      'dramatic',
      'natural',
      'rim',
      'golden-hour',
      'cyberpunk',
      'softbox',
    ]);

    const buildHeuristicAnalysis = text => {
      const low = text.toLowerCase();
      const clauses = text
        .split(/[,.;]+/)
        .map(s => s.trim())
        .filter(Boolean);

      const style = /cyberpunk|neon|synthwave|futuristic/.test(low)
        ? 'cyberpunk'
        : /anime|manga|cel[- ]shaded/.test(low)
          ? 'anime'
          : /isometric|3d render|octane|blender/.test(low)
            ? 'isometric-3d'
            : /fantasy|magic|arcane|dragon|elf/.test(low)
              ? 'fantasy'
              : /vintage|retro|kodak|analog|1970|1980/.test(low)
                ? 'vintage'
                : /editorial|vogue|fashion/.test(low)
                  ? 'editorial'
                  : /minimal|clean/.test(low)
                    ? 'minimalist'
                    : /chiaroscuro|noir|dramatic/.test(low)
                      ? 'dramatic'
                      : /cinematic|film still|anamorphic/.test(low)
                        ? 'cinematic'
                        : /oil painting|watercolor|painterly/.test(low)
                          ? 'artistic'
                          : 'photorealistic';

      const mood = /myster|fog|mist|shadow|dark/.test(low)
        ? 'mysterious'
        : /cyber|futur|neon|sci-fi/.test(low)
          ? 'futuristic'
          : /peace|serene|calm|tranquil/.test(low)
            ? 'peaceful'
            : /joy|happy|bright|sunny/.test(low)
              ? 'joyful'
              : /eleg|luxur|sleek|refined/.test(low)
                ? 'elegant'
                : /melanchol|lonely|rain/.test(low)
                  ? 'melancholic'
                  : /dramat|intense|epic/.test(low)
                    ? 'dramatic'
                    : 'confident';

      const lightingPreset = /cyber|neon/.test(low)
        ? 'cyberpunk'
        : /golden hour|sunset|sunrise|amber/.test(low)
          ? 'golden-hour'
          : /rim light|backlit|silhouette/.test(low)
            ? 'rim'
            : /chiaroscuro|dramatic|noir|hard shadow/.test(low)
              ? 'dramatic'
              : /outdoor|sunlight|daylight|forest|mountain|beach/.test(low)
                ? 'natural'
                : /softbox|product/.test(low)
                  ? 'softbox'
                  : /studio/.test(low)
                    ? 'studio'
                    : 'three-point';

      const focalMatch = low.match(/(\d{2,3})\s*mm/);
      let focalLength = focalMatch ? clampNum(focalMatch[1], 12, 200, 50) : 50;
      let camPos = [7.5, 4.2, 7.5];
      let camTarget = [0, 0.4, 0];
      if (/low[- ]angle|worm|hero shot|looking up/.test(low)) {
        camPos = [3.5, -0.6, 6.8];
        camTarget = [0, 1.0, 0];
        if (!focalMatch) focalLength = 35;
      } else if (/overhead|top[- ]down|bird|flat[- ]lay/.test(low)) {
        camPos = [0.1, 10.5, 1.2];
        camTarget = [0, 0, 0];
      } else if (/macro|close[- ]up|portrait/.test(low)) {
        camPos = [2.8, 1.6, 3.8];
        if (!focalMatch) focalLength = 85;
      } else if (/wide|panoram|landscape|establishing/.test(low)) {
        camPos = [10.5, 5.5, 10.5];
        if (!focalMatch) focalLength = 24;
      }

      const aspectMatch = low.match(/--ar\s*(\d+:\d+)|\b(16:9|9:16|4:3|3:4|21:9|1:1)\b/);
      const rawAr = aspectMatch ? aspectMatch[1] || aspectMatch[2] : '1:1';
      const aspectRatio = VALID_ASPECTS.has(rawAr) ? rawAr : '1:1';

      const metalness = /chrome|gold|silver|steel|titanium|brass|copper|metallic/.test(low)
        ? 0.9
        : /glass|crystal|obsidian|water/.test(low)
          ? 0.35
          : /matte|clay|ceramic|stone|wood|fabric/.test(low)
            ? 0.08
            : 0.45;
      const roughness = /polished|chrome|mirror|glossy|wet|glass/.test(low)
        ? 0.1
        : /brushed|satin/.test(low)
          ? 0.28
          : /matte|stone|concrete|clay|wood|sand/.test(low)
            ? 0.82
            : 0.35;
      const emissive = /glow|neon|emissive|luminous|laser|hologram/.test(low);
      const color = /gold|amber|brass/.test(low)
        ? '#f59e0b'
        : /cyan|teal|aqua/.test(low)
          ? '#22d3ee'
          : /crimson|red|ruby/.test(low)
            ? '#ef4444'
            : /emerald|green|jade/.test(low)
              ? '#10b981'
              : /obsidian|black|onyx|dark/.test(low)
                ? '#334155'
                : '#e2e8f0';

      const isPersonality =
        /\b(person|woman|man|girl|boy|portrait|model|character|athlete|hero|warrior|fashion|face|headshot|lady|gentleman|couple|cyberpunk girl|samurai|cosplay|singer|actor|actress|queen|king|knight|traveler|traveller|explorer|human|figure|protagonist|dancer|chef|artist)\b/i.test(
          low,
        );
      let focusType = 'personality';
      let focusName = 'Main Personality';
      let focusPos = [0, 0.4, 0];
      let focusScale = [1.0, 1.0, 1.0];

      if (!isPersonality) {
        if (/\b(bottle|cup|mug|wristwatch|watch|perfume|flacon|flask|jar|lipstick|sneaker|shoe|product|canister|goblet)\b/.test(low)) {
          focusType = 'cylinder';
          focusName = 'Focus Product';
          focusPos = [0, 0.5, 0];
          focusScale = [0.95, 1.35, 0.95];
        } else if (/\b(ring|halo|donut|wheel|wreath|bracelet)\b/.test(low)) {
          focusType = 'torus';
          focusName = 'Focus Subject';
          focusPos = [0, 0.8, 0];
          focusScale = [1.3, 1.3, 1.3];
        } else if (/\b(crystal|mountain|peak|pyramid|prism)\b/.test(low)) {
          focusType = 'pyramid';
          focusName = 'Focus Subject';
          focusPos = [0, 0.7, 0];
          focusScale = [1.2, 1.6, 1.2];
        } else if (/\b(building|architecture|interior|room|box|cube|monolith|logo|poster|card|phone)\b/.test(low)) {
          focusType = 'cube';
          focusName = 'Focus Subject';
          focusPos = [0, 0.5, 0];
          focusScale = [1.2, 1.3, 1.0];
        } else if (/\b(sphere|orb|planet|moon|helmet|ball|apple)\b/.test(low)) {
          focusType = 'sphere';
          focusName = 'Focus Subject';
          focusPos = [0, 0.7, 0];
          focusScale = [1.25, 1.25, 1.25];
        }
      }

      // Single main focus object only — never clutter the 3D scene with extra props
      const objects = [
        {
          id: 'hero-1',
          type: focusType,
          name: focusName,
          position: focusPos,
          scale: focusScale,
          rotation: [0, 0, 0],
          visible: true,
          isPrimary: true,
        },
      ];

      const envClause =
        clauses.find(c => /\b(in|on|at|inside|under|against|surrounded|background|studio|city|forest|desert|room|ocean)\b/i.test(c) && c !== clauses[0]) ||
        '';
      const extraClause = clauses.slice(2).join(', ');

      return {
        subject: clauses[0] || text.slice(0, 120),
        details: clauses[1] || '',
        mood,
        environment: envClause,
        additionalElements: extraClause,
        style,
        quality: /8k|masterpiece|award|ultra/.test(low) ? 'masterpiece' : 'professional',
        composition: /symmetr/.test(low) ? 'symmetrical' : /center/.test(low) ? 'centered' : /golden/.test(low) ? 'golden-ratio' : 'rule-of-thirds',
        aspectRatio,
        negativePrompt: 'blurry, low quality, distorted, watermark, text, artifacts',
        scene: {
          backgroundType: /outdoor|sky|forest|mountain|beach/.test(low) ? 'outdoor' : /studio/.test(low) ? 'studio' : 'gradient',
          bgColor: /cyber|neon|night|dark|space/.test(low) ? '#080b18' : '#111522',
          objects,
        },
        camera: {
          position: camPos,
          target: camTarget,
          focalLength,
        },
        material: {
          color,
          metalness,
          roughness,
          emissive,
          emissiveColor: emissive ? '#818cf8' : '#6366f1',
        },
        lighting: {
          preset: lightingPreset,
          ambient: lightingPreset === 'dramatic' ? 0.14 : 0.35,
          key: {
            intensity: lightingPreset === 'dramatic' ? 2.0 : 1.4,
            position: [5, 7, 5],
            color: lightingPreset === 'golden-hour' ? '#fb923c' : lightingPreset === 'cyberpunk' ? '#22d3ee' : '#fff7ed',
          },
          fill: {
            intensity: lightingPreset === 'dramatic' ? 0.15 : 0.45,
            position: [-5, 3, 4],
            color: lightingPreset === 'cyberpunk' ? '#f43f5e' : '#93c5fd',
          },
          back: {
            intensity: lightingPreset === 'rim' || lightingPreset === 'cyberpunk' ? 1.4 : 0.7,
            position: [0, 5, -7],
            color: '#a855f7',
          },
        },
        source: 'heuristic',
      };
    };

    const sanitizeAnalysis = (raw, fallback) => {
      const out = structuredClone(fallback);
      if (!raw || typeof raw !== 'object') return out;
      if (typeof raw.subject === 'string' && raw.subject.trim()) out.subject = raw.subject.trim();
      if (typeof raw.details === 'string') out.details = raw.details.trim();
      if (typeof raw.environment === 'string') out.environment = raw.environment.trim();
      if (typeof raw.additionalElements === 'string') out.additionalElements = raw.additionalElements.trim();
      if (typeof raw.negativePrompt === 'string') out.negativePrompt = raw.negativePrompt.trim();
      if (VALID_MOODS.has(raw.mood)) out.mood = raw.mood;
      if (VALID_STYLES.has(raw.style)) out.style = raw.style;
      if (VALID_QUALITY.has(raw.quality)) out.quality = raw.quality;
      if (VALID_COMP.has(raw.composition)) out.composition = raw.composition;
      if (VALID_ASPECTS.has(raw.aspectRatio)) out.aspectRatio = raw.aspectRatio;

      if (raw.scene && typeof raw.scene === 'object') {
        if (['studio', 'gradient', 'solid', 'outdoor'].includes(raw.scene.backgroundType)) {
          out.scene.backgroundType = raw.scene.backgroundType;
        }
        if (typeof raw.scene.bgColor === 'string' && /^#[0-9a-f]{3,6}$/i.test(raw.scene.bgColor)) {
          out.scene.bgColor = raw.scene.bgColor;
        }
        if (Array.isArray(raw.scene.objects) && raw.scene.objects.length > 0) {
          const primaryRaw = raw.scene.objects.find(o => o?.isPrimary) || raw.scene.objects[0];
          out.scene.objects = [
            {
              id: 'hero-1',
              type: VALID_SHAPES.has(primaryRaw?.type) ? primaryRaw.type : fallback.scene.objects[0].type,
              name: String(primaryRaw?.name || fallback.scene.objects[0].name || 'Main Personality').slice(0, 40),
              position:
                Array.isArray(primaryRaw?.position) && primaryRaw.position.length === 3
                  ? primaryRaw.position.map(n => clampNum(n, -8, 8, 0))
                  : [0, 0.4, 0],
              scale:
                Array.isArray(primaryRaw?.scale) && primaryRaw.scale.length === 3
                  ? primaryRaw.scale.map(n => clampNum(n, 0.2, 5, 1))
                  : [1, 1, 1],
              rotation:
                Array.isArray(primaryRaw?.rotation) && primaryRaw.rotation.length === 3
                  ? primaryRaw.rotation.map(n => clampNum(n, -6.28, 6.28, 0))
                  : [0, 0, 0],
              visible: true,
              isPrimary: true,
            },
          ];
        }
      }

      if (raw.camera && typeof raw.camera === 'object') {
        if (Array.isArray(raw.camera.position) && raw.camera.position.length === 3) {
          out.camera.position = raw.camera.position.map(n => clampNum(n, -25, 25, 5));
        }
        if (Array.isArray(raw.camera.target) && raw.camera.target.length === 3) {
          out.camera.target = raw.camera.target.map(n => clampNum(n, -10, 10, 0));
        }
        out.camera.focalLength = clampNum(raw.camera.focalLength, 12, 200, out.camera.focalLength);
      }

      if (raw.material && typeof raw.material === 'object') {
        if (typeof raw.material.color === 'string' && /^#[0-9a-f]{3,6}$/i.test(raw.material.color)) {
          out.material.color = raw.material.color;
        }
        out.material.metalness = clampNum(raw.material.metalness, 0, 1, out.material.metalness);
        out.material.roughness = clampNum(raw.material.roughness, 0, 1, out.material.roughness);
        if (typeof raw.material.emissive === 'boolean') out.material.emissive = raw.material.emissive;
        if (typeof raw.material.emissiveColor === 'string' && /^#[0-9a-f]{3,6}$/i.test(raw.material.emissiveColor)) {
          out.material.emissiveColor = raw.material.emissiveColor;
        }
      }

      if (raw.lighting && typeof raw.lighting === 'object') {
        if (VALID_LIGHTS.has(raw.lighting.preset)) out.lighting.preset = raw.lighting.preset;
        out.lighting.ambient = clampNum(raw.lighting.ambient, 0, 1.2, out.lighting.ambient);
        for (const k of ['key', 'fill', 'back']) {
          if (raw.lighting[k] && typeof raw.lighting[k] === 'object') {
            out.lighting[k].intensity = clampNum(raw.lighting[k].intensity, 0, 3, out.lighting[k].intensity);
            if (Array.isArray(raw.lighting[k].position) && raw.lighting[k].position.length === 3) {
              out.lighting[k].position = raw.lighting[k].position.map(n => clampNum(n, -15, 15, 4));
            }
            if (typeof raw.lighting[k].color === 'string' && /^#[0-9a-f]{3,6}$/i.test(raw.lighting[k].color)) {
              out.lighting[k].color = raw.lighting[k].color;
            }
          }
        }
      }

      return out;
    };

    const fallback = buildHeuristicAnalysis(rawPrompt);

    try {
      const allSettings = resolveUserCfg(req).getSettings();
      const provId = allSettings.activeProvider || 'harness';
      const pConfig = allSettings.providers?.[provId] || allSettings.providers?.harness || { id: 'harness' };
      const adaptive = allSettings.adaptiveMediaRouting || {};
      const model = (adaptive.fastRouterModel || '').trim() || pConfig.defaultModel || 'kilo-auto/free';
      const providerInstance =
        pConfig.id === 'harness' ? new HarnessKeylessProvider() : getProviderInstance(pConfig.type);

      const sys = [
        'You are a 3D Scene & Prompt Decomposition Engine.',
        'Dissect the user prompt into structured fields and a focused 3D stage layout.',
        'IMPORTANT: Do NOT fill the 3D scene with multiple background objects; include ONLY ONE object in scene.objects representing the main personality or primary focal subject under focus (isPrimary: true).',
        'Return ONLY valid JSON matching these keys:',
        '{ "subject", "details", "mood", "environment", "additionalElements", "style", "quality", "composition", "aspectRatio", "negativePrompt",',
        '"scene": { "backgroundType": "studio|gradient|solid|outdoor", "bgColor": "#hex", "objects": [{ "type": "personality|sphere|cube|cylinder|cone|torus|pyramid|arch|plane", "name", "position": [x,y,z], "scale": [sx,sy,sz], "rotation": [rx,ry,rz], "isPrimary": true }] },',
        '"camera": { "position": [x,y,z], "target": [x,y,z], "focalLength": 12..200 },',
        '"material": { "color": "#hex", "metalness": 0..1, "roughness": 0..1, "emissive": boolean, "emissiveColor": "#hex" },',
        '"lighting": { "preset": "three-point|studio|dramatic|natural|rim|golden-hour|cyberpunk|softbox", "ambient": 0..1.2, "key": {"intensity","position":[x,y,z],"color":"#hex"}, "fill": {"intensity","position":[x,y,z],"color":"#hex"}, "back": {"intensity","position":[x,y,z],"color":"#hex"} } }.',
        'Use allowed enums: style in [photorealistic,realistic,cinematic,filmic,artistic,minimalist,dramatic,vintage,retro,cyberpunk,fantasy,isometric-3d,3d,editorial,illustration,graphic,anime,abstract]; mood in [confident,mysterious,joyful,dramatic,peaceful,elegant,futuristic,melancholic]; quality in [draft,standard,professional,masterpiece]; composition in [rule-of-thirds,centered,golden-ratio,leading-lines,symmetrical].',
      ].join(' ');

      let fullText = '';
      await Promise.race([
        providerInstance.streamChat(
          {
            config: pConfig,
            systemPrompt: sys,
            messages: [{ role: 'user', content: rawPrompt }],
            tools: [],
            options: { model, maxTokens: 900, temperature: 0.25 },
          },
          evt => {
            if (evt.type === 'text') fullText += evt.delta;
          },
        ),
        new Promise((_, reject) => setTimeout(() => reject(new Error('LLM analyze timeout')), 15000)),
      ]);

      const cleaned = fullText
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      let parsed = null;
      try {
        parsed = JSON.parse(cleaned);
      } catch {
        const match = cleaned.match(/\{[\s\S]*\}/);
        if (match) {
          try {
            parsed = JSON.parse(match[0]);
          } catch {}
        }
      }

      if (parsed && typeof parsed === 'object') {
        const result = sanitizeAnalysis(parsed, fallback);
        result.source = 'llm';
        result.model = model;
        return res.json({ ok: true, analysis: result });
      }
      return res.json({ ok: true, analysis: fallback });
    } catch {
      return res.json({ ok: true, analysis: fallback });
    }
  });

  // Media Studio: Curated Prompt Library (imageprompts.co)
  router.get('/studio/prompt-library/meta', (req, res) => {
    try {
      const meta = getPromptLibraryMeta();
      res.json({ ok: true, ...meta });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  router.get('/studio/prompt-library', (req, res) => {
    try {
      const result = queryPromptLibrary({
        category: req.query.category,
        style: req.query.style,
        model: req.query.model,
        mediaType: req.query.mediaType,
        q: req.query.q,
        sort: req.query.sort,
        offset: req.query.offset,
        limit: req.query.limit,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  router.get('/studio/prompt-library/:id', (req, res) => {
    try {
      const item = getPromptLibraryItemById(req.params.id);
      if (!item) return res.status(404).json({ ok: false, error: 'Prompt not found' });
      res.json({ ok: true, item });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  router.post('/studio/prompt-library/sync', async (req, res) => {
    try {
      const meta = await syncPromptLibraryFromSite();
      res.json({ ok: true, ...meta });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Media Studio: Project Persistence (GET / POST / DELETE)
  const resolveProjectsFile = req => {
    const dir = req.scope?.dataDir || path.join(ROOT_DIR, '.harness-data');
    return path.join(dir, 'studio-projects.json');
  };

  const readProjects = filePath => {
    try {
      if (!fs.existsSync(filePath)) return [];
      const arr = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  };

  const writeProjects = (filePath, list) => {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(list.slice(0, 50), null, 2), 'utf-8');
  };

  router.get('/studio/projects', (req, res) => {
    const file = resolveProjectsFile(req);
    const projects = readProjects(file);
    res.json({ ok: true, projects });
  });

  router.post('/studio/projects', (req, res) => {
    const project = req.body?.project || req.body;
    if (!project || !String(project.name || '').trim()) {
      return res.status(400).json({ ok: false, error: 'Project name is required' });
    }
    const file = resolveProjectsFile(req);
    const list = readProjects(file);
    const id = String(project.id || `proj_${Date.now()}`);
    const entry = {
      ...project,
      id,
      name: String(project.name).trim().slice(0, 120),
      updatedAt: new Date().toISOString(),
      createdAt: project.createdAt || new Date().toISOString(),
    };
    const idx = list.findIndex(p => String(p.id) === id);
    if (idx >= 0) list[idx] = entry;
    else list.unshift(entry);
    writeProjects(file, list);
    res.json({ ok: true, project: entry, projects: list.slice(0, 50) });
  });

  router.delete('/studio/projects/:id', (req, res) => {
    const id = String(req.params.id || '').trim();
    if (!id) return res.status(400).json({ ok: false, error: 'Project id is required' });
    const file = resolveProjectsFile(req);
    const list = readProjects(file);
    const next = list.filter(p => String(p.id) !== id);
    writeProjects(file, next);
    res.json({ ok: true, removed: id, projects: next });
  });

  // ── Per-model connectivity check (validates provider auth + reachability) ──
  router.post('/check-models', async (req, res) => {
    const want = String(req.body?.provider || '').toLowerCase().trim();
    const allSettings = resolveUserCfg(req).getSettings();
    const prov = allSettings.providers || {};
    const cf = prov.cloudflare || {};
    const gem = prov.gemini || {};
    const oa = prov.openai || {};
    const imageGen = allSettings.imageGen || {};
    const hfToken = process.env.HF_TOKEN || prov.huggingface?.apiKey || '';

    const catalog = [
      ...POLLINATIONS_IMAGE_MODELS.map(m => ({ provider: 'pollinations', model: m.id, name: m.name })),
      ...STATIC_IMAGE_MODELS.map(m => ({ provider: 'cloudflare', model: m.id, name: m.name })),
      ...GEMINI_IMAGE_MODELS.map(m => ({ provider: 'gemini', model: m.id, name: m.name })),
      ...HUGGINGFACE_IMAGE_MODELS.map(m => ({ provider: 'huggingface', model: m.id, name: m.name })),
      ...OPENAI_IMAGE_MODELS.map(m => ({ provider: 'openai-compat', model: m.id, name: m.name })),
      ...MAI_IMAGE_MODELS.map(m => ({ provider: 'mai', model: m.id, name: m.name })),
      ...EZMAKER_IMAGE_MODELS.map(m => ({ provider: 'ezmaker', model: m.id, name: m.name })),
    ];
    const filtered = want && want !== 'auto' ? catalog.filter(c => c.provider === want) : catalog;

    const probes = {
      pollinations: async (model) => {
        const r = await fetch('https://image.pollinations.ai/models', { signal: AbortSignal.timeout(8000) });
        const arr = await r.json().catch(() => null);
        if (r.ok && Array.isArray(arr)) {
          const known = arr.map(String).map(s => s.toLowerCase());
          const okModel = model ? (known.includes(String(model).toLowerCase()) || known.some(k => k === String(model).toLowerCase())) : true;
          return { ok: true, note: okModel ? 'Pollinations reachable · model listed' : 'Pollinations reachable · model alias' };
        }
        return { ok: false, error: `HTTP ${r.status} from Pollinations` };
      },
      cloudflare: async () => {
        const token = cf.apiToken, account = cf.accountId;
        if (!token || !account) return { ok: false, error: 'CF_API_TOKEN / CF_ACCOUNT_ID not configured' };
        const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/models/search?per_page=1`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(8000),
        });
        const j = await r.json().catch(() => null);
        if (r.ok && j?.success) return { ok: true, note: `Cloudflare auth OK (${Array.isArray(j.result) ? j.result.length : 0} models indexed)` };
        const msg = j?.errors?.[0]?.message || 'auth failed';
        return { ok: false, error: `HTTP ${r.status}: ${msg}` };
      },
      gemini: async () => {
        const key = gem.apiKey;
        const base = (gem.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');
        if (!key) return { ok: false, error: 'GEMINI_API_KEY not configured' };
        const r = await fetch(`${base}/models?key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(8000) });
        if (r.ok) return { ok: true, note: 'Gemini auth OK' };
        const t = await r.text().catch(() => '');
        return { ok: false, error: `HTTP ${r.status}: ${t.slice(0, 180)}` };
      },
      huggingface: async () => {
        if (!hfToken) return { ok: false, error: 'HF_TOKEN not configured' };
        const r = await fetch('https://huggingface.co/api/whoami-v2', {
          headers: { Authorization: `Bearer ${hfToken}` },
          signal: AbortSignal.timeout(8000),
        });
        if (r.ok) return { ok: true, note: 'HuggingFace auth OK' };
        return { ok: false, error: `HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 120)}` };
      },
      'openai-compat': async () => {
        const base = (oa.baseUrl || imageGen.apiBase || '').replace(/\/$/, '');
        const key = oa.apiKey || imageGen.apiKey || '';
        if (!base) return { ok: false, error: 'no OpenAI-compatible base URL configured' };
        const r = await fetch(`${base}/models`, {
          headers: key ? { Authorization: `Bearer ${key}` } : {},
          signal: AbortSignal.timeout(8000),
        });
        if (r.ok) return { ok: true, note: 'OpenAI-compatible endpoint OK' };
        const t = await r.text().catch(() => '');
        return { ok: false, error: `HTTP ${r.status}: ${t.slice(0, 140)}` };
      },
      custom: async () => {
        const base = (prov.custom?.baseUrl || imageGen.apiBase || '').replace(/\/$/, '');
        const key = prov.custom?.apiKey || imageGen.apiKey || '';
        if (!base) return { ok: false, error: 'no custom base URL configured' };
        const r = await fetch(`${base}/models`, {
          headers: key ? { Authorization: `Bearer ${key}` } : {},
          signal: AbortSignal.timeout(8000),
        });
        if (r.ok) return { ok: true, note: 'Custom endpoint OK' };
        return { ok: false, error: `HTTP ${r.status}` };
      },
      mai: async () => ({ ok: 'n/a', note: 'Web/browser-based · requires signed-in Microsoft session' }),
      ezmaker: async () => ({ ok: 'n/a', note: 'Web/browser-based · free keyless playground' }),
    };

    const results = [];
    let i = 0;
    async function worker() {
      while (i < filtered.length) {
        const c = filtered[i++];
        const t0 = Date.now();
        const fn = probes[c.provider] || (async () => ({ ok: 'unknown', note: 'no probe for provider' }));
        try {
          const r = await fn(c.model);
          results.push({ provider: c.provider, model: c.model, name: c.name, ok: r.ok, latencyMs: Date.now() - t0, error: r.error || null, note: r.note || null });
        } catch (e) {
          results.push({ provider: c.provider, model: c.model, name: c.name, ok: false, latencyMs: Date.now() - t0, error: e.message, note: null });
        }
      }
    }
    await Promise.all([worker(), worker(), worker(), worker(), worker()]);

    res.json({ ok: true, checked: results.length, results });
  });

  return router;
}
