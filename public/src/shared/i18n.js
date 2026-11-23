/**
 * i18n.js — Minimal internationalization helper (Phase 3 · T3.5).
 *
 * `t(key, params)` resolves dot-path keys and interpolates `{param}`
 * placeholders. Falls back to the key itself when a translation is missing
 * (fail-open for UI, never throws).
 */
export function createI18n({ locale = 'en', messages = {} } = {}) {
  let currentLocale = locale;
  let current = messages[locale] || messages.en || messages || {};

  function resolve(path) {
    const parts = String(path).split('.');
    let node = current;
    for (const part of parts) {
      if (node == null || typeof node !== 'object') return undefined;
      node = node[part];
    }
    return typeof node === 'string' ? node : undefined;
  }

  return {
    get locale() {
      return currentLocale;
    },
    setLocale(locale) {
      if (locale && messages[locale]) {
        currentLocale = locale;
        current = messages[locale];
      }
    },
    t(key, params) {
      const template = resolve(key);
      if (template === undefined) return key;
      if (!params) return template;
      return template.replace(/\{(\w+)\}/g, (m, name) =>
        Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : m,
      );
    },
    has(key) {
      return resolve(key) !== undefined;
    },
  };
}
