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
import { getProviderInstance, HarnessKeylessProvider } from '../llm/providers.js';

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

export default router;
