/**
 * mcpNames.js — pure helpers for MCP tool naming (no side effects).
 *
 * Mirrors upstream `McpNames.kt`: tool names exposed to the model are
 * `mcp__<server>__<tool>` with every component lowercased and reduced to
 * `[a-z0-9_]`.
 */

/** Sanitize a component for tool names: mcp__<server>__<tool>. */
export function sanitizeComponent(raw) {
  const s = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return s || 'x';
}

export function toolName(server, tool) {
  return `mcp__${sanitizeComponent(server).slice(0, 32)}__${sanitizeComponent(tool).slice(0, 64)}`;
}

/**
 * Resolve a namespaced or raw tool name to the server's raw tool name.
 * Accepts both `mcp__<server>__<tool>` and the bare tool name.
 */
export function resolveRawToolName(toolNameOrRaw) {
  const s = String(toolNameOrRaw || '');
  if (s.startsWith('mcp__')) {
    const parts = s.split('__');
    if (parts.length >= 3) return parts.slice(2).join('__');
  }
  return s;
}
