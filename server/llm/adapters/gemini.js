/**
 * gemini.js — GeminiProvider adapter.
 *
 * Extracted verbatim from server/llm/providers.js (Neon P1-2
 * llm/router+adapters decoupling). Talks to the Gemini (generativelanguage)
 * streamGenerateContent endpoint, including thought-signature handling for
 * thinking models.
 */
import { LlmProvider } from './base.js';
import { isImageModel, isVideoModel } from '../catalog.js';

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
    const configuredMax = Number(config.maxTokens);
    if (!Number.isNaN(configuredMax) && configuredMax > 0) {
      body.generationConfig.maxOutputTokens = configuredMax;
    }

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
    let finishReason = null;

    const processLine = line => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) return;
      const jsonStr = trimmed.slice(5).trim();
      if (!jsonStr) return;

      let payload;
      try {
        payload = JSON.parse(jsonStr);
      } catch {
        return;
      }

      if (payload.error) {
        const msg = payload.error.message || JSON.stringify(payload.error);
        throw new Error(`Gemini stream error: ${msg}`);
      }

      if (payload.usageMetadata) {
        onEvent({
          type: 'usage',
          inputTokens: payload.usageMetadata.promptTokenCount || 0,
          outputTokens: payload.usageMetadata.candidatesTokenCount || 0,
          totalTokens: payload.usageMetadata.totalTokenCount || 0,
        });
      }

      const candidate = payload.candidates?.[0];
      if (candidate?.finishReason) {
        finishReason = candidate.finishReason;
      }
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
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        if (buffer.trim()) {
          for (const rem of buffer.split('\n')) {
            processLine(rem);
          }
        }
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        processLine(line);
      }
    }

    onEvent({ type: 'done', finishReason });
  }
}
