/**
 * lib/turnstile-solver.js
 *
 * Pluggable Cloudflare Turnstile CAPTCHA solver for the browser-driven image
 * providers (e.g. EzMaker). When the playground raises its "Security
 * verification" modal, the generator calls solveTurnstile() to obtain a valid
 * single-use token from a third-party solving API, then injects it into the
 * hidden `input[name=cf-turnstile-response]` field so the site's backend
 * verification succeeds.
 *
 * Supported providers (choose via TURNSTILE_SOLVER or `provider`):
 *   - capsolver      (https://capsolver.com)           CAPSOLVER_API_KEY
 *   - 2captcha       (https://2captcha.com)            TWOCAPTCHA_API_KEY
 *   - anticaptcha    (https://anti-captcha.com)        ANTICAPTCHA_API_KEY
 */
const SLEEP = (ms) => new Promise((r) => setTimeout(r, ms));

export const SOLVER_PROVIDERS = ['capsolver', '2captcha', 'anticaptcha'];

const PROVIDER_LABEL = {
  capsolver: 'Capsolver',
  '2captcha': '2Captcha',
  anticaptcha: 'AntiCaptcha',
};

function envKeyFor(provider) {
  switch (provider) {
    case 'capsolver':
      return 'CAPSOLVER_API_KEY';
    case '2captcha':
      return 'TWOCAPTCHA_API_KEY';
    case 'anticaptcha':
      return 'ANTICAPTCHA_API_KEY';
    default:
      return null;
  }
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`solver API returned HTTP ${res.status}`);
  const data = await res.json().catch(() => ({}));
  if (data.errorId) {
    throw new Error(`[${data.errorId}] ${data.errorDescription || data.errorCode || 'solver error'}`);
  }
  return data;
}

async function solveWithCapsolver(apiKey, websiteURL, websiteKey) {
  const create = await postJson('https://api.capsolver.com/createTask', {
    clientKey: apiKey,
    task: { type: 'AntiTurnstileTaskProxyLess', websiteURL, websiteKey },
  });
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const r = await postJson('https://api.capsolver.com/getTaskResult', {
      clientKey: apiKey,
      taskId: create.taskId,
    });
    if (r.status === 'ready') return r.solution && r.solution.token;
    if (r.status === 'failed') throw new Error('Capsolver failed: ' + (r.errorDescription || 'unknown'));
    await SLEEP(3000);
  }
  throw new Error('Capsolver timed out');
}

async function solveWithTwoCaptcha(apiKey, websiteURL, websiteKey) {
  const create = await postJson('https://2captcha.com/in.php', {
    key: apiKey,
    method: 'turnstile',
    sitekey: websiteKey,
    pageurl: websiteURL,
    json: 1,
  });
  if (create.status !== 1) {
    throw new Error('2Captcha create error: ' + (create['error-text'] || create.request || 'unknown'));
  }
  const id = create.request;
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const url =
      `https://2captcha.com/res.php?key=${encodeURIComponent(apiKey)}&action=get&id=${encodeURIComponent(id)}&json=1`;
    const r = await (await fetch(url)).json().catch(() => ({}));
    if (r.status === 1) return r.request;
    if (r.request === 'CAPCHA_NOT_READY') {
      await SLEEP(3000);
      continue;
    }
    throw new Error('2Captcha: ' + (r.request || 'unknown error'));
  }
  throw new Error('2Captcha timed out');
}

async function solveWithAntiCaptcha(apiKey, websiteURL, websiteKey) {
  const create = await postJson('https://api.anticaptcha.com/createTask', {
    clientKey: apiKey,
    task: { type: 'TurnstileProxyless', websiteURL, websiteKey },
  });
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const r = await postJson('https://api.anticaptcha.com/getTaskResult', {
      clientKey: apiKey,
      taskId: create.taskId,
    });
    if (r.status === 'ready') return r.solution && r.solution.token;
    if (r.status === 'failed') throw new Error('AntiCaptcha failed: ' + (r.errorDescription || 'unknown'));
    await SLEEP(3000);
  }
  throw new Error('AntiCaptcha timed out');
}

/**
 * Resolve the effective provider + API key.
 * - If `provider` is supplied it wins.
 * - Else TURNSTILE_SOLVER env is used.
 * - Else ("auto") the first configured provider wins.
 * Returns { provider, apiKey, label } or throws if none configured.
 */
function resolveSolver(provider, apiKey) {
  const candidates = provider && provider !== 'auto' ? [provider] : SOLVER_PROVIDERS;
  for (const cand of candidates) {
    const key =
      (provider && provider !== 'auto' && apiKey) ||
      process.env[envKeyFor(cand)] ||
      '';
    if (key && key.trim()) {
      return { provider: cand, apiKey: key.trim(), label: PROVIDER_LABEL[cand] };
    }
  }
  const envKey = process.env.TURNSTILE_SOLVER;
  throw new Error(
    'No Turnstile solver API key configured. Set CAPSOLVER_API_KEY, TWOCAPTCHA_API_KEY, ' +
      `or ANTICAPTCHA_API_KEY (provider: ${envKey || 'auto'} ${` — to disable use EZMAKER_SKIP_SOLVER=1`}).`,
  );
}

/**
 * Solve a Cloudflare Turnstile challenge and return the token.
 * @param {{websiteURL:string, websiteKey:string, provider?:string, apiKey?:string}} opts
 * @returns {Promise<{provider:string, token:string}>}
 */
export async function solveTurnstile(opts = {}) {
  if (!opts.websiteKey) throw new Error('websiteKey (Turnstile site key) is required');
  if (!opts.websiteURL) throw new Error('websiteURL is required');

  const { provider, apiKey } = resolveSolver(opts.provider, opts.apiKey);
  let token;
  switch (provider) {
    case 'capsolver':
      token = await solveWithCapsolver(apiKey, opts.websiteURL, opts.websiteKey);
      break;
    case '2captcha':
      token = await solveWithTwoCaptcha(apiKey, opts.websiteURL, opts.websiteKey);
      break;
    case 'anticaptcha':
      token = await solveWithAntiCaptcha(apiKey, opts.websiteURL, opts.websiteKey);
      break;
    default:
      throw new Error(`Unsupported Turnstile solver provider: ${provider}`);
  }
  if (!token) throw new Error(`${provider} returned an empty Turnstile token`);
  return { provider, token };
}
