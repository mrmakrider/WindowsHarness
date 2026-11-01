/**
 * mcpClient.js — Minimal Model Context Protocol (MCP) client over stdio.
 *
 * Implements the parts of the MCP protocol needed to let the harness
 * consume tools exposed by external MCP servers (e.g. GitHub, SQLite,
 * fetch, or any custom server):
 *
 *   - JSON-RPC 2.0 over newline-delimited JSON on stdin/stdout
 *   - `initialize` handshake
 *   - `tools/list`  -> discover tools
 *   - `tools/call`  -> invoke a tool
 *
 * The transport is dependency-injectable so the client can be unit
 * tested against a scripted mock without spawning a real process.
 */

import { spawn } from "child_process";

export class JsonRpcError extends Error {
  constructor(message, code = -32000, data = undefined) {
    super(message);
    this.name = "JsonRpcError";
    this.code = code;
    this.data = data;
  }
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
    this.buffer = "";
    this.onMessage = null; // callback(message)
    this.onStderr = null;  // callback(line)
    this.onExit = null;    // callback(code)
    this.onError = null;   // callback(err)
  }

  start() {
    this.child = spawn(this.command, this.args, {
      cwd: this.cwd,
      env: { ...process.env, ...this.env },
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true
    });

    this.child.stdout.on("data", (chunk) => {
      this.buffer += chunk.toString("utf-8");
      let idx;
      while ((idx = this.buffer.indexOf("\n")) !== -1) {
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

    this.child.stderr.on("data", (chunk) => {
      const text = chunk.toString("utf-8");
      for (const line of text.split(/\r?\n/)) {
        if (line.trim()) this.onStderr && this.onStderr(line);
      }
    });

    this.child.on("error", (err) => {
      this.onError && this.onError(err);
    });

    this.child.on("exit", (code) => {
      this.onExit && this.onExit(code);
    });
  }

  send(payload) {
    if (!this.child || this.child.stdin.destroyed) {
      throw new Error("MCP transport not running");
    }
    this.child.stdin.write(JSON.stringify(payload) + "\n");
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
    this.transport = opts.transport || null;
    this.nextId = 1;
    this.pending = new Map();
    this.tools = [];
    this.connected = false;
    this._closed = false;
  }

  _makeTransport() {
    if (this.transport) return this.transport;
    return new StdioMcpTransport({
      command: this.command,
      args: this.args,
      env: this.env,
      cwd: this.cwd
    });
  }

  async connect() {
    if (this.connected) return true;
    if (!this.transport) {
      this.transport = this._makeTransport();
    }
    this.transport.onMessage = (msg) => this._handleMessage(msg);
    this.transport.onError = (err) => this._rejectAll(err);
    this.transport.start();
    this.connected = true;

    // Protocol handshake
    await this.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "windows-harness", version: "1.1.0" }
    });
    // Notify the server that we are initialized.
    await this.request("notifications/initialized", {}).catch(() => null);
    return true;
  }

  _handleMessage(msg) {
    if (msg && msg.id !== undefined && this.pending.has(msg.id)) {
      const { resolve, reject } = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      if (msg.error) {
        reject(new JsonRpcError(msg.error.message || "MCP error", msg.error.code, msg.error.data));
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

  request(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        this.transport.send({ jsonrpc: "2.0", id, method, params });
      } catch (err) {
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  async listTools() {
    const result = await this.request("tools/list", {});
    this.tools = Array.isArray(result && result.tools) ? result.tools : [];
    return this.tools;
  }

  async callTool(name, args = {}) {
    const result = await this.request("tools/call", { name, arguments: args });
    return result && result.content ? result.content : [];
  }

  async close() {
    if (this._closed) return;
    this._closed = true;
    this.connected = false;
    for (const { reject } of this.pending.values()) {
      reject(new Error("MCP client closed"));
    }
    this.pending.clear();
    if (this.transport) {
      this.transport.close();
    }
  }
}
