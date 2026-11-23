/**
 * formatUtils.js — Pure JSON-to-text utilities.
 *
 * Extracted from server/agentEngine.js as part of the Neon agentEngine
 * decomposition. Self-contained, side-effect-free helper functions.
 */

/**
 * Robust JSON-to-Text Unwrapper
 * Converts any accidental JSON envelopes, AndroidHarness RichResponse cards,
 * or raw JSON dictionaries into human-readable, conversational Markdown text.
 */
export function unwrapJsonToText(text) {
  if (!text || typeof text !== 'string') return text || '';
  let trimmed = text.trim();

  // 1. Convert any embedded ```harness-ui ... ``` or ```json ... ``` blocks if they contain JSON cards
  trimmed = trimmed.replace(/```(?:harness-ui|json)?\s*(\{[\s\S]*?\})\s*```/g, (match, jsonStr) => {
    try {
      const parsed = JSON.parse(jsonStr);
      if (typeof parsed === 'object' && parsed !== null) {
        return formatJsonObjectToText(parsed);
      }
    } catch {}
    return match;
  });

  // 2. Check if the entire response is a JSON dictionary or array
  let candidate = trimmed;
  if (candidate.startsWith('```') && candidate.endsWith('```')) {
    candidate = candidate
      .replace(/^```[a-z0-9_-]*\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();
  }

  if (
    (candidate.startsWith('{') && candidate.endsWith('}')) ||
    (candidate.startsWith('[') && candidate.endsWith(']'))
  ) {
    try {
      const parsed = JSON.parse(candidate);
      if (typeof parsed === 'object' && parsed !== null) {
        return formatJsonObjectToText(parsed);
      }
    } catch {
      // Not valid JSON, keep as text
    }
  }

  return trimmed;
}

/**
 * Ported from upstream (AndroidHarness) ToolFailurePolicy:
 * A model that keeps sending `{}` to a tool with required parameters repeats its
 * own mistake. Returns a short hint naming the required fields, or null when the
 * arguments are populated / the tool has no required fields. Never blocks the
 * tool call itself.
 */
export function emptyArgumentsHint(toolName, argumentsJson, schema) {
  let args;
  try {
    args =
      typeof argumentsJson === 'object' && argumentsJson !== null ? argumentsJson : JSON.parse(argumentsJson || '{}');
  } catch {
    args = {};
  }
  const empty = !args || typeof args !== 'object' || Object.keys(args).length === 0;
  if (!empty) return null;

  const parameters = schema && typeof schema === 'object' ? schema : null;
  const required = Array.isArray(parameters && parameters.required) ? parameters.required : [];
  const cleanRequired = required.filter(r => typeof r === 'string' && r.trim());
  if (cleanRequired.length === 0) return null;

  const example = cleanRequired[0];
  return (
    `${toolName} received empty arguments ({}). ` +
    `Put the values inside the call's arguments object, for example {"${example}": ...}. ` +
    `Required: ${cleanRequired.join(', ')}.`
  );
}

export function formatJsonObjectToText(obj) {
  if (!obj || typeof obj !== 'object') return String(obj || '');

  // 1. Common conversational keys
  if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim();
  if (typeof obj.content === 'string' && obj.content.trim()) return obj.content.trim();
  if (typeof obj.response === 'string' && obj.response.trim()) return obj.response.trim();
  if (typeof obj.text === 'string' && obj.text.trim()) return obj.text.trim();
  if (typeof obj.answer === 'string' && obj.answer.trim()) return obj.answer.trim();
  if (typeof obj.output === 'string' && obj.output.trim()) return obj.output.trim();
  if (typeof obj.result === 'string' && obj.result.trim()) return obj.result.trim();

  // 2. AndroidHarness RichResponse specs
  if (obj.type === 'card') {
    const title = obj.title ? `### ${obj.title}\n\n` : '';
    const body = obj.content || obj.text || obj.description || '';
    return `${title}${body}`.trim();
  }
  if (obj.type === 'callout') {
    const title = obj.title ? `**${obj.title}**: ` : '';
    const body = obj.text || obj.content || '';
    return `> ${title}${body}`.trim();
  }
  if (obj.type === 'steps' && Array.isArray(obj.steps)) {
    return obj.steps
      .map((s, idx) => `${idx + 1}. ${typeof s === 'string' ? s : s.title || s.step || JSON.stringify(s)}`)
      .join('\n');
  }
  if (obj.type === 'metrics' && Array.isArray(obj.items)) {
    return obj.items.map(m => `- **${m.label || m.name || 'Metric'}**: ${m.value}`).join('\n');
  }

  // 3. Array of objects or strings
  if (Array.isArray(obj)) {
    return obj
      .map(item => {
        if (typeof item === 'string') return `- ${item}`;
        if (typeof item === 'object' && item !== null) return formatJsonObjectToText(item);
        return `- ${item}`;
      })
      .join('\n');
  }

  // 4. Multi-key dictionary: convert to clean, readable Markdown
  const lines = [];
  for (const [key, value] of Object.entries(obj)) {
    if (key === 'type' && typeof value === 'string') continue;
    const formattedKey = key
      .replace(/([A-Z])/g, ' $1')
      .replace(/[_-]/g, ' ')
      .replace(/^./, str => str.toUpperCase())
      .trim();

    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      lines.push(`**${formattedKey}**: ${value}`);
    } else if (Array.isArray(value)) {
      lines.push(`**${formattedKey}**:`);
      value.forEach(item => {
        lines.push(`- ${typeof item === 'object' ? JSON.stringify(item) : item}`);
      });
    } else if (typeof value === 'object' && value !== null) {
      lines.push(`**${formattedKey}**:\n${formatJsonObjectToText(value)}`);
    }
  }

  return lines.length > 0 ? lines.join('\n\n') : '';
}
