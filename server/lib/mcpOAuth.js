/**
 * mcpOAuth.js — MCP authorization flow (spec 2025-06-18).
 *
 * Ported from upstream AndroidHarness `McpOAuth.kt`. Implements OAuth
 * 2.1 with PKCE against an authorization server discovered through
 * Protected Resource Metadata (RFC 9728) and Authorization Server Metadata
 * (RFC 8414), self-registering via Dynamic Client Registration (RFC 7591)
 * when available.
 *
 * Flow: HTTP 401 with `WWW-Authenticate: … resource_metadata="…"` ->
 * discover() -> registerClient() -> authorizationUrl() (user approves in
 * a browser) -> exchangeCode() -> store tokens -> reconnect. Expired tokens
 * are refreshed via refreshTokens().
 *
 * This module is transport-agnostic: all HTTP goes through an injected
 * `fetchFn` (defaults to global fetch) so it is unit-testable.
 */
import crypto from 'crypto';
import http from 'http';

export class McpOAuthException extends Error {
  constructor(message) {
    super(message);
    this.name = 'McpOAuthException';
  }
}

export const DEFAULT_REDIRECT_URI = 'windows-harness://mcp/oauth';
// Back-compat alias for legacy importers.
export const REDIRECT_URI = DEFAULT_REDIRECT_URI;

function base64UrlNoPadding(bytes) {
  return Buffer.from(bytes).toString('base64url');
}

export function createVerifier() {
  return base64UrlNoPadding(crypto.randomBytes(48));
}

export function codeChallenge(verifier) {
  return base64UrlNoPadding(crypto.createHash('sha256').update(verifier).digest());
}

export function createState() {
  return createVerifier();
}

function jsonString(obj, key) {
  const v = obj && obj[key];
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function stringArray(el) {
  if (!Array.isArray(el)) return [];
  return el
    .filter(v => typeof v === 'string')
    .map(v => v.trim())
    .filter(Boolean);
}

export function authorizationUrl(ctx, state, challenge, redirectUri = DEFAULT_REDIRECT_URI) {
  const params = [
    ['response_type', 'code'],
    ['client_id', ctx.clientId || ''],
    ['redirect_uri', redirectUri],
    ['state', state],
    ['code_challenge', challenge],
    ['code_challenge_method', 'S256'],
    ['resource', ctx.resource],
  ];
  if (ctx.scopes) params.push(['scope', ctx.scopes]);
  const qs = params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  const sep = ctx.authorizationEndpoint.includes('?') ? '&' : '?';
  return ctx.authorizationEndpoint + sep + qs;
}

async function fetchJson(fetchFn, url) {
  try {
    const res = await fetchFn(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const text = typeof res.text === 'function' ? await res.text() : String(res.body ?? '');
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Follows the discovery chain from a 401 challenge: protected resource
 * metadata -> authorization server metadata. [challengeMetadataUrl] is the
 * `resource_metadata` URL from the WWW-Authenticate header; [serverUrl] seeds
 * the fallback probe when the header omitted it.
 */
export async function discover({ fetchFn = fetch, challengeMetadataUrl, serverUrl }) {
  const candidates = [];
  if (challengeMetadataUrl) candidates.push(challengeMetadataUrl);
  let uri = null;
  try {
    uri = new URL(serverUrl);
  } catch {}
  if (uri) {
    const base = `${uri.protocol}//${uri.host}`;
    candidates.push(`${base}/.well-known/oauth-protected-resource${uri.pathname}`);
    candidates.push(`${base}/.well-known/oauth-protected-resource`);
  }

  let prm = null;
  for (const url of candidates) {
    const j = await fetchJson(fetchFn, url);
    if (j && Array.isArray(j.authorization_servers) && j.authorization_servers.length) {
      prm = j;
      break;
    }
  }
  if (!prm) return null;

  const issuer = stringArray(prm.authorization_servers)[0];
  if (!issuer) return null;

  let asMeta = null;
  const asCandidates = [`${issuer}/.well-known/oauth-authorization-server`];
  try {
    asCandidates.push(`${issuer}/.well-known/oauth-authorization-server${new URL(issuer).pathname}`);
  } catch {}
  for (const url of asCandidates) {
    const j = await fetchJson(fetchFn, url);
    if (j && j.authorization_endpoint && j.token_endpoint) {
      asMeta = j;
      break;
    }
  }
  if (!asMeta) return null;

  const authEndpoint = jsonString(asMeta, 'authorization_endpoint');
  const tokenEndpoint = jsonString(asMeta, 'token_endpoint');
  if (!authEndpoint || !tokenEndpoint) return null;

  const scopes = stringArray(prm.scopes_supported).join(' ') || null;
  return {
    resource: jsonString(prm, 'resource') || serverUrl,
    authorizationEndpoint: authEndpoint,
    tokenEndpoint,
    registrationEndpoint: jsonString(asMeta, 'registration_endpoint'),
    clientId: null,
    clientSecret: null,
    scopes,
    resourceMetadataUrl: challengeMetadataUrl || null,
  };
}

/** Dynamic Client Registration (RFC 7591); fills clientId/clientSecret in place. */
export async function registerClient({ fetchFn = fetch, ctx, redirectUri = DEFAULT_REDIRECT_URI }) {
  if (!ctx.registrationEndpoint) return ctx;
  const body = JSON.stringify({
    client_name: 'Windows Harness',
    redirect_uris: [redirectUri],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    ...(ctx.scopes ? { scope: ctx.scopes } : {}),
  });
  const res = await fetchFn(ctx.registrationEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
  if (!res.ok) {
    const text = (typeof res.text === 'function' ? await res.text() : '').slice(0, 200);
    throw new McpOAuthException(
      `The provider refused app registration (HTTP ${res.status}). ${text || 'Try again, or ask the provider for a client id.'}`,
    );
  }
  const text = typeof res.text === 'function' ? await res.text() : String(res.body ?? '');
  let registered = {};
  try {
    registered = JSON.parse(text);
  } catch {
    throw new McpOAuthException('Registration endpoint returned an unreadable response.');
  }
  return {
    ...ctx,
    clientId: jsonString(registered, 'client_id') || ctx.clientId,
    clientSecret: jsonString(registered, 'client_secret'),
  };
}

async function tokenRequest(fetchFn, ctx, form) {
  const res = await fetchFn(ctx.tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
  });
  const body = typeof res.text === 'function' ? await res.text() : String(res.body ?? '');
  if (!res.ok) {
    let detail = null;
    try {
      const obj = JSON.parse(body);
      detail = jsonString(obj, 'error_description') || jsonString(obj, 'error');
    } catch {}
    throw new McpOAuthException(
      `Token exchange failed (HTTP ${res.status})${detail ? `: ${detail}` : ''}. Try authenticating again.`,
    );
  }
  let obj;
  try {
    obj = JSON.parse(body);
  } catch {
    throw new McpOAuthException('Token endpoint returned an unreadable response.');
  }
  const access = jsonString(obj, 'access_token');
  if (!access) throw new McpOAuthException('Token endpoint returned no access token.');
  const expiresIn = typeof obj.expires_in === 'number' ? obj.expires_in : 0;
  return {
    accessToken: access,
    refreshToken: jsonString(obj, 'refresh_token'),
    expiresAtMs: expiresIn > 0 ? Date.now() + expiresIn * 1000 : null,
  };
}

export async function exchangeCode({ fetchFn = fetch, ctx, code, verifier, redirectUri = DEFAULT_REDIRECT_URI }) {
  return tokenRequest(fetchFn, ctx, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    client_id: ctx.clientId || '',
    ...(ctx.clientSecret ? { client_secret: ctx.clientSecret } : {}),
    code_verifier: verifier,
    resource: ctx.resource,
  });
}

export async function refreshTokens({ fetchFn = fetch, ctx, refreshToken }) {
  return tokenRequest(fetchFn, ctx, {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: ctx.clientId || '',
    ...(ctx.clientSecret ? { client_secret: ctx.clientSecret } : {}),
    resource: ctx.resource,
  });
}

/**
 * Start an ephemeral loopback HTTP callback on 127.0.0.1:<port>/oauth.
 * The Windows analog of upstream's Custom-Tab round-trip: we self-register a
 * localhost redirect URI, so no OS-level custom URL-scheme is needed to get the
 * authorization `code` back into the harness.
 */
export function startLoopbackReceiver({ timeoutMs = 600000 } = {}) {
  return new Promise((resolve, reject) => {
    let handler = null;
    const server = http.createServer((req, res) => {
      let url = null;
      try {
        url = new URL(req.url, 'http://127.0.0.1');
      } catch {}
      if (!url || url.pathname !== '/oauth') {
        res.writeHead(404).end('not found');
        return;
      }
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');
      const error = url.searchParams.get('error');
      if (handler) {
        try {
          handler({ code, state, error });
        } catch {
          /* never let UI errors affect the response */
        }
      }
      const html =
        '<!doctype html><meta charset="utf-8"><title>Authorized</title>' +
        '<body style="font-family:sans-serif;padding:40px;text-align:center">' +
        '<h2>✅ Authorized</h2><p>You can close this window/tab and return to the harness.</p></body>';
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(html);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close();
        reject(new Error('Could not bind loopback OAuth callback.'));
        return;
      }
      resolve({
        port: addr.port,
        redirectUri: `http://127.0.0.1:${addr.port}/oauth`,
        onCallback(fn) {
          handler = fn;
        },
        close() {
          try {
            server.closeAllConnections?.();
          } catch {
            /* already closed */
          }
          try {
            server.close();
          } catch {
            /* already closed */
          }
        },
      });
      // Idle cleanup: never leave a listener open forever if the flow stalls.
      if (timeoutMs > 0) {
        const t = setTimeout(() => {
          try {
            server.close();
          } catch {
            /* already closed */
          }
        }, timeoutMs);
        t.unref();
      }
    });
  });
}

/** True when a stored access token is still valid (30s safety buffer). */
export function accessTokenValid(state, nowMs = Date.now()) {
  return !!state && !!state.accessToken && (state.expiresAtMs == null || nowMs < state.expiresAtMs - 30000);
}
