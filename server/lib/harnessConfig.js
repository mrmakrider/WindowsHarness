import fs from 'fs';
import path from 'path';

/**
 * Lightweight workspace configuration loader (upstream 3.2 "harness.json").
 * Read-only; the agent uses it to honor project instructions, skills, agents,
 * and MCP servers with {env:}/{file:}/{secret:} substitution. Secrets are
 * NEVER returned — only a placeholder marker.
 */

export function parseJsonc(text) {
  let t = String(text || '').replace(/\/\*[\s\S]*?\*\//g, '');
  t = t
    .split(/\r?\n/)
    .map(line => (/^\s*\/\//.test(line) ? '' : line))
    .join('\n');
  return JSON.parse(t);
}

export function locateConfigFile(workspace) {
  const candidates = [
    'harness.json',
    'harness.jsonc',
    path.join('.harness', 'harness.json'),
    path.join('.harness', 'harness.jsonc'),
  ];
  for (const rel of candidates) {
    const full = path.join(workspace, rel);
    if (fs.existsSync(full)) return { rel, full };
  }
  return null;
}

function resolveValue(value, workspace) {
  if (typeof value !== 'string') return value;
  const envM = value.match(/^\{env:([A-Za-z0-9_]+)\}$/);
  if (envM) {
    const v = process.env[envM[1]];
    return v !== undefined ? v : `<(env:${envM[1]}) unset>`;
  }
  const fileM = value.match(/^\{file:(.+)\}$/);
  if (fileM) {
    try {
      return fs.readFileSync(path.join(workspace, fileM[1].trim()), 'utf-8').slice(0, 20000);
    } catch {
      return `<(file:${fileM[1]}) unreadable>`;
    }
  }
  if (/^\{secret:.+\}$/.test(value)) {
    return '<(secret: redacted)>';
  }
  return value;
}

export function loadHarnessConfig(workspace) {
  const located = locateConfigFile(workspace);
  if (!located) {
    return {
      workspace,
      hasConfig: false,
      message: 'No harness.json / harness.jsonc found in the workspace.',
      references: [],
    };
  }
  try {
    const raw = fs.readFileSync(located.full, 'utf-8');
    const parsed = parseJsonc(raw);

    const mcpResolved = {};
    if (parsed.mcpServers && typeof parsed.mcpServers === 'object') {
      for (const [name, srv] of Object.entries(parsed.mcpServers)) {
        if (!srv || typeof srv !== 'object') continue;
        const env = {};
        if (srv.env && typeof srv.env === 'object') {
          for (const [k, v] of Object.entries(srv.env)) env[k] = resolveValue(v, workspace);
        }
        mcpResolved[name] = { command: srv.command, args: srv.args || [], env };
      }
    }

    const references = [];
    if (Array.isArray(parsed.references)) {
      for (const item of parsed.references) {
        if (typeof item === 'string' && item.trim()) {
          const cleanPath = item.trim();
          references.push({
            path: cleanPath,
            title: path.basename(cleanPath),
          });
        } else if (item && typeof item === 'object' && typeof item.path === 'string' && item.path.trim()) {
          const cleanPath = item.path.trim();
          references.push({
            path: cleanPath,
            title: item.title && typeof item.title === 'string' ? item.title.trim() : path.basename(cleanPath),
            glob: !!item.glob,
          });
        }
      }
    }

    return {
      workspace,
      hasConfig: true,
      configPath: located.rel,
      instructions: typeof parsed.instructions === 'string' ? parsed.instructions : null,
      skills: parsed.skills || null,
      agents: parsed.agents || null,
      permissions: parsed.permissions || null,
      mcpServers: mcpResolved,
      references,
    };
  } catch (e) {
    return {
      workspace,
      hasConfig: false,
      configPath: located.rel,
      error: `Invalid config: ${e.message}`,
      references: [],
    };
  }
}
