import test from 'node:test';
import assert from 'node:assert/strict';

function jsonRes(obj) {
  return { ok: true, json: async () => obj };
}

test('SOLVER_PROVIDERS is exported', async () => {
  const { SOLVER_PROVIDERS } = await import('../server/lib/turnstile-solver.js');
  assert.deepEqual(SOLVER_PROVIDERS, ['capsolver', '2captcha', 'anticaptcha']);
});

test('solveTurnstile (capsolver) posts the correct task and returns the token', async () => {
  const { solveTurnstile } = await import('../server/lib/turnstile-solver.js');
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push({ url: String(url), opts });
    const u = String(url);
    if (u.includes('/createTask')) return jsonRes({ errorId: 0, taskId: 'task-1' });
    if (u.includes('/getTaskResult')) return jsonRes({ status: 'ready', solution: { token: 'VALID_TOKEN' } });
    throw new Error('unexpected fetch url ' + u);
  };
  try {
    const res = await solveTurnstile({
      websiteURL: 'https://ezmaker.ai/ai-image-generator',
      websiteKey: '0x4AAAAAAEut90OkT48pQ9ZJ',
      provider: 'capsolver',
      apiKey: 'ck_test',
    });
    assert.equal(res.provider, 'capsolver');
    assert.equal(res.token, 'VALID_TOKEN');
    const createCall = calls.find((c) => c.url.includes('/createTask'));
    assert.ok(createCall, 'expected a createTask call');
    const body = JSON.parse(createCall.opts.body);
    assert.equal(body.clientKey, 'ck_test');
    assert.equal(body.task.type, 'AntiTurnstileTaskProxyLess');
    assert.equal(body.task.websiteKey, '0x4AAAAAAEut90OkT48pQ9ZJ');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('solveTurnstile (anticaptcha) returns the token', async () => {
  const { solveTurnstile } = await import('../server/lib/turnstile-solver.js');
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/createTask')) return jsonRes({ errorId: 0, taskId: 't-9' });
    if (u.includes('/getTaskResult')) return jsonRes({ status: 'ready', solution: { token: 'ANTI_TOKEN' } });
    throw new Error('unexpected fetch url ' + u);
  };
  try {
    const res = await solveTurnstile({
      websiteURL: 'https://ezmaker.ai',
      websiteKey: '0x4AAAAAAEut90OkT48pQ9ZJ',
      provider: 'anticaptcha',
      apiKey: 'ak_test',
    });
    assert.equal(res.token, 'ANTI_TOKEN');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('solveTurnstile fails over to the next configured provider when the first errors', async () => {
  const { solveTurnstile } = await import('../server/lib/turnstile-solver.js');
  const realFetch = globalThis.fetch;
  const prev = {
    capsolver: process.env.CAPSOLVER_API_KEY,
    two: process.env.TWOCAPTCHA_API_KEY,
    anti: process.env.ANTICAPTCHA_API_KEY,
    sel: process.env.TURNSTILE_SOLVER,
  };
  delete process.env.TURNSTILE_SOLVER;
  process.env.CAPSOLVER_API_KEY = 'bad_capsolver_key';
  process.env.TWOCAPTCHA_API_KEY = 'good_2captcha_key';
  delete process.env.ANTICAPTCHA_API_KEY;

  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('api.capsolver.com/createTask')) {
      // Capsolver hard-fails for this account/task.
      return jsonRes({ errorId: 7, errorDescription: 'account restricted' });
    }
    if (u.includes('2captcha.com/in.php')) return jsonRes({ status: 1, request: 'ID-9' });
    if (u.includes('2captcha.com/res.php')) return jsonRes({ status: 1, request: 'FAILOVER_TOKEN' });
    throw new Error('unexpected fetch url ' + u);
  };

  try {
    const res = await solveTurnstile({
      websiteURL: 'https://ezmaker.ai/ai-image-generator',
      websiteKey: '0x4AAAAAAEut90OkT48pQ9ZJ',
    });
    assert.equal(res.provider, '2captcha');
    assert.equal(res.token, 'FAILOVER_TOKEN');
  } finally {
    globalThis.fetch = realFetch;
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('solveTurnstile throws when no solver API key is configured', async () => {
  const { solveTurnstile } = await import('../server/lib/turnstile-solver.js');
  const prev = {
    capsolver: process.env.CAPSOLVER_API_KEY,
    two: process.env.TWOCAPTCHA_API_KEY,
    anti: process.env.ANTICAPTCHA_API_KEY,
    sel: process.env.TURNSTILE_SOLVER,
  };
  delete process.env.CAPSOLVER_API_KEY;
  delete process.env.TWOCAPTCHA_API_KEY;
  delete process.env.ANTICAPTCHA_API_KEY;
  delete process.env.TURNSTILE_SOLVER;
  try {
    await assert.rejects(
      () => solveTurnstile({ websiteURL: 'https://ezmaker.ai', websiteKey: 'k' }),
      /No Turnstile solver API key configured/,
    );
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
