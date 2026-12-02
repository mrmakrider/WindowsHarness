/**
 * base.js — LlmProvider base class.
 *
 * Part of the Neon P1-2 (llm/router+adapters) decoupling. Extracted verbatim
 * from server/llm/providers.js. The base class owns the shared media-generation
 * helpers (image/video) used by all concrete provider adapters.
 */
/* eslint-disable no-console */
import fs from 'node:fs';
import path from 'node:path';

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

    let storedImageGen = {};
    try {
      const { configManager } = await import('../../config.js');
      storedImageGen = configManager.getSettings().imageGen || {};
    } catch {}
    const overrideImageGen = options?.imageGen && typeof options.imageGen === 'object' ? { ...options.imageGen } : {};
    if (overrideImageGen.apiKey === '•••set•••') delete overrideImageGen.apiKey;
    const imageGen = { ...storedImageGen, ...overrideImageGen };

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

        const size =
          imageGen?.aspectRatio === '16:9'
            ? '1792x1024'
            : imageGen?.aspectRatio === '9:16'
              ? '1024x1792'
              : imageGen?.aspectRatio === '4:3'
                ? '1152x864'
                : imageGen?.aspectRatio === '3:4'
                  ? '864x1152'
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
            const slug =
              prompt
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .slice(0, 32) || 'image';
            const filename = `${slug}-${Date.now()}.${fmt}`;
            const outPath = path.join(outDir, filename);
            fs.writeFileSync(outPath, buf);
            fileRelative = `generated-images/${filename}`;
            success = true;
          }
        }
      } catch (err) {
        console.warn(
          `Direct /v1/images/generations call failed (${err.message}). Falling back to workspace media generator...`,
        );
      }
    }

    // Resilient fallback to workspace media generator
    if (!success) {
      // MAI Image: route through the signed-in Microsoft browser session — never Azure
      // AI Foundry (the CLI --provider mai path requires Foundry credentials).
      if (String(imageGen?.provider || 'auto').toLowerCase() === 'mai') {
        const { generateMaiViaBrowser } = await import(`../../lib/generateMaiWeb.js?t=${Date.now()}`);
        const { getBrowserController } = await import('../../browser/browserController.js');
        const ctrl = getBrowserController(options.userDataDir, process.cwd());
        const r = await generateMaiViaBrowser(ctrl, {
          prompt,
          model: String(model || ''),
          outDir: path.join(process.cwd(), 'generated-images'),
        });
        if (r && r.file) {
          fileRelative = r.file;
          success = true;
        }
      }
      // EzMaker Image: drive the free, no-sign-up web playground.
      if (String(imageGen?.provider || 'auto').toLowerCase() === 'ezmaker') {
        const { generateEzmakerViaBrowser } = await import(`../../lib/generateEzmakerWeb.js?t=${Date.now()}`);
        const { getBrowserController } = await import('../../browser/browserController.js');
        const ctrl = getBrowserController(options.userDataDir, process.cwd());
        const r = await generateEzmakerViaBrowser(ctrl, {
          prompt,
          width: imageGen?.width,
          height: imageGen?.height,
          model: String(model || ''),
          outDir: path.join(process.cwd(), 'generated-images'),
        });
        if (r && r.file) {
          fileRelative = r.file;
          success = true;
        }
      }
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

          const genArgs = [
            'scripts/generate-image.mjs',
            '--prompt',
            prompt,
            '--provider',
            imageGen?.provider || 'auto',
            '--model',
            model,
          ];
          if (imageGen?.width) genArgs.push('--width', String(imageGen.width));
          if (imageGen?.height) genArgs.push('--height', String(imageGen.height));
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
            p.on('close', code =>
              code === 0 ? resolve(stdout) : reject(new Error(stderr.trim() || `exited ${code}`)),
            );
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
      childEnv.VIDEO_CUSTOM_HEADERS =
        typeof videoGen.customHeaders === 'object' ? JSON.stringify(videoGen.customHeaders) : videoGen.customHeaders;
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
