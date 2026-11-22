/**
 * mcpConfigParser.js — ecosystem-standard MCP config parsing.
 *
 * Ported from upstream AndroidHarness `McpModels.kt` (`McpConfigParser`).
 *
 * Accepts the config shapes the ecosystem actually uses, so server
 * definitions from Claude Desktop / Claude Code / Cursor work as-is:
 *
 *   - `{"mcpServers": {"name": {"command": "...", "env": {...}}}}`
 *     (the wrapper shape),
 *   - a bare single-server object: `{"name": ..., "command": ...}`,
 *   - an array of server objects,
 *   - and a `claude mcp add ...` command line copied from Claude Code
 *     docs, so it can be pasted directly into the add dialog.
 *
 * Remote entries default to Streamable HTTP; `"type": "sse"` gives the
 * legacy HTTP+SSE transport. Static request headers are carried through.
 */

function jsonObjectOf(el) {
  return el && typeof el === 'object' && !Array.isArray(el) ? el : null;
}

function stringValue(el) {
  return typeof el === 'string' && el.trim() ? el.trim() : null;
}

function stringArrayOf(el) {
  if (!Array.isArray(el)) return [];
  return el.filter(v => typeof v === 'string' && v.trim());
}

function stringMapOf(el) {
  const o = jsonObjectOf(el);
  if (!o) return {};
  const out = {};
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === 'string') out[k] = v;
  }
  return out;
}

function entryFromObject(name, el) {
  const o = jsonObjectOf(el);
  if (!o) return null;
  const disabled = o.disabled === true;
  const enabled = !disabled;
  const command = stringValue(o.command);
  const url = stringValue(o.url);
  const rawType = stringValue(o.type);
  const type = rawType && ['http', 'sse', 'stdio'].includes(rawType.toLowerCase()) ? rawType.toLowerCase() : null;

  if (command != null) {
    return {
      name,
      command,
      args: stringArrayOf(o.args),
      env: stringMapOf(o.env),
      enabled,
      type: type || 'stdio',
      headers: {},
      url: '',
    };
  }
  if (url != null) {
    return {
      name,
      enabled,
      type: type || 'http',
      url,
      headers: stringMapOf(o.headers),
      command: '',
      args: [],
      env: {},
    };
  }
  return null;
}

function parseJson(text) {
  let rootEl;
  try {
    rootEl = JSON.parse(text);
  } catch {
    return null;
  }
  // Wrapper shape: {"mcpServers": {...}}
  const wrapper = jsonObjectOf(rootEl);
  if (wrapper && wrapper.mcpServers && typeof wrapper.mcpServers === 'object' && !Array.isArray(wrapper.mcpServers)) {
    return Object.entries(wrapper.mcpServers)
      .map(([name, el]) => entryFromObject(name, el))
      .filter(Boolean);
  }
  // Single object with a "name" field (or implicit "server").
  if (wrapper) {
    const name = stringValue(wrapper.name) || 'server';
    const single = entryFromObject(name, wrapper);
    if (single) return [single];
  }
  // Array of server objects.
  if (Array.isArray(rootEl)) {
    const out = [];
    for (const el of rootEl) {
      const o = jsonObjectOf(el);
      if (o) {
        const name = stringValue(o.name) || 'server';
        const s = entryFromObject(name, o);
        if (s) out.push(s);
      }
    }
    return out;
  }
  return null;
}

/**
 * Splits a command line into tokens, honoring ' and " quoting with
 * backslash escapes (faithful port of `tokenizeCli`).
 */
export function tokenizeCli(text) {
  const out = [];
  const sb = [];
  let quote = null;
  let inToken = false;
  let i = 0;
  const s = String(text || '');
  while (i < s.length) {
    const c = s[i];
    if (quote != null && c === '\\' && i + 1 < s.length && s[i + 1] === quote) {
      sb.push(quote);
      inToken = true;
      i += 2;
    } else if (quote != null) {
      if (c === quote) quote = null;
      else sb.push(c);
      i += 1;
    } else if (c === '\\' && i + 1 < s.length && (s[i + 1] === "'" || s[i + 1] === '"')) {
      quote = s[i + 1];
      inToken = true;
      i += 2;
    } else if (c === "'" || c === '"') {
      quote = c;
      inToken = true;
      i += 1;
    } else if (/\s/.test(c)) {
      if (inToken) {
        out.push(sb.join(''));
        sb.length = 0;
        inToken = false;
      }
      i += 1;
    } else {
      sb.push(c);
      inToken = true;
      i += 1;
    }
  }
  if (inToken) out.push(sb.join(''));
  return out;
}

/**
 * Parses `claude mcp add [flags] <name> <urlOrCommand> [args...]`, the
 * format shown in Claude Code's docs and `claude mcp add --help`.
 */
export function parseClaudeCommand(text) {
  const tokens = tokenizeCli(String(text || '').trim());
  if (tokens.length < 3 || tokens[0] !== 'claude' || tokens[1] !== 'mcp' || tokens[2] !== 'add') {
    return null;
  }
  let transport = null;
  const env = {};
  const headers = {};
  const positional = [];
  const valueFlags = new Set(['--scope', '-s', '--transport', '-t', '--env', '-e', '--header']);
  let i = 3;
  let afterName = false;
  while (i < tokens.length) {
    const t = tokens[i];
    if (t === '--') {
      positional.push(...tokens.slice(i + 1));
      i = tokens.length;
    } else if (valueFlags.has(t)) {
      const value = tokens[i + 1] || '';
      if (t === '--transport' || t === '-t') transport = value.toLowerCase();
      else if (t === '--env' || t === '-e') {
        const kv = value.split('=', 2);
        if (kv.length === 2) env[kv[0].trim()] = kv[1];
      } else if (t === '--header') {
        const hv = value.split(':', 2);
        if (hv.length === 2) headers[hv[0].trim()] = hv[1].trim();
      }
      i += 2;
    } else if (t.length > 1 && t.startsWith('-') && positional.length < 2) {
      // Ignore unknown global flags only before name+command are established;
      // after that, "-"-prefixed tokens belong to the command's own args
      // (e.g. `npx -y …`).
      i += 1;
    } else {
      positional.push(t);
      afterName = true;
      i += 1;
    }
  }
  if (!afterName || positional.length < 2) return null;
  const name = positional[0];
  const target = positional[1];
  const effectiveTransport = transport || (target.startsWith('http') ? 'http' : 'stdio');
  if (effectiveTransport === 'http' || effectiveTransport === 'sse') {
    return [{ name, type: effectiveTransport, url: target, headers, command: '', args: [], env: {}, enabled: true }];
  }
  return [
    { name, command: target, args: positional.slice(2), env, type: 'stdio', headers: {}, url: '', enabled: true },
  ];
}

/** Strict JSON entry point (workspace file / API). */
export function parse(text) {
  try {
    return parseJson(text) || [];
  } catch {
    return [];
  }
}

/** Paste entry point: tries JSON, then a `claude mcp add` command line. */
export function parsePaste(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return [];
  const fromJson = parseJson(trimmed);
  if (fromJson) return fromJson;
  return parseClaudeCommand(trimmed) || [];
}
