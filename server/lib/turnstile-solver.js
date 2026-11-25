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

async function solveWithCapsolver(apiKey, websiteURL, websiteKey, proxy) {
  const task = { websiteURL, websiteKey };
  if (proxy) {
    task.type = 'AntiTurnstileTask';
    task.proxy = proxy;
  } else {
    task.type = 'AntiTurnstileTaskProxyLess';
  }
  const create = await postJson('https://api.capsolver.com/createTask', {
    clientKey: apiKey,
    task,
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

async function solveWithTwoCaptcha(apiKey, websiteURL, websiteKey, proxy) {
  const body = {
    key: apiKey,
    method: 'turnstile',
    sitekey: websiteKey,
    pageurl: websiteURL,
    json: 1,
  };
  if (proxy) {
    body.proxy = proxy;
    body.proxytype = proxy.startsWith('https://') ? 'https' : 'http';
  }
  const create = await postJson('https://2captcha.com/in.php', body);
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

async function solveWithAntiCaptcha(apiKey, websiteURL, websiteKey, proxy) {
  const task = { websiteURL, websiteKey };
  if (proxy) {
    task.type = 'Turnstile';
    task.proxy = proxy;
  } else {
    task.type = 'TurnstileProxyless';
  }
  const create = await postJson('https://api.anticaptcha.com/createTask', {
    clientKey: apiKey,
    task,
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
 * Enumerate the solvers to try, in priority order.
 * - If `provider` is supplied it wins (single candidate).
 * - Else TURNSTILE_SOLVER env is used as the first choice.
 * - Else ("auto") all configured providers are tried in priority order:
 *   capsolver (cheapest / sign-up credit) → 2captcha → anticaptcha.
 * Returns an ordered array of { provider, apiKey, label } for every configured
 * provider (empty when none are configured).
 */
function orderedCandidates(provider, apiKey) {
  const requested = provider && provider !== 'auto' ? String(provider).toLowerCase() : '';
  const keys = {};
  for (const p of SOLVER_PROVIDERS) {
    keys[p] =
      requested === p && apiKey ? String(apiKey).trim() : (process.env[envKeyFor(p)] || '').trim();
  }
  let order = requested ? [requested] : [...SOLVER_PROVIDERS];
  const envSel = (process.env.TURNSTILE_SOLVER || '').toLowerCase().trim();
  if (!requested && envSel && envSel !== 'auto' && SOLVER_PROVIDERS.includes(envSel)) {
    order = [envSel, ...SOLVER_PROVIDERS.filter((p) => p !== envSel)];
  }
  const seen = new Set();
  const out = [];
  for (const p of order) {
    if (seen.has(p)) continue;
    seen.add(p);
    if (keys[p]) out.push({ provider: p, apiKey: keys[p], label: PROVIDER_LABEL[p] });
  }
  return out;
}

async function solveOne(provider, apiKey, websiteURL, websiteKey, proxy) {
  switch (provider) {
    case 'capsolver':
      return solveWithCapsolver(apiKey, websiteURL, websiteKey, proxy);
    case '2captcha':
      return solveWithTwoCaptcha(apiKey, websiteURL, websiteKey, proxy);
    case 'anticaptcha':
      return solveWithAntiCaptcha(apiKey, websiteURL, websiteKey, proxy);
    default:
      throw new Error(`Unsupported Turnstile solver provider: ${provider}`);
  }
}

/**
 * Solve a Cloudflare Turnstile challenge and return the token. Tries every
 * configured solver in priority order ("failover") until one succeeds.
 * @param {{websiteURL:string, websiteKey:string, provider?:string, apiKey?:string}} opts
 * @returns {Promise<{provider:string, token:string}>}
 */
export async function solveTurnstile(opts = {}) {
  if (!opts.websiteKey) throw new Error('websiteKey (Turnstile site key) is required');
  if (!opts.websiteURL) throw new Error('websiteURL is required');

  const candidates = orderedCandidates(opts.provider, opts.apiKey);
  if (!candidates.length) {
    throw new Error(
      'No Turnstile solver API key configured. Set CAPSOLVER_API_KEY, TWOCAPTCHA_API_KEY, ' +
        'or ANTICAPTCHA_API_KEY (provider: ' + (process.env.TURNSTILE_SOLVER || 'auto') +
        ' — to disable use EZMAKER_SKIP_SOLVER=1).',
    );
  }

  const errors = [];
  const proxy = (opts.proxy || process.env.EZMAKER_PROXY_SERVER || '').trim() || undefined;
  for (const c of candidates) {
    try {
      const token = await solveOne(c.provider, c.apiKey, opts.websiteURL, opts.websiteKey, proxy);
      if (!token) throw new Error(`${c.label} returned an empty Turnstile token`);
      return { provider: c.provider, token };
    } catch (err) {
      errors.push(`${c.label}: ${err.message || err}`);
    }
  }
  throw new Error(`All Turnstile solvers failed: ${errors.join(' | ')}`);
}
