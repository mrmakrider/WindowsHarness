/**
 * toolSchema.js — Pure tool-schema lookup builder.
 *
 * Extracted from server/agentEngine.js run() (Neon agentEngine decomposition,
 * step 4 per the planned seam map). Builds a name -> parameters Map so the
 * agent loop can hint required fields when the model sends empty arguments
 * (ported from upstream ToolFailurePolicy).
 */

/**
 * @param {Array<{name?: string, parameters?: object}>} tools tool schemas
 * @returns {Map<string, object|null>} name -> parameters (or null)
 */
export function buildToolSchemaMap(tools) {
  const map = new Map();
  for (const t of tools || []) {
    if (t && t.name) map.set(t.name, t.parameters || null);
  }
  return map;
}
