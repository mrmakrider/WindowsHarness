/**
 * mcpClient.js — Minimal Model Context Protocol (MCP) client over stdio
 * and streamable HTTP.
 *
 * Implements the parts of the MCP protocol needed to let the harness
 * consume tools exposed by external MCP servers (e.g. GitHub, SQLite,
 * fetch, or any custom server):
 *
 *   - JSON-RPC 2.0 over newline-delimited JSON on stdin/stdout
 *   - `initialize` handshake (with a hard timeout, see handshakeTimeoutMs)
 *   - `tools/list`  -> discover tools
 *   - `tools/call`  -> invoke a tool
 *
 * The transport is dependency-injectable so the client can be unit
 * tested against a scripted mock without spawning a real process.
 *
 * Hardening ported from upstream AndroidHarness `McpConnection.kt`:
 *   - handshake timeout (default 15s) so a silent/stuck server fails
 *     fast with a useful error instead of hanging forever
 *   - process-liveness tracking (processAlive) so a crashed stdio child
 *     is detected and never leaves a stale "connected" state
 *   - per-request timeout support
 */

import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { StreamableHttpMcpTransport, SseLegacyMcpTransport } from './httpMcpClient.js';

/**
 * Windows: child_process.spawn cannot exec `.cmd`/`.bat` shims directly
 * (e.g. `npx`, `uvx`). Resolve the bare command to a real file via PATH +
 * PATHEXT, then route `.cmd`/`.bat` through `cmd.exe /c`.
 */
function resolveWinExecutable(cmd) {
  if (!cmd) return null;
  if (cmd.includes('/') || cmd.includes('\\') || path.extname(cmd)) {
    return fs.existsSync(cmd) ? cmd : null;
  }
  const exts = (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean);
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const ext of exts) {
      const full = path.join(dir, cmd + ext);
      if (fs.existsSync(full)) return full;
    }
  }
  return null;
}

function resolveSpawnCommand(cmd, args) {
  if (process.platform !== 'win32') return { command: cmd, args };
  const resolved = resolveWinExecutable(cmd);
  if (!resolved) return { command: cmd, args };
  if (/\.(cmd|bat)$/i.test(resolved)) {
    const comspec = process.env.ComSpec || 'cmd.exe';
    // Pass the resolved command as its own argv element; child_process quotes
    // it only if it contains whitespace, which is exactly what cmd.exe expects.
    return { command: comspec, args: ['/d', '/s', '/c', resolved, ...args] };
  }
  return { command: resolved, args };
}

export class JsonRpcError extends Error {
  constructor(message, code = -32000, data = undefined) {
    super(message);
    this.name = 'JsonRpcError';
    this.code = code;
    this.data = data;
  }
}

/** Rejects [promise] with [timeoutError] if it does not settle within [ms]. */
function withTimeout(promise, ms, timeoutError) {
  if (!ms || ms <= 0) return promise;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(timeoutError), ms);
    promise.then(
      v => {
        clearTimeout(timer);
        resolve(v);
      },
      e => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/**
 * stdio transport: spawns a child process and exchanges newline-
 * delimited JSON-RPC messages.
 */
export class StdioMcpTransport {
  constructor({ command, args = [], env = {}, cwd }) {
    this.command = command;
    this.args = args;
    this.env = env;
    this.cwd = cwd;
    this.child = null;
    this.buffer = '';
    this.onMessage = null; // callback(message)
    this.onStderr = null; // callback(line)
    this.onExit = null; // callback(code)
    this.onError = null; // callback(err)
  }

  start() {
    const { command, args } = resolveSpawnCommand(this.command, this.args);
    this.child = spawn(command, args, {
      cwd: this.cwd,
      env: { ...process.env, ...this.env },
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    this.child.stdout.on('data', chunk => {
      this.buffer += chunk.toString('utf-8');
      let idx;
      while ((idx = this.buffer.indexOf('\n')) !== -1) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          this.onMessage && this.onMessage(msg);
        } catch (e) {
          // Ignore non-JSON diagnostic lines on stdout.
        }
      }
    });

    this.child.stderr.on('data', chunk => {
      const text = chunk.toString('utf-8');
      for (const line of text.split(/\r?\n/)) {
        if (line.trim()) this.onStderr && this.onStderr(line);
      }
    });

    this.child.on('error', err => {
      this.onError && this.onError(err);
    });

    this.child.on('exit', code => {
      this.onExit && this.onExit(code);
    });
  }

  /** True while the child process exists and is still running. */
  processAlive() {
    return !!(this.child && typeof this.child.pid === 'number' && this.child.exitCode === null && !this.child.killed);
  }

  send(payload) {
    if (!this.child || this.child.stdin.destroyed) {
      throw new Error('MCP transport not running');
    }
    this.child.stdin.write(JSON.stringify(payload) + '\n');
  }

  close() {
    if (this.child) {
      try {
        this.child.stdin.end();
      } catch (e) {}
      try {
        this.child.kill();
      } catch (e) {}
      this.child = null;
    }
  }
}

/**
 * High-level MCP client.
 * @param {object} opts
 * @param {string} opts.id
 * @param {string} opts.command
 * @param {string[]} [opts.args]
 * @param {object} [opts.env]
 * @param {string} [opts.cwd]
 * @param {number} [opts.handshakeTimeoutMs] timeout for the initialize handshake (default 15000)
 * @param {StdioMcpTransport} [opts.transport] injectable transport
 */
export class McpClient {
  constructor(opts) {
    this.id = opts.id;
    this.name = opts.name || opts.id;
    this.command = opts.command;
    this.args = opts.args || [];
    this.env = opts.env || {};
    this.cwd = opts.cwd;
    this.url = opts.url;
    this.auth = opts.auth || null;
    this.headers = opts.headers || {};
    this.transportType = opts.transportType || (opts.url ? 'http' : 'stdio');
    this.transport = opts.transport || null;
    this.handshakeTimeoutMs = opts.handshakeTimeoutMs || 15000;
    this.protocolVersion = opts.protocolVersion || '2024-11-05';
    this.nextId = 1;
    this.pending = new Map();
    this.tools = [];
    this.connected = false;
    this._closed = false;
  }

  _makeTransport() {
    if (this.transport) return this.transport;
    if (this.url) {
      if (this.transportType === 'sse') {
        return new SseLegacyMcpTransport({
          url: this.url,
          auth: this.auth,
          headers: this.headers,
          protocolVersion: this.protocolVersion,
        });
      }
      return new StreamableHttpMcpTransport({
        url: this.url,
        auth: this.auth,
        headers: this.headers,
        protocolVersion: this.protocolVersion,
      });
    }
    return new StdioMcpTransport({
      command: this.command,
      args: this.args,
      env: this.env,
      cwd: this.cwd,
    });
  }

  /** True while the underlying transport is healthy. */
  get isAlive() {
    if (!this.connected || !this.transport) return false;
    if (typeof this.transport.processAlive === 'function') {
      return this.transport.processAlive();
    }
    return true;
  }

  async connect() {
    if (this.connected) return true;
    if (!this.transport) {
      this.transport = this._makeTransport();
    }
    this.transport.onMessage = msg => this._handleMessage(msg);
    this.transport.onError = err => this._rejectAll(err);

    // Some transports (SSE) need an async start that must complete before
    // the initialize handshake can be sent. Await it when it returns a promise.
    const startResult = this.transport.start();
    if (startResult && typeof startResult.then === 'function') {
      await startResult;
    }
    this.connected = true;

    // Protocol handshake — hard timeout so a silent server fails fast.
    await this.request(
      'initialize',
      {
        protocolVersion: this.protocolVersion,
        capabilities: {},
        clientInfo: { name: 'windows-harness', version: '1.1.0' },
      },
      { timeoutMs: this.handshakeTimeoutMs },
    );
    // Notify the server that we are initialized (JSON-RPC notification, no id).
    this.sendNotification('notifications/initialized');
    return true;
  }

  sendNotification(method, params = {}) {
    const payload = { jsonrpc: '2.0', method, params };
    if (!this.transport) return;
    // Fire-and-forget: notifications have no id and receive no reply.
    this.transport.send(payload);
  }

  _handleMessage(msg) {
    if (msg && msg.id !== undefined && this.pending.has(msg.id)) {
      const { resolve, reject } = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      if (msg.error) {
        reject(new JsonRpcError(msg.error.message || 'MCP error', msg.error.code, msg.error.data));
      } else {
        resolve(msg.result);
      }
    }
  }

  _rejectAll(err) {
    for (const { reject } of this.pending.values()) {
      reject(err);
    }
    this.pending.clear();
  }

  request(method, params = {}, opts = {}) {
    const id = this.nextId++;
    const timeoutMs = opts.timeoutMs || 0;
    const promise = new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        this.transport.send({ jsonrpc: '2.0', id, method, params });
      } catch (err) {
        this.pending.delete(id);
        reject(err);
      }
    });
    if (timeoutMs <= 0) return promise;
    return withTimeout(promise, timeoutMs, new Error(`MCP request '${method}' timed out after ${timeoutMs}ms`));
  }

  async listTools() {
    const result = await this.request('tools/list', {});
    this.tools = Array.isArray(result && result.tools) ? result.tools : [];
    return this.tools;
  }

  async callTool(name, args = {}, opts = {}) {
    const result = await this.request('tools/call', { name, arguments: args }, opts);
    return result && result.content ? result.content : [];
  }

  async close() {
    if (this._closed) return;
    this._closed = true;
    this.connected = false;
    for (const { reject } of this.pending.values()) {
      reject(new Error('MCP client closed'));
    }
    this.pending.clear();
    if (this.transport) {
      this.transport.close();
    }
  }
}
