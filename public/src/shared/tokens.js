/**
 * tokens.js — Semantic design-token system + raw-color linter (Phase 3 · T3.3).
 *
 * Every color should come from a semantic token (via var(--...)) so themes can
 * be swapped at runtime. `lintCssPlainColors` finds raw color literals in CSS
 * that bypass tokens, so it can back a no-raw-hex lint rule / CI gate.
 */

export const TOKEN_NAMES = [
  'bg', 'surface', 'surfaceAlt', 'text', 'muted', 'accent', 'accentText',
  'border', 'danger', 'success', 'warning', 'info', 'codeBg', 'selection',
  'focusRing', 'shadow',
];

export const THEMES = {
  dark: {
    bg: '#0b0f19', surface: '#121826', surfaceAlt: '#1a2233',
    text: '#e6ebf5', muted: '#8b96ad', accent: '#4f7cff',
    accentText: '#ffffff', border: '#232d42', danger: '#ff5c6c',
    success: '#3ddc97', warning: '#ffc95c', info: '#5cc8ff',
    codeBg: '#0e1420', selection: '#2a3a5e', focusRing: '#5cc8ff',
    shadow: '0 4px 16px rgba(0,0,0,.4)',
  },
  light: {
    bg: '#f6f7fb', surface: '#ffffff', surfaceAlt: '#eef0f6',
    text: '#1a2030', muted: '#5c6680', accent: '#3b63cc',
    accentText: '#ffffff', border: '#d6dbe8', danger: '#d93a4c',
    success: '#1f9d6a', warning: '#c7901c', info: '#2b7fa8',
    codeBg: '#f0f2f8', selection: '#cfe0ff', focusRing: '#2b7fa8',
    shadow: '0 4px 16px rgba(30,38,60,.12)',
  },
  highContrast: {
    bg: '#000000', surface: '#111111', surfaceAlt: '#1c1c1c',
    text: '#ffffff', muted: '#d0d0d0', accent: '#ffd400',
    accentText: '#000000', border: '#ffffff', danger: '#ff6b74',
    success: '#6fe3a4', warning: '#ffe08a', info: '#7fd4ff',
    codeBg: '#111111', selection: '#ffff99', focusRing: '#ffffff',
    shadow: 'none',
  },
};

export function createThemeResolver({ themes = THEMES } = {}) {
  return {
    themes,
    resolve(themeName) {
      return themes[themeName] || themes.dark || {};
    },
    color(token, themeName) {
      const t = this.resolve(themeName);
      return t[token] ?? null;
    },
    cssVars(themeName) {
      const t = this.resolve(themeName);
      return Object.entries(t)
        .map(([k, v]) => `--${k}: ${v};`)
        .join('\n');
    },
  };
}

const RAW_COLOR_RE = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b|rgba?\(|hsla?\(/g;
const ALLOWED = /transparent|currentColor|inherit|^var\(|^linear-gradient|^radial-gradient|^conic-gradient/;

/** Return { line, col, match } for raw color literals that bypass tokens. */
export function lintCssPlainColors(css = '') {
  const results = [];
  const lines = String(css).split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('*') || trimmed.startsWith('/*') || trimmed.startsWith('//')) continue;
    // Skip declarations that use var(--...) only (no literal).
    if (ALLOWED.test(trimmed)) {
      // Still catch a literal if it coexists with var(), e.g. "color: var(--a) #fff;"
      RAW_COLOR_RE.lastIndex = 0;
    }
    let m;
    RAW_COLOR_RE.lastIndex = 0;
    while ((m = RAW_COLOR_RE.exec(line)) !== null) {
      results.push({ line: i + 1, col: m.index + 1, match: m[0] });
    }
  }
  return results;
}
