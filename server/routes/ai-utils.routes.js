/**
 * routes/ai-utils.routes.js
 *
 * AI utilities endpoints, extracted from server/index.js:
 *   /api/providers/test   - test LLM/image/video/audio endpoint connectivity
 *   /api/models/fast-route - adaptive fast routing model execution
 *   /api/embeddings       - embedding query (adaptive routing)
 *
 * All dependencies (configManager, REDACTED_SECRET, HarnessKeylessProvider,
 * getProviderInstance) are module-level singletons, so no injection is needed.
 * Behavior is identical to the inline handlers.
 */
import { Router } from 'express';
import { configManager, REDACTED_SECRET } from '../config.js';
import { HarnessKeylessProvider } from '../llm/adapters/index.js';
import { getProviderInstance } from '../llm/router.js';

const router = Router();

// Test LLM / Image / Video / Audio endpoint connectivity and latency
router.post('/providers/test', async (req, res) => {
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

// Fast / Router Model Execution (Adaptive Routing)
router.post('/models/fast-route', async (req, res) => {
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
router.post('/embeddings', async (req, res) => {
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


// Live model catalog fetcher (providers/catalog) — extracted from server/index.js
// 10. Live Model Catalog Fetcher (Upstream Port of HarnessProvider.parseKiloCatalog)
router.all('/providers/catalog', async (req, res) => {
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

export default router;
