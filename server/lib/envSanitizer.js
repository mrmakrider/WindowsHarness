/**
 * lib/envSanitizer.js
 *
 * Reduces the blast radius of a prompt-injection / CLI-tool compromise: when the
 * harness spawns a child process (git, opencode, PowerShell commands, etc.) the
 * child inherits the parent environment by default. That environment contains
 * long-lived API secrets (Gemini, OpenRouter, Anthropic, FAL, HF, image/video
 * gateways, ...). If an attacker can get the agent to run an arbitrary command,
 * that command can read those secrets and exfiltrate them.
 *
 * `sanitizeChildEnv()` returns a *new* environment object with likely-secret
 * variables removed. Everything else (PATH, HOME, LANG, ...) is preserved, so
 * normal child-process behavior is unchanged. This is intentionally conservative:
 * it targets clearly-secret-looking names, not arbitrary variables.
 */

const SECRET_NAME_PATTERN =
  /(_KEY|_SECRET|_TOKEN|_PASSWORD|_PASSWD|_CREDENTIALS?|_PRIVATE_KEY|_PASSPHRASE|_BEARER|_SIGNING_KEY|_CERT|_CERTIFICATE|_AUTH|_AUTH_TOKEN|_API_KEY|_CLIENT_SECRET)$/i;

// Exact-name matches for the well-known providers the harness talks to.
const SECRET_EXACT = new Set([
  'API_KEY',
  'ACCESS_TOKEN',
  'AUTH_TOKEN',
  'SECRET',
  'SECRET_KEY',
  'PASSWORD',
  'PASSWD',
  'PRIVATE_KEY',
  'CLIENT_SECRET',
  'BEARER_TOKEN',
  'GEMINI_API_KEY',
  'GEMINI_ACCESS_TOKEN',
  'OPENROUTER_API_KEY',
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'AZURE_API_KEY',
  'FAL_KEY',
  'FAL_API_KEY',
  'HF_TOKEN',
  'HUGGINGFACE_TOKEN',
  'CF_API_TOKEN',
  'CLOUDFLARE_API_TOKEN',
  'IMAGE_API_KEY',
  'VIDEO_API_KEY',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'GOOGLE_SERVICE_ACCOUNT_KEY',
  'MASTODON_ACCESS_TOKEN',
  'TWITTER_BEARER_TOKEN',
  'GH_TOKEN',
  'GITHUB_TOKEN',
  'GITLAB_TOKEN',
]);

/**
 * Decide whether an environment variable name is likely to hold a secret.
 * @param {string} name
 * @returns {boolean}
 */
export function isSecretKey(name) {
  if (typeof name !== 'string' || name.length === 0) return false;
  const upper = name.toUpperCase();
  if (SECRET_EXACT.has(upper)) return true;
  return SECRET_NAME_PATTERN.test(upper);
}

/**
 * Return a shallow copy of `env` with secret-looking variables removed.
 * When called without an argument, `process.env` is sanitized.
 * @param {Record<string,string|undefined>} [env]
 * @returns {Record<string,string|undefined>}
 */
export function sanitizeChildEnv(env = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(env ?? {})) {
    if (isSecretKey(k)) continue;
    out[k] = v;
  }
  return out;
}
