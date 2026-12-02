/**
 * Shared provider credential handling for connectivity probes and catalog calls.
 * Secret values remain server-side; redaction placeholders are never sent upstream.
 */
const REDACTED_SECRET = '•••set•••';
const KEYLESS_PLACEHOLDERS = new Set(['harness-keyless', 'pollinations-free', 'ollama', 'lm-studio']);

export function resolveProviderApiKey(inputKey, savedKey) {
  const normalize = value => {
    const key = String(value || '').trim();
    if (!key || key === REDACTED_SECRET || KEYLESS_PLACEHOLDERS.has(key)) return '';
    if (key.startsWith('dpapi1:') || key.startsWith('local1:') || key.startsWith('AQAAANCM')) return '';
    return key;
  };

  // An omitted or blank form field means "use my saved key". Settings never
  // send the actual saved secret back to the browser, by design.
  return normalize(inputKey) || normalize(savedKey);
}

export function providerAuthHeaders(providerId, apiKey) {
  if (!apiKey) return {};
  if (providerId === 'anthropic') {
    return {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    };
  }
  if (providerId === 'microsoftMai' || providerId === 'mai') {
    return { 'api-key': apiKey };
  }
  return { Authorization: apiKey.startsWith('Bearer ') ? apiKey : `Bearer ${apiKey}` };
}
