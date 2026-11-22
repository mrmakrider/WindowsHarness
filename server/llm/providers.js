/* eslint-disable no-console */
import fs from 'node:fs';
import path from 'node:path';

export function isImageModel(modelName) {
  if (!modelName || typeof modelName !== 'string') return false;
  return /image|flux|sdxl|diffusion|dreamshaper|leonardo|kolors|playground|stable-diffusion|dall-e|imagen|midjourney|ideogram|aurora|recraft|klein|schnell|agnes-image/i.test(
    modelName,
  );
}

export function isVideoModel(modelName) {
  if (!modelName || typeof modelName !== 'string') return false;
  return /video|veo|ltx|sora|cogvideo|runway|kling|minimax-video/i.test(modelName);
}

export function isMediaModel(modelName) {
  return isImageModel(modelName) || isVideoModel(modelName);
}

export class LlmProvider {
  /**
   * @param {Object} params
   * @param {Object} params.config
   * @param {string} params.systemPrompt
   * @param {Array} params.messages
   * @param {Array} params.tools
   * @param {Object} params.options
   * @param {Function} onEvent - callback for stream events
   */
  async streamChat(/* params, onEvent */) {
    throw new Error('Not implemented');
  }

  async handleImageGeneration(params, onEvent) {
    const { config, messages, options, signal } = params;

    let imageGen = {};
    try {
      const { configManager } = await import('../config.js');
      imageGen = configManager.getSettings().imageGen || {};
    } catch {}

    const model = options?.model || imageGen?.model || config?.defaultModel || 'agnes-image-2.5-flash';

    // Extract latest user message prompt
    const userMsgs = (messages || []).filter(m => m.role === 'user');
    const lastMsg = userMsgs[userMsgs.length - 1];
    let prompt = '';
    if (typeof lastMsg?.content === 'string') {
      prompt = lastMsg.content;
    } else if (Array.isArray(lastMsg?.content)) {
      prompt = lastMsg.content.map(p => (typeof p === 'string' ? p : p.text || '')).join(' ');
    } else if (options?.prompt) {
      prompt = String(options.prompt);
    }
    prompt = prompt.trim() || 'A beautiful digital artwork';

    onEvent({
      type: 'thinking',
      delta: `🎨 [Image Studio] Routing request to image generator for model "${model}"...\nPrompt: "${prompt}"\n`,
    });

    let baseUrl = imageGen?.apiBase || config?.baseUrl || process.env.IMAGE_API_BASE || 'https://api.openai.com/v1';
    let apiKey = imageGen?.apiKey || config?.apiKey || config?.apiToken || process.env.IMAGE_API_KEY || '';
    let success = false;
    let fileRelative = '';

    const isLocal = baseUrl.includes('localhost') || baseUrl.includes('127.0.0.1');
    if (baseUrl && (apiKey || isLocal || imageGen?.provider === 'custom')) {
      let endpoint = baseUrl.replace(/\/+$/, '');
      if (endpoint.endsWith('/chat/completions')) endpoint = endpoint.replace(/\/chat\/completions$/, '');
      if (!endpoint.endsWith('/images/generations')) {
        endpoint = endpoint.endsWith('/v1') ? `${endpoint}/images/generations` : `${endpoint}/v1/images/generations`;
      }

      try {
        const headers = {
          'Content-Type': 'application/json',
          'User-Agent': 'WindowsHarness/1.0',
        };
        if (apiKey) headers['Authorization'] = apiKey.startsWith('Bearer ') ? apiKey : `Bearer ${apiKey}`;
        const rawHeaders = imageGen?.customHeaders || config?.customHeaders;
        if (rawHeaders) {
          try {
            const extra = typeof rawHeaders === 'string' ? JSON.parse(rawHeaders) : rawHeaders;
            if (extra && typeof extra === 'object') Object.assign(headers, extra);
          } catch {}
        }

        const size = imageGen?.aspectRatio === '16:9' ? '1792x1024'
          : imageGen?.aspectRatio === '9:16' ? '1024x1792'
          : imageGen?.aspectRatio === '4:3' ? '1152x864'
          : imageGen?.aspectRatio === '3:4' ? '864x1152'
          : '1024x1024';

        const payload = {
          model,
          prompt,
          n: 1,
          size,
          response_format: 'b64_json',
        };
        if (imageGen?.steps) payload.steps = imageGen.steps;
        if (imageGen?.cfgScale) payload.guidance_scale = imageGen.cfgScale;
        if (imageGen?.negativePrompt) payload.negative_prompt = imageGen.negativePrompt;
        if (imageGen?.seed !== undefined && imageGen?.seed !== -1) payload.seed = imageGen.seed;
        if (imageGen?.sampler && imageGen.sampler !== 'auto') payload.sampler_name = imageGen.sampler;

        let imgRes = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal,
        });

        if (!imgRes.ok && imgRes.status === 400) {
          delete payload.response_format;
          imgRes = await fetch(endpoint, {
            method: 'POST',
            headers,
            body: JSON.stringify(payload),
            signal,
          });
        }

        if (imgRes.ok) {
          const ct = (imgRes.headers.get('content-type') || '').toLowerCase();
          let buf = null;
          let fmt = imageGen?.format || 'png';

          if (ct.includes('image/')) {
            buf = Buffer.from(await imgRes.arrayBuffer());
            if (ct.includes('jpeg') || ct.includes('jpg')) fmt = 'jpg';
            else if (ct.includes('webp')) fmt = 'webp';
          } else {
            const j = await imgRes.json();
            const d = j.data?.[0];
            if (d?.b64_json) {
              buf = Buffer.from(d.b64_json, 'base64');
            } else if (d?.url) {
              const fetchRes = await fetch(d.url, { signal });
              buf = Buffer.from(await fetchRes.arrayBuffer());
            } else if (j.result?.image) {
              buf = Buffer.from(j.result.image, 'base64');
            }
          }

          if (buf && buf.length > 0) {
            const outDir = path.join(process.cwd(), 'generated-images');
            fs.mkdirSync(outDir, { recursive: true });
            const slug = prompt.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32) || 'image';
            const filename = `${slug}-${Date.now()}.${fmt}`;
            const outPath = path.join(outDir, filename);
            fs.writeFileSync(outPath, buf);
            fileRelative = `generated-images/${filename}`;
            success = true;
          }
        }
      } catch (err) {
        console.warn(`Direct /v1/images/generations call failed (${err.message}). Falling back to workspace media generator...`);
      }
    }

    // Resilient fallback to workspace media generator
    if (!success) {
      try {
        const { spawn } = await import('node:child_process');
        const childEnv = { ...process.env };
        if (imageGen?.apiKey || config?.apiKey) childEnv.IMAGE_API_KEY = imageGen?.apiKey || config.apiKey;
        if (imageGen?.apiBase || config?.baseUrl) childEnv.IMAGE_API_BASE = imageGen?.apiBase || config.baseUrl;
        if (imageGen?.customHeaders || config?.customHeaders) {
          const rawH = imageGen?.customHeaders || config?.customHeaders;
          childEnv.IMAGE_CUSTOM_HEADERS = typeof rawH === 'object' ? JSON.stringify(rawH) : rawH;
        }
        if (config?.apiToken) childEnv.CF_API_TOKEN = config.apiToken;
        if (config?.accountId) childEnv.CF_ACCOUNT_ID = config.accountId;

        const genArgs = ['scripts/generate-image.mjs', '--prompt', prompt, '--provider', imageGen?.provider || 'auto', '--model', model];
        if (imageGen?.steps) genArgs.push('--steps', String(imageGen.steps));
        if (imageGen?.cfgScale) genArgs.push('--cfgScale', String(imageGen.cfgScale));
        if (imageGen?.sampler) genArgs.push('--sampler', String(imageGen.sampler));
        if (imageGen?.negativePrompt) genArgs.push('--negativePrompt', imageGen.negativePrompt);
        if (imageGen?.format) genArgs.push('--format', imageGen.format);

        const out = await new Promise((resolve, reject) => {
          const p = spawn(process.execPath, genArgs, { cwd: process.cwd(), windowsHide: true, env: childEnv });
          let stdout = '';
          let stderr = '';
          p.stdout.on('data', d => (stdout += d));
          p.stderr.on('data', d => (stderr += d));
          p.on('error', reject);
          p.on('close', code => (code === 0 ? resolve(stdout) : reject(new Error(stderr.trim() || `exited ${code}`))));
        });
        const parsed = JSON.parse(out);
        if (parsed && parsed.file) {
          fileRelative = parsed.file;
          success = true;
        }
      } catch (fbErr) {
        throw new Error(`Automatic image generation failed: ${fbErr.message}`);
      }
    }

    const cleanPath = fileRelative.replace(/\\/g, '/');
    const mediaUrl = `/${cleanPath}`;

    onEvent({
      type: 'text',
      delta: `\n\n![${prompt}](${mediaUrl})\n\n**Image Generated Successfully**\n- **Model**: \`${model}\`\n- **Prompt**: *${prompt}*\n- [View Image](${mediaUrl})\n`,
    });
  }

  async handleVideoGeneration(params, onEvent) {
    const { config, messages, options } = params;

    let videoGen = {};
    try {
      const { configManager } = await import('../config.js');
      videoGen = configManager.getSettings().videoGen || {};
    } catch {}

    const model = options?.model || videoGen?.model || config?.defaultModel || 'veo-3.0-generate-001';

    const userMsgs = (messages || []).filter(m => m.role === 'user');
    const lastMsg = userMsgs[userMsgs.length - 1];
    let prompt = typeof lastMsg?.content === 'string' ? lastMsg.content : options?.prompt || 'creative cinematic scene';
    prompt = prompt.trim();

    onEvent({
      type: 'thinking',
      delta: `🎬 [Video Studio] Routing request to video generator for model "${model}"...\nPrompt: "${prompt}"\n`,
    });

    const { spawn } = await import('node:child_process');
    const childEnv = { ...process.env };
    if (videoGen?.apiBase) childEnv.VIDEO_API_BASE = videoGen.apiBase;
    if (videoGen?.apiKey) {
      childEnv.VIDEO_API_KEY = videoGen.apiKey;
      childEnv.FAL_KEY = videoGen.apiKey;
    }
    if (videoGen?.customHeaders) {
      childEnv.VIDEO_CUSTOM_HEADERS = typeof videoGen.customHeaders === 'object'
        ? JSON.stringify(videoGen.customHeaders)
        : videoGen.customHeaders;
    }
    if (config?.apiKey) childEnv.GEMINI_API_KEY = config.apiKey;

    const genArgs = ['scripts/generate-image.mjs', '--video', '--prompt', prompt, '--model', model];
    if (videoGen?.provider) genArgs.push('--provider', videoGen.provider);
    if (videoGen?.durationSeconds) genArgs.push('--duration', String(videoGen.durationSeconds));
    if (videoGen?.resolution) genArgs.push('--resolution', String(videoGen.resolution));
    if (videoGen?.fps) genArgs.push('--fps', String(videoGen.fps));
    if (videoGen?.motionBucket) genArgs.push('--motionBucket', String(videoGen.motionBucket));
    if (videoGen?.negativePrompt) genArgs.push('--negativePrompt', videoGen.negativePrompt);

    const out = await new Promise((resolve, reject) => {
      const p = spawn(process.execPath, genArgs, { cwd: process.cwd(), windowsHide: true, env: childEnv });
      let stdout = '';
      let stderr = '';
      p.stdout.on('data', d => (stdout += d));
      p.stderr.on('data', d => (stderr += d));
      p.on('error', reject);
      p.on('close', code => (code === 0 ? resolve(stdout) : reject(new Error(stderr.trim() || `exited ${code}`))));
    });
    const parsed = JSON.parse(out);
    if (!parsed || !parsed.file) {
      throw new Error('Video generator returned no file');
    }
    const cleanPath = parsed.file.replace(/\\/g, '/');
    const mediaUrl = `/${cleanPath}`;

    onEvent({
      type: 'text',
      delta: `\n\n<video controls class="chat-image-element" style="max-width:100%;border-radius:10px;background:#000;" src="${mediaUrl}"></video>\n\n**Video Generated Successfully**\n- **Model**: \`${model}\`\n- **Prompt**: *${prompt}*\n- [Download Video](${mediaUrl})\n`,
    });
  }
}

/**
 * Strict chat templates (Qwen3.5/3.6 on SGLang/vLLM) reject any request with
 * a role=system message after index 0 ("System message must be at the beginning").
 * Chat history can legitimately carry system notes (compaction summaries, run notices),
 * so fold them into the leading prompt and keep exactly one system message, at index 0.
 * Ref: Upstream commit 2c7cb66b / PR #91.
 */
export function formatOpenAiMessages(systemPrompt, messages) {
  const systemNotes = messages
    .filter(m => m.role === 'system')
    .map(m => (typeof m.content === 'string' ? m.content.trim() : JSON.stringify(m.content)))
    .filter(Boolean);

  const fullSystemPrompt = [
    (systemPrompt || '').trim(),
    systemNotes.length > 0
      ? `\n\n[Notes recorded by the app earlier in this conversation]\n${systemNotes.join('\n\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('');

  const history = messages.filter(m => m.role !== 'system');

  return [
    ...(fullSystemPrompt ? [{ role: 'system', content: fullSystemPrompt }] : []),
    ...history.map(m => {
      if (m.role === 'tool') {
        return {
          role: 'tool',
          tool_call_id: m.toolCallId || 'call_0',
          content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content),
        };
      }
      if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
        return {
          role: 'assistant',
          content: m.content || '',
          tool_calls: m.toolCalls.map(tc => ({
            id: tc.id,
            type: 'function',
            function: {
              name: tc.name,
              arguments: typeof tc.arguments === 'string' ? tc.arguments : JSON.stringify(tc.arguments),
            },
          })),
        };
      }
      return {
        role: m.role,
        content: m.content || '',
      };
    }),
  ];
}

export class HarnessKeylessProvider extends LlmProvider {
  async streamChat(params, onEvent) {
    const { config, systemPrompt, messages, tools, options, signal } = params;
    const model = options?.model || config.defaultModel || 'kilo-auto/free';

    if (isImageModel(model)) {
      return await this.handleImageGeneration(params, onEvent);
    }
    if (isVideoModel(model)) {
      return await this.handleVideoGeneration(params, onEvent);
    }

    // If model is Pollinations
    if (model.includes('pollinations') || model === 'openai-fast') {
      return this.streamPollinations(params, onEvent);
    }

    // Default: Kilo Gateway
    const url = 'https://api.kilo.ai/api/gateway/chat/completions';
    const formattedMessages = formatOpenAiMessages(systemPrompt, messages);

    const body = {
      model: model,
      messages: formattedMessages,
      stream: true,
      temperature: 0.2,
    };

    if (tools && tools.length > 0) {
      body.tools = tools.map(t => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        },
      }));
    }

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'WindowsHarness/1.0',
          Authorization: 'Bearer harness-keyless',
        },
        body: JSON.stringify(body),
        signal,
      });

      if (!res.ok) {
        const errText = await res.text();
        if (signal?.aborted) {
          throw new DOMException('The operation was aborted.', 'AbortError');
        }
        console.warn(`Kilo gateway failed (${res.status}): ${errText}. Falling back to Pollinations...`);
        return this.streamPollinations(params, onEvent);
      }

      await parseOpenAiSseStream(res, onEvent, signal);
    } catch (err) {
      // Cancellation should never trigger the fallback provider.
      if (signal?.aborted || err?.name === 'AbortError') {
        throw err;
      }
      console.warn(`Kilo stream exception: ${err.message}. Trying Pollinations fallback...`);
      return this.streamPollinations(params, onEvent);
    }
  }

  async streamPollinations(params, onEvent) {
    const { systemPrompt, messages, tools, signal } = params;
    const url = 'https://text.pollinations.ai/openai/chat/completions';
    const formattedMessages = [
      ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
      ...messages.map(m => ({
        role: m.role === 'tool' ? 'user' : m.role,
        content: m.role === 'tool' ? `[Tool Result ${m.toolCallId}]: ${m.content}` : m.content || '',
      })),
    ];

    const body = {
      model: 'openai-fast',
      messages: formattedMessages,
      stream: true,
    };

    if (tools && tools.length > 0) {
      body.tools = tools.map(t => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        },
      }));
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'WindowsHarness/1.0',
      },
      body: JSON.stringify(body),
      signal,
    });

    if (!res.ok) {
      const err = await res.text();
      throw new Error(`Pollinations HTTP ${res.status}: ${err}`);
    }

    await parseOpenAiSseStream(res, onEvent, signal);
  }
}

export class OpenAiCompatProvider extends LlmProvider {
  async streamChat(params, onEvent) {
    const { config, systemPrompt, messages, tools, options, signal } = params;
    let baseUrl = config.baseUrl || 'https://api.openai.com/v1';
    const isCloudflare = config.id === 'cloudflare' || baseUrl.includes('cloudflare.com');
    if (isCloudflare) {
      const accountId = (config.accountId || '').trim();
      if (accountId) {
        baseUrl = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1`;
      }
    }
    // Microsoft MAI (Foundry / Azure AI Inference) — OpenAI-compatible /mai/v1.
    const isMai = config.isMicrosoftMai || config.id === 'microsoftMai' || baseUrl.includes('services.ai.azure.com') || baseUrl.includes('/mai/v1');
    if (isMai) {
      const envEndpoint = (process.env.MAI_FOUNDRY_ENDPOINT || '').trim();
      if ((!config.baseUrl || !config.baseUrl.trim()) && envEndpoint) baseUrl = envEndpoint;
      if (!baseUrl.includes('/mai/v1')) {
        baseUrl = baseUrl.replace(/\/+$/, '') + '/mai/v1';
      }
    }
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const url = cleanBase.endsWith('/chat/completions') ? cleanBase : `${cleanBase}/chat/completions`;
    const model = options?.model || config.defaultModel;

    // Pre-emptive smart routing: If the model is an image or video model, route directly to the generator
    if (isImageModel(model)) {
      return await this.handleImageGeneration(params, onEvent);
    }
    if (isVideoModel(model)) {
      return await this.handleVideoGeneration(params, onEvent);
    }

    const formattedMessages = formatOpenAiMessages(systemPrompt, messages);

    const body = {
      model,
      messages: formattedMessages,
      stream: config.stream !== false,
    };

    if (config.temperature !== undefined && config.temperature !== '' && !Number.isNaN(Number(config.temperature))) {
      body.temperature = Number(config.temperature);
    }
    if (config.topP !== undefined && config.topP !== '' && !Number.isNaN(Number(config.topP))) {
      body.top_p = Number(config.topP);
    }
    if (config.maxTokens !== undefined && config.maxTokens !== '' && !Number.isNaN(Number(config.maxTokens))) {
      body.max_tokens = Number(config.maxTokens);
    }

    // MAI reasoning models (Thinking, Cyber) use max_completion_tokens rather
    // than max_tokens; leave max_tokens for plain chat models.
    if (isMai && typeof body.max_tokens === 'number') {
      body.max_completion_tokens = body.max_tokens;
      delete body.max_tokens;
    }

    const thinkingLevel = options?.thinkingLevel || config?.thinkingLevel;
    if (thinkingLevel && thinkingLevel !== 'off' && /^o1|^o3/i.test(model)) {
      body.reasoning_effort = thinkingLevel;
    }

    if (config.supportsTools !== false && tools && tools.length > 0) {
      body.tools = tools.map(t => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        },
      }));
    }

    const headers = {
      'Content-Type': 'application/json',
      'User-Agent': 'WindowsHarness/1.0',
      'HTTP-Referer': 'https://github.com/Sanuu7/AndroidHarness',
      'X-Title': 'WindowsHarness',
    };

    if (isMai) {
      // Azure AI Foundry / MAI authenticates with an `api-key` header, or a
      // Microsoft Entra ID bearer token. Prefer env over saved config so a user
      // can wire keys without touching the settings UI.
      const maiKey = (config.apiKey || '').trim() || (process.env.MAI_FOUNDRY_KEY || '').trim();
      const entraToken = (process.env.AZURE_ENTRA_TOKEN || '').trim();
      if (entraToken) {
        headers['Authorization'] = `Bearer ${entraToken}`;
      } else if (maiKey) {
        headers['api-key'] = maiKey;
      }
    } else if (isCloudflare) {
      // Cloudflare Workers AI authenticates with a Bearer API Token.
      const token = (config.apiToken || config.apiKey || '').trim();
      if (token) {
        headers['Authorization'] = token.startsWith('Bearer ') ? token : `Bearer ${token}`;
      }
    } else if (baseUrl.includes('api.kilo.ai')) {
      // Upstream Kilo Gateway sentinel
      headers['Authorization'] = `Bearer ${config.apiKey || 'harness-keyless'}`;
    } else if (baseUrl.includes('openrouter.ai')) {
      if (config.apiKey && config.apiKey.trim()) {
        const key = config.apiKey.trim();
        headers['Authorization'] = key.startsWith('Bearer ') ? key : `Bearer ${key}`;
      }
    } else if (baseUrl.includes('localhost') || baseUrl.includes('127.0.0.1')) {
      // Local models (Ollama, LM Studio) don't require keys, but send if provided
      if (config.apiKey && config.apiKey.trim()) {
        const key = config.apiKey.trim();
        headers['Authorization'] = key.startsWith('Bearer ') ? key : `Bearer ${key}`;
      }
    } else if (config.apiKey && config.apiKey.trim()) {
      const key = config.apiKey.trim();
      headers['Authorization'] = key.startsWith('Bearer ') ? key : `Bearer ${key}`;
    }

    // Merge any user-defined custom headers (JSON string or object)
    if (config.customHeaders) {
      let extra = config.customHeaders;
      if (typeof extra === 'string') {
        try {
          extra = JSON.parse(extra);
        } catch {}
      }
      if (typeof extra === 'object' && extra !== null) {
        Object.assign(headers, extra);
      }
    }

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });

    if (!res.ok) {
      // Read + parse the error body once, so we can surface provider-specific
      // messages instead of opaque HTML/text dumps.
      let errBody = '';
      let errMessage = '';
      try {
        errBody = await res.text();
        const parsed = JSON.parse(errBody);
        errMessage = parsed?.error?.message || parsed?.message || errBody;
      } catch {
        errMessage = errBody || `HTTP ${res.status}`;
      }

      // If rate limit or allocation cap is hit, notify clearly
      if (res.status === 429) {
        if (isCloudflare) {
          throw new Error(
            `Cloudflare Workers AI daily free allocation reached (10,000 neurons limit per day). Switch to Harness Keyless (Kilo / Pollinations) or another provider in Settings.`,
          );
        }
        throw new Error(
          `Rate limit reached for ${model} on ${config.name || 'provider'}. Try switching to Pollinations Fast or another keyless model in Settings.`,
        );
      }

      // OpenRouter gates some free models (e.g. thinkingmachines/inkling:free)
      // to approved "agentic harnesses". Present a clear, actionable message
      // instead of the raw 403 payload.
      if (baseUrl.includes('openrouter.ai') && (res.status === 403 || res.status === 400)) {
        if (/agentic|harness|only available on|:free/i.test(errMessage)) {
          throw new Error(
            `OpenRouter rejected "${model}" (HTTP ${res.status}).\n` +
              `Reason: ${errMessage}\n` +
              `This free model is restricted by OpenRouter to approved coding agents / productivity apps (see https://openrouter.ai/apps), so it cannot be used directly through WindowsHarness.\n` +
              `Fix: switch to a non-restricted OpenRouter free model — e.g. deepseek/deepseek-r1:free, ` +
              `meta-llama/llama-3.3-70b-instruct:free, qwen/qwen-2.5-coder-32b-instruct:free — ` +
              `or add an OpenRouter API key and use a full (paid) model.`,
          );
        }
      }

      // Reactive self-healing: If provider rejected /chat/completions because the model is an image or video model
      const isImageModelRejection =
        (res.status === 400 || res.status === 404 || res.status === 422) &&
        /is an image model|Use \/v1\/images|images\/generations|use image endpoint|requires images\/generations|not a text model/i.test(
          errMessage,
        );
      if (isImageModelRejection) {
        onEvent({
          type: 'thinking',
          delta: `⚡ [Auto-Adjust] Provider reported: "${errMessage.trim()}". Automatically self-adjusting endpoint to /v1/images/generations...\n`,
        });
        return await this.handleImageGeneration(params, onEvent, { detectedFromError: true });
      }

      const isVideoModelRejection =
        (res.status === 400 || res.status === 404 || res.status === 422) &&
        /is a video model|Use video endpoint|generateVideos|not a text model/i.test(errMessage);
      if (isVideoModelRejection) {
        onEvent({
          type: 'thinking',
          delta: `⚡ [Auto-Adjust] Provider reported: "${errMessage.trim()}". Automatically self-adjusting endpoint to video generator...\n`,
        });
        return await this.handleVideoGeneration(params, onEvent, { detectedFromError: true });
      }

      throw new Error(`Provider HTTP ${res.status}: ${errMessage}`);
    }

    await parseOpenAiSseStream(res, onEvent);
  }
}

export class AnthropicProvider extends LlmProvider {
  async streamChat(params, onEvent) {
    const { config, systemPrompt, messages, tools, options } = params;
    const baseUrl = config.baseUrl || 'https://api.anthropic.com/v1';
    const url = `${baseUrl.replace(/\/+$/, '')}/messages`;
    const model = options?.model || config.defaultModel || 'claude-3-7-sonnet-20250219';

    if (isImageModel(model)) {
      return await this.handleImageGeneration(params, onEvent);
    }
    if (isVideoModel(model)) {
      return await this.handleVideoGeneration(params, onEvent);
    }

    // Format Anthropic messages
    const formattedMessages = [];
    for (const m of messages) {
      if (m.role === 'user') {
        formattedMessages.push({ role: 'user', content: m.content || '' });
      } else if (m.role === 'assistant') {
        const content = [];
        if (m.content) {
          content.push({ type: 'text', text: m.content });
        }
        if (m.toolCalls) {
          for (const tc of m.toolCalls) {
            content.push({
              type: 'tool_use',
              id: tc.id,
              name: tc.name,
              input: typeof tc.arguments === 'string' ? JSON.parse(tc.arguments || '{}') : tc.arguments,
            });
          }
        }
        formattedMessages.push({ role: 'assistant', content });
      } else if (m.role === 'tool') {
        formattedMessages.push({
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: m.toolCallId,
              content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content),
            },
          ],
        });
      }
    }

    const body = {
      model,
      max_tokens: 4096,
      messages: formattedMessages,
      stream: true,
    };
    if (systemPrompt) {
      body.system = systemPrompt;
    }
    if (tools && tools.length > 0) {
      body.tools = tools.map(t => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters,
      }));
    }

    const headers = {
      'Content-Type': 'application/json',
      'x-api-key': config.apiKey,
      'anthropic-version': '2023-06-01',
    };

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const err = await res.text();
      throw new Error(`Anthropic HTTP ${res.status}: ${err}`);
    }

    // Read Anthropic SSE
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let currentToolCall = null;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const jsonStr = trimmed.slice(5).trim();
        if (!jsonStr) continue;

        try {
          const event = JSON.parse(jsonStr);
          if (event.type === 'content_block_start') {
            if (event.content_block?.type === 'thinking') {
              onEvent({ type: 'thinking_start' });
            } else if (event.content_block?.type === 'tool_use') {
              currentToolCall = {
                id: event.content_block.id,
                name: event.content_block.name,
                arguments: '',
              };
            }
          } else if (event.type === 'content_block_delta') {
            if (event.delta?.type === 'text_delta') {
              onEvent({ type: 'text', delta: event.delta.text });
            } else if (event.delta?.type === 'thinking_delta') {
              onEvent({ type: 'thinking', delta: event.delta.thinking });
            } else if (event.delta?.type === 'input_json_delta' && currentToolCall) {
              currentToolCall.arguments += event.delta.partial_json;
            }
          } else if (event.type === 'content_block_stop') {
            if (currentToolCall) {
              try {
                const parsedArgs = JSON.parse(currentToolCall.arguments || '{}');
                onEvent({
                  type: 'tool_call',
                  call: {
                    id: currentToolCall.id,
                    name: currentToolCall.name,
                    arguments: parsedArgs,
                  },
                });
              } catch {
                onEvent({
                  type: 'tool_call',
                  call: {
                    id: currentToolCall.id,
                    name: currentToolCall.name,
                    arguments: currentToolCall.arguments,
                  },
                });
              }
              currentToolCall = null;
            }
          } else if (event.type === 'message_delta') {
            if (event.usage) {
              onEvent({
                type: 'usage',
                outputTokens: event.usage.output_tokens,
              });
            }
          }
        } catch {
          // ignore parsing error for non-json ping
        }
      }
    }
  }
}

export class GeminiProvider extends LlmProvider {
  async streamChat(params, onEvent) {
    const { config, systemPrompt, messages, tools, options, signal } = params;
    const model = options?.model || config.defaultModel || 'gemini-2.5-flash';

    if (isImageModel(model)) {
      return await this.handleImageGeneration(params, onEvent, { provider: 'gemini' });
    }
    if (isVideoModel(model)) {
      return await this.handleVideoGeneration(params, onEvent, { provider: 'gemini' });
    }
    const apiKey = config.apiKey;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?key=${apiKey}&alt=sse`;

    const contents = [];
    for (const m of messages) {
      if (m.role === 'assistant') {
        const parts = [];
        if (m.content) parts.push({ text: m.content });
        if (m.toolCalls && m.toolCalls.length > 0) {
          // Gemini thinking models (Gemini 2.5+, 3.x, 4.x) enforce that every functionCall part
          // in conversation history must carry a thoughtSignature.
          // In parallel function calling, Gemini only returns thoughtSignature on the first call,
          // so we locate any existing signature in this assistant turn to share across calls.
          let turnSignature = null;
          for (const tc of m.toolCalls) {
            const rawSig = tc.thoughtSignature || tc.thought_signature;
            if (typeof rawSig === 'string' && rawSig.trim()) {
              turnSignature = rawSig.trim();
              break;
            }
          }
          // If no thought signature was recorded (e.g. from foreign providers, older history,
          // or deterministic tool executions), fallback to the official Google Gemini sentinel
          // 'skip_thought_signature_validator' to satisfy the validator and avoid HTTP 400.
          if (!turnSignature) {
            turnSignature = 'skip_thought_signature_validator';
          }

          for (const tc of m.toolCalls) {
            let argsObj = {};
            if (typeof tc.arguments === 'string') {
              try {
                argsObj = JSON.parse(tc.arguments || '{}');
              } catch {
                argsObj = {};
              }
            } else if (tc.arguments && typeof tc.arguments === 'object') {
              argsObj = tc.arguments;
            }
            const functionCallPart = {
              functionCall: {
                name: tc.name,
                args: argsObj,
              },
            };
            // Gemini (thinking) requires the original thoughtSignature to be
            // preserved on functionCall parts in the conversation history.
            // If missing on a specific parallel call, inherit the turn signature or bypass sentinel.
            const rawSig = tc.thoughtSignature || tc.thought_signature;
            const sig = typeof rawSig === 'string' && rawSig.trim() ? rawSig.trim() : turnSignature;
            functionCallPart.thoughtSignature = sig;
            parts.push(functionCallPart);
          }
        }
        contents.push({ role: 'model', parts: parts.length > 0 ? parts : [{ text: '' }] });
      } else if (m.role === 'tool') {
        let respObj;
        if (typeof m.content === 'object' && m.content !== null) {
          respObj = m.content;
        } else {
          try {
            respObj = JSON.parse(m.content);
          } catch {
            respObj = { output: m.content };
          }
        }
        contents.push({
          role: 'user',
          parts: [
            {
              functionResponse: {
                name: m.toolName || m.name || 'tool',
                response: respObj,
              },
            },
          ],
        });
      } else {
        contents.push({
          role: 'user',
          parts: [{ text: m.content || '' }],
        });
      }
    }

    const body = {
      contents,
      generationConfig: {
        temperature: 0.2,
      },
    };

    if (systemPrompt) {
      body.systemInstruction = {
        parts: [{ text: systemPrompt }],
      };
    }

    if (tools && tools.length > 0) {
      body.tools = [
        {
          functionDeclarations: tools.map(t => ({
            name: t.name,
            description: t.description,
            // Upstream commit f331dd0f (#80):
            // Tool schemas use JSON Schema (including dictionary headers).
            // Gemini's typed `parameters` rejects additionalProperties, throwing HTTP 400.
            // Using `parametersJsonSchema` allows full JSON Schema specification.
            parametersJsonSchema: t.parameters,
          })),
        },
      ];
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });

    if (!res.ok) {
      const err = await res.text();
      if ((res.status === 400 || res.status === 404) && /image|video|generateImages|generateVideos/i.test(err)) {
        onEvent({
          type: 'thinking',
          delta: `⚡ [Auto-Adjust] Gemini returned: "${err.slice(0, 150)}". Auto-adjusting to media generator...\n`,
        });
        if (/video/i.test(err) || isVideoModel(model)) {
          return await this.handleVideoGeneration(params, onEvent, { provider: 'gemini', detectedFromError: true });
        }
        return await this.handleImageGeneration(params, onEvent, { provider: 'gemini', detectedFromError: true });
      }
      throw new Error(`Gemini HTTP ${res.status}: ${err}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let lastThoughtSignature = null;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const jsonStr = trimmed.slice(5).trim();
        if (!jsonStr) continue;

        try {
          const payload = JSON.parse(jsonStr);
          const candidate = payload.candidates?.[0];
          const candSig =
            candidate?.thoughtSignature ??
            candidate?.thought_signature ??
            candidate?.content?.thoughtSignature ??
            candidate?.content?.thought_signature ??
            null;
          if (candSig) lastThoughtSignature = candSig;

          if (candidate?.content?.parts) {
            for (const part of candidate.content.parts) {
              const partSig =
                part.thoughtSignature ??
                part.thought_signature ??
                part.functionCall?.thoughtSignature ??
                part.functionCall?.thought_signature ??
                null;
              if (partSig) lastThoughtSignature = partSig;

              if (part.text) {
                if (part.thought) {
                  onEvent({ type: 'thinking', delta: part.text });
                } else {
                  onEvent({ type: 'text', delta: part.text });
                }
              }
              if (part.functionCall) {
                // Gemini 2.5+ / 3.x (thinking) requires us to echo back the model's
                // thoughtSignature on functionCall parts when resubmitting history.
                // In parallel function calls, Gemini attaches thoughtSignature to the
                // first call part; propagate lastThoughtSignature across all calls in the turn.
                const thoughtSignature = partSig || lastThoughtSignature || undefined;
                onEvent({
                  type: 'tool_call',
                  call: {
                    id: `call_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
                    name: part.functionCall.name,
                    arguments: part.functionCall.args || {},
                    ...(thoughtSignature ? { thoughtSignature } : {}),
                  },
                });
              }
            }
          }
        } catch {
          // ignore
        }
      }
    }
  }
}

/**
 * Universal OpenAI-compatible SSE Stream Parser (handles text, reasoning_content, tool_calls, usage)
 */
async function parseOpenAiSseStream(res, onEvent) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  const toolCallsAcc = {};

  let inThinkTag = false;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed === 'data: [DONE]') continue;
      if (!trimmed.startsWith('data:')) continue;
      const jsonStr = trimmed.slice(5).trim();

      try {
        const parsed = JSON.parse(jsonStr);
        const choice = parsed.choices?.[0];
        const delta = choice?.delta;

        if (delta) {
          // DeepSeek / Qwen reasoning content
          if (delta.reasoning_content) {
            onEvent({ type: 'thinking', delta: delta.reasoning_content });
          }

          // Content delta (may contain <think> tags)
          if (delta.content) {
            let content = delta.content;
            while (content.length > 0) {
              if (!inThinkTag) {
                const thinkStartIdx = content.indexOf('<think>');
                if (thinkStartIdx !== -1) {
                  if (thinkStartIdx > 0) {
                    onEvent({ type: 'text', delta: content.slice(0, thinkStartIdx) });
                  }
                  inThinkTag = true;
                  content = content.slice(thinkStartIdx + 7);
                } else {
                  onEvent({ type: 'text', delta: content });
                  break;
                }
              } else {
                const thinkEndIdx = content.indexOf('</think>');
                if (thinkEndIdx !== -1) {
                  if (thinkEndIdx > 0) {
                    onEvent({ type: 'thinking', delta: content.slice(0, thinkEndIdx) });
                  }
                  inThinkTag = false;
                  content = content.slice(thinkEndIdx + 8);
                } else {
                  onEvent({ type: 'thinking', delta: content });
                  break;
                }
              }
            }
          }

          // Tool calls
          if (delta.tool_calls) {
            for (const tc of delta.tool_calls) {
              const idx = tc.index ?? 0;
              if (!toolCallsAcc[idx]) {
                toolCallsAcc[idx] = {
                  id: tc.id || `call_${idx}`,
                  name: tc.function?.name || '',
                  arguments: '',
                };
              }
              if (tc.id) toolCallsAcc[idx].id = tc.id;
              if (tc.function?.name) toolCallsAcc[idx].name = tc.function.name;
              if (tc.function?.arguments) toolCallsAcc[idx].arguments += tc.function.arguments;
            }
          }
        }

        if (parsed.usage) {
          onEvent({
            type: 'usage',
            inputTokens: parsed.usage.prompt_tokens,
            outputTokens: parsed.usage.completion_tokens,
            totalTokens: parsed.usage.total_tokens,
          });
        }
      } catch {
        // SSE parsing chunk
      }
    }
  }

  // Flush accumulated tool calls
  for (const idx in toolCallsAcc) {
    const tc = toolCallsAcc[idx];
    let parsedArgs = {};
    try {
      parsedArgs = JSON.parse(tc.arguments || '{}');
    } catch {
      parsedArgs = { raw: tc.arguments };
    }
    onEvent({
      type: 'tool_call',
      call: {
        id: tc.id,
        name: tc.name,
        arguments: parsedArgs,
      },
    });
  }
}

export function getProviderInstance(providerType) {
  switch (providerType) {
    case 'ANTHROPIC':
      return new AnthropicProvider();
    case 'GEMINI':
      return new GeminiProvider();
    case 'OPENAI_COMPAT':
    default:
      return new OpenAiCompatProvider();
  }
}
