/**
 * httpMcpClient.js — remote MCP transports over HTTP.
 *
 * Two transports, mirroring upstream `McpTransport.kt`:
 *
 *  1. `StreamableHttpMcpTransport` — the MCP Streamable HTTP transport
 *     (spec 2025-03-26+). One HTTP POST per JSON-RPC message to a single
 *     endpoint; responses come back as application/json or an SSE stream.
 *     The `Mcp-Session-Id` header issued at `initialize` is replayed on
 *     every later request.
 *
 *  2. `SseLegacyMcpTransport` — the deprecated HTTP+SSE transport
 *     (2024-11-05). A persistent GET SSE stream delivers server messages;
 *     the first `endpoint` event names the URL that client messages are
 *     POSTed to. Still served by many remote servers.
 *
 * Both detect the MCP OAuth challenge (HTTP 401 + `WWW-Authenticate`
 * with `resource_metadata`) and surface it as `McpAuthRequiredError`, so
 * the manager can flip the server to an `auth` state.
 */

const DEFAULT_PROTOCOL_VERSION = '2025-06-18';

export class McpAuthRequiredError extends Error {
  constructor(resourceMetadataUrl, message) {
    super(message || 'The MCP server requires authorization (HTTP 401).');
    this.name = 'McpAuthRequiredError';
    this.resourceMetadataUrl = resourceMetadataUrl || null;
  }
}

function extractResourceMetadata(wwwAuthenticate) {
  if (!wwwAuthenticate) return null;
  const m = /resource_metadata="([^"]+)"/.exec(wwwAuthenticate);
  return m ? m[1] : null;
}

function sseEvents(body) {
  const out = [];
  let event = null;
  let data = '';
  const flush = () => {
    if (data) out.push([event, data]);
    event = null;
    data = '';
  };
  String(body)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .forEach(line => {
      if (line === '') flush();
      else if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) {
        if (data) data += '\n';
        data += line.slice(5).replace(/^ /, '');
      }
    });
  flush();
  return out;
}

export class StreamableHttpMcpTransport {
  constructor({ url, auth = null, headers = {}, fetchFn, protocolVersion } = {}) {
    this.url = url;
    this.auth = auth;
    this.baseHeaders = headers;
    this.fetchFn = fetchFn || ((...args) => fetch(...args));
    this.protocolVersion = protocolVersion || DEFAULT_PROTOCOL_VERSION;
    this.sessionId = null;
    this.onMessage = null;
    this.onError = null;
    this.started = false;
    this.closed = false;
  }

  start() {
    this.started = true;
  }

  processAlive() {
    return !this.closed;
  }

  _buildHeaders() {
    const h = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': this.protocolVersion,
      ...this.baseHeaders,
    };
    if (this.auth && this.auth.kind === 'bearer' && this.auth.token) {
      h.Authorization = `Bearer ${this.auth.token}`;
    }
    if (this.sessionId) {
      h['Mcp-Session-Id'] = this.sessionId;
    }
    return h;
  }

  async _parseResponse(res) {
    const get = k => (typeof res.headers?.get === 'function' ? res.headers.get(k) : null);
    const contentType = (get('content-type') || '').toLowerCase();
    let text;
    if (typeof res.text === 'function') {
      text = await res.text();
    } else {
      text = String(res.body ?? '');
    }
    if (contentType.includes('text/event-stream')) {
      for (const [event, data] of sseEvents(text)) {
        if (event === 'endpoint') continue;
        try {
          return JSON.parse(data);
        } catch {
          /* keep scanning */
        }
      }
      return null;
    }
    if (!text.trim()) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  send(payload) {
    if (this.closed) return;
    const isRequest = payload && payload.id !== undefined;

    this.fetchFn(this.url, {
      method: 'POST',
      headers: this._buildHeaders(),
      body: JSON.stringify(payload),
    })
      .then(async res => {
        const get = k => (typeof res.headers?.get === 'function' ? res.headers.get(k) : null);
        if (res.status === 401) {
          throw new McpAuthRequiredError(
            extractResourceMetadata(get('www-authenticate')),
            'The MCP server requires authorization (HTTP 401).',
          );
        }
        if (!res.ok) {
          throw new Error(`MCP HTTP ${res.status} ${res.statusText || ''}`);
        }
        const sid = get('mcp-session-id');
        if (sid) this.sessionId = sid;

        if (!isRequest || res.status === 202) {
          return; // notification / no content
        }
        const msg = await this._parseResponse(res);
        if (msg && this.onMessage) this.onMessage(msg);
      })
      .catch(err => {
        if (this.onError) this.onError(err);
      });
  }

  close() {
    this.closed = true;
  }
}

export class SseLegacyMcpTransport {
  constructor({ url, auth = null, headers = {}, fetchFn, protocolVersion } = {}) {
    this.url = url;
    this.auth = auth;
    this.baseHeaders = headers;
    this.fetchFn = fetchFn || ((...args) => fetch(...args));
    this.protocolVersion = protocolVersion || DEFAULT_PROTOCOL_VERSION;
    this.onMessage = null;
    this.onError = null;
    this.postUrl = null;
    this.closed = false;
    this._endpointReady = null;
    this._abort = null;
  }

  _buildHeaders() {
    const h = {
      Accept: 'text/event-stream',
      'MCP-Protocol-Version': this.protocolVersion,
      ...this.baseHeaders,
    };
    if (this.auth && this.auth.kind === 'bearer' && this.auth.token) {
      h.Authorization = `Bearer ${this.auth.token}`;
    }
    return h;
  }

  /**
   * Opens the persistent GET SSE stream and waits (up to 15s) for the
   * server to announce its message endpoint. Resolves once ready.
   */
  async start() {
    if (this.closed) throw new Error('MCP SSE transport is closed');
    const ctrl = new AbortController();
    this._abort = ctrl;
    const res = await this.fetchFn(this.url, {
      method: 'GET',
      headers: this._buildHeaders(),
      signal: ctrl.signal,
    });
    if (res.status === 401) {
      const ww = typeof res.headers?.get === 'function' ? res.headers.get('www-authenticate') : null;
      throw new McpAuthRequiredError(extractResourceMetadata(ww), 'The MCP server requires authorization (HTTP 401).');
    }
    if (!res.ok) {
      throw new Error(`MCP SSE endpoint returned HTTP ${res.status} ${res.statusText || ''}`);
    }
    const reader = res.body && typeof res.body.getReader === 'function' ? res.body.getReader() : null;
    if (!reader) {
      throw new Error('MCP SSE endpoint returned no readable body');
    }

    const endpointDeferred = {};
    endpointDeferred.promise = new Promise((resolve, reject) => {
      endpointDeferred.resolve = resolve;
      endpointDeferred.reject = reject;
    });
    this._endpointReady = endpointDeferred;

    const decoder = new TextDecoder();
    let buffer = '';
    const handleLine = line => {
      const t = line.trim();
      if (t === '') return;
      if (t.startsWith('event:')) {
        // Track the last event name so the next data line is contextual.
        this._lastEvent = t.slice(6).trim();
        return;
      }
      if (t.startsWith('data:')) {
        const data = t.slice(5).replace(/^ /, '');
        if (this._lastEvent === 'endpoint') {
          this.postUrl = resolveUrl(this.url, data);
          this._lastEvent = null;
          endpointDeferred.resolve();
          return;
        }
        this._lastEvent = null;
        try {
          const msg = JSON.parse(data);
          if (msg && msg.id !== undefined && this.onMessage) this.onMessage(msg);
        } catch {
          /* ignore non-JSON SSE data */
        }
      }
    };

    this._pump = (async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let nl;
          while ((nl = buffer.indexOf('\n')) !== -1) {
            const line = buffer.slice(0, nl);
            buffer = buffer.slice(nl + 1);
            handleLine(line);
          }
        }
      } catch (err) {
        if (!this.closed && this.onError) this.onError(err);
      } finally {
        if (!endpointDeferred.settled) {
          endpointDeferred.settled = true;
          endpointDeferred.reject(new Error('MCP SSE stream closed before endpoint announcement'));
        }
      }
    })();

    // Wait for the endpoint announcement (max 15s), mirroring upstream.
    const timer = setTimeout(() => {
      if (!endpointDeferred.settled) {
        endpointDeferred.settled = true;
        endpointDeferred.reject(new Error('MCP SSE server did not announce its message endpoint within 15s'));
      }
    }, 15000);
    try {
      await endpointDeferred.promise;
      endpointDeferred.settled = true;
    } finally {
      clearTimeout(timer);
    }
  }

  async send(message) {
    const target = this.postUrl;
    if (!target) {
      if (this._endpointReady) {
        try {
          await this._endpointReady.promise;
        } catch (err) {
          throw err;
        }
      }
      if (!this.postUrl) throw new Error('MCP server has not announced its message endpoint yet');
    }
    if (this.closed) return;
    const h = {
      'Content-Type': 'application/json',
      'MCP-Protocol-Version': this.protocolVersion,
      ...this.baseHeaders,
    };
    if (this.auth && this.auth.kind === 'bearer' && this.auth.token) {
      h.Authorization = `Bearer ${this.auth.token}`;
    }
    const res = await this.fetchFn(target, {
      method: 'POST',
      headers: h,
      body: JSON.stringify(message),
    });
    if (res.status === 401) {
      const ww = typeof res.headers?.get === 'function' ? res.headers.get('www-authenticate') : null;
      throw new McpAuthRequiredError(extractResourceMetadata(ww), 'The MCP server requires authorization (HTTP 401).');
    }
    if (!res.ok) {
      throw new Error(`MCP HTTP ${res.status} ${res.statusText || ''}`);
    }
    // The response, if any, arrives on the SSE stream.
  }

  processAlive() {
    return !this.closed && !!this.postUrl;
  }

  close() {
    this.closed = true;
    if (this._abort) {
      try {
        this._abort.abort();
      } catch {}
    }
  }
}

function resolveUrl(base, ref) {
  try {
    return new URL(ref, base).toString();
  } catch {
    return ref;
  }
}
