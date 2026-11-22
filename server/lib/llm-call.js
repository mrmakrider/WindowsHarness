/**
 * llm-call.js — Resilient free-LLM caller for the harness.
 * Runs a fallback chain (OpenRouter Nemotron -> Gemini Flash -> Cloudflare)
 * with retry/backoff on rate limits, so a throttled provider degrades
 * gracefully instead of stalling the project.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = process.cwd();

function loadEnv() {
  const out = {};
  const p = path.join(root, '.env');
  if (fs.existsSync(p)) {
    for (const line of fs.readFileSync(p, 'utf-8').split(/\r?\n/)) {
      const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (m) out[m[1]] = m[2].trim();
    }
  }
  return out;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

function buildProviders(env) {
  const list = [];
  if (env.OPENROUTER_API_KEY) {
    list.push({
      name: 'openrouter/nemotron-3-ultra-550b:free',
      call: async (prompt, maxTokens) => {
        const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'nvidia/nemotron-3-ultra-550b-a55b:free',
            messages: [{ role: 'user', content: prompt }],
            max_tokens: maxTokens || 1500,
          }),
          signal: AbortSignal.timeout(45000),
        });
        return { status: r.status, json: await r.json() };
      },
      parse: j => j?.choices?.[0]?.message?.content || '',
    });
  }
  if (env.GEMINI_API_KEY) {
    list.push({
      name: 'gemini/gemini-2.5-flash',
      call: async (prompt, maxTokens) => {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${env.GEMINI_API_KEY}`;
        const r = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { maxOutputTokens: maxTokens || 1500 },
          }),
          signal: AbortSignal.timeout(45000),
        });
        return { status: r.status, json: await r.json() };
      },
      parse: j => j?.candidates?.[0]?.content?.parts?.map(p => p.text).join('') || '',
    });
  }
  // Microsoft MAI (Foundry / Azure AI Inference) — OpenAI-compatible /mai/v1.
  if (env.MAI_FOUNDRY_ENDPOINT || env.MAI_FOUNDRY_KEY) {
    let maiBase = (env.MAI_FOUNDRY_ENDPOINT || '').trim().replace(/\/+$/, '');
    if (maiBase && !maiBase.includes('/mai/v1')) maiBase += '/mai/v1';
    const maiKey = (env.MAI_FOUNDRY_KEY || '').trim();
    const entraToken = (env.AZURE_ENTRA_TOKEN || '').trim();
    if (maiBase && (maiKey || entraToken)) {
      list.push({
        name: 'microsoft/mai-thinking-1',
        call: async (prompt, maxTokens) => {
          const headers = { 'Content-Type': 'application/json' };
          if (entraToken) headers['Authorization'] = `Bearer ${entraToken}`;
          else headers['api-key'] = maiKey;
          const r = await fetch(`${maiBase}/chat/completions`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              model: 'mai-thinking-1',
              messages: [{ role: 'user', content: prompt }],
              max_completion_tokens: maxTokens || 1500,
            }),
            signal: AbortSignal.timeout(45000),
          });
          return { status: r.status, json: await r.json() };
        },
        parse: j => j?.choices?.[0]?.message?.content || '',
      });
    }
  }

  const statusFile = path.join(root, 'oc-free-status.json');
  let ocUsable = [];
  try {
    const s = JSON.parse(fs.readFileSync(statusFile, 'utf-8'));
    ocUsable = Array.isArray(s?.usable) ? s.usable : [];
  } catch {
    ocUsable = [];
  }

  // opencode gateway free models (auto-added when the probe marks them usable)
  if (ocUsable.length) {
    let ocKey = '';
    try {
      ocKey =
        JSON.parse(fs.readFileSync(path.join(os.homedir(), '.local', 'share', 'opencode', 'auth.json'), 'utf-8'))
          ?.opencode?.key || '';
    } catch {
      /* ignore */
    }
    if (ocKey) {
      for (const id of ocUsable) {
        list.push({
          name: `opencode/${id}`,
          call: async (prompt, maxTokens) => {
            const r = await fetch('https://opencode.ai/inference/openai/v1/chat/completions', {
              method: 'POST',
              headers: { Authorization: `Bearer ${ocKey}`, 'Content-Type': 'application/json' },
              body: JSON.stringify({
                model: id,
                messages: [{ role: 'user', content: prompt }],
                max_tokens: maxTokens || 1500,
              }),
              signal: AbortSignal.timeout(45000),
            });
            return { status: r.status, json: await r.json() };
          },
          parse: j => j?.choices?.[0]?.message?.content || '',
        });
      }
    }
  }

  if (env.CF_API_TOKEN && env.CF_ACCOUNT_ID) {
    list.push({
      name: 'cloudflare/mistral-7b-instruct-v0.2-lora',
      call: async (prompt, maxTokens) => {
        const url = `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/ai/v1/chat/completions`;
        const r = await fetch(url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${env.CF_API_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: '@cf/mistral/mistral-7b-instruct-v0.2-lora',
            messages: [{ role: 'user', content: prompt }],
            max_tokens: maxTokens || 800,
          }),
          signal: AbortSignal.timeout(40000),
        });
        return { status: r.status, json: await r.json() };
      },
      parse: j => j?.choices?.[0]?.message?.content || '',
    });
  }
  return list;
}

/**
 * Ask an LLM with resilience.
 * @param {string} prompt
 * @param {{maxTokens?:number}} opts
 * @returns {Promise<{ok:boolean, provider?:string, text?:string, errors?:string[]}>}
 */
export async function callResilient(prompt, opts = {}) {
  const env = loadEnv();
  const providers = buildProviders(env);
  const maxTokens = opts.maxTokens;
  const errors = [];

  for (const p of providers) {
    let attempt = 0;
    while (attempt < 3) {
      attempt++;
      try {
        const res = await p.call(prompt, maxTokens);
        if (res.status === 200) {
          const text = p.parse(res.json);
          if (text.trim()) return { ok: true, provider: p.name, text: text.trim() };
          errors.push(`${p.name}: empty response`);
          break;
        }
        const errMsg = JSON.stringify(res.json?.error || res.json).slice(0, 180);
        if (res.status === 429) {
          errors.push(`${p.name}: 429 (retry ${attempt})`);
          await sleep(2000 * attempt);
          continue;
        }
        errors.push(`${p.name}: ${res.status} ${errMsg}`);
        break;
      } catch (e) {
        errors.push(`${p.name}: exception ${e.message}`);
        break;
      }
    }
  }
  return { ok: false, provider: 'none', errors };
}
