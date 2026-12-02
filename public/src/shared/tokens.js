/**
 * tokens.js — Semantic design-token system + raw-color linter (Phase 3 · T3.3).
 *
 * Every color should come from a semantic token (via var(--...)) so themes can
 * be swapped at runtime. `lintCssPlainColors` finds raw color literals in CSS
 * that bypass tokens, so it can back a no-raw-hex lint rule / CI gate.
 */

export const TOKEN_NAMES = [
  'bg',
  'surface',
  'surfaceAlt',
  'text',
  'muted',
  'accent',
  'accentText',
  'border',
  'danger',
  'success',
  'warning',
  'info',
  'codeBg',
  'selection',
  'focusRing',
  'shadow',
];

export const THEMES = {
  dark: {
    bg: '#0b0f19',
    surface: '#121826',
    surfaceAlt: '#1a2233',
    text: '#e6ebf5',
    muted: '#8b96ad',
    accent: '#4f7cff',
    accentText: '#ffffff',
    border: '#232d42',
    danger: '#ff5c6c',
    success: '#3ddc97',
    warning: '#ffc95c',
    info: '#5cc8ff',
    codeBg: '#0e1420',
    selection: '#2a3a5e',
    focusRing: '#5cc8ff',
    shadow: '0 4px 16px rgba(0,0,0,.4)',
  },
  light: {
    bg: '#f6f7fb',
    surface: '#ffffff',
    surfaceAlt: '#eef0f6',
    text: '#1a2030',
    muted: '#5c6680',
    accent: '#3b63cc',
    accentText: '#ffffff',
    border: '#d6dbe8',
    danger: '#d93a4c',
    success: '#1f9d6a',
    warning: '#c7901c',
    info: '#2b7fa8',
    codeBg: '#f0f2f8',
    selection: '#cfe0ff',
    focusRing: '#2b7fa8',
    shadow: '0 4px 16px rgba(30,38,60,.12)',
  },
  highContrast: {
    bg: '#000000',
    surface: '#111111',
    surfaceAlt: '#1c1c1c',
    text: '#ffffff',
    muted: '#d0d0d0',
    accent: '#ffd400',
    accentText: '#000000',
    border: '#ffffff',
    danger: '#ff6b74',
    success: '#6fe3a4',
    warning: '#ffe08a',
    info: '#7fd4ff',
    codeBg: '#111111',
    selection: '#ffff99',
    focusRing: '#ffffff',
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

export const HARNESS_TOKENS = {
  dark: {
    'token-bg-app': '#0a0b12',
    'token-bg-panel': '#10121c',
    'token-bg-elevated': '#161a28',
    'token-bg-elevated-hover': '#1c2236',
    'token-bg-input': '#0d0f18',
    'token-bg-hover': 'rgba(255, 255, 255, 0.04)',
    'token-bg-active': 'rgba(99, 102, 241, 0.10)',
    'token-bg-selected': 'rgba(99, 102, 241, 0.18)',
    'token-bg-glass': 'rgba(16, 18, 28, 0.72)',
    'token-bg-glass-strong': 'rgba(16, 18, 28, 0.92)',
    'token-border-color': 'rgba(255, 255, 255, 0.06)',
    'token-border-strong': 'rgba(255, 255, 255, 0.10)',
    'token-border-focus': 'rgba(99, 102, 241, 0.45)',
    'token-border-input': 'rgba(255, 255, 255, 0.12)',
    'token-text-1': '#f8fafc',
    'token-text-2': '#cbd5e1',
    'token-text-3': '#94a3b8',
    'token-text-4': '#64748b',
    'token-text-inverse': '#0a0b12',
    'token-text-on-accent': '#ffffff',
    'token-accent': '#4f46e5',
    'token-accent-2': '#818cf8',
    'token-accent-3': '#a5b4fc',
    'token-accent-soft': 'rgba(99, 102, 241, 0.10)',
    'token-accent-glow': '0 0 32px rgba(99, 102, 241, 0.25)',
    'token-accent-gradient': 'linear-gradient(135deg, #6366f1, #a855f7)',
    'token-ok': '#22c55e',
    'token-ok-soft': 'rgba(34, 197, 94, 0.12)',
    'token-ok-glow': '0 0 20px rgba(34, 197, 94, 0.30)',
    'token-warn': '#f59e0b',
    'token-warn-soft': 'rgba(245, 158, 11, 0.12)',
    'token-err': '#ef4444',
    'token-err-soft': 'rgba(239, 68, 68, 0.12)',
    'token-err-glow': '0 0 20px rgba(239, 68, 68, 0.30)',
    'token-info': '#06b6d4',
    'token-info-soft': 'rgba(6, 182, 212, 0.12)',
    'token-shadow-1': '0 1px 2px rgba(0, 0, 0, 0.4)',
    'token-shadow-2': '0 4px 12px rgba(0, 0, 0, 0.4)',
    'token-shadow-3': '0 12px 32px rgba(0, 0, 0, 0.5)',
    'token-shadow-lg': '0 24px 64px rgba(0, 0, 0, 0.6)',
    'token-shadow-glow': '0 0 40px rgba(99, 102, 241, 0.2)',
  },
  light: {
    'token-light-bg-app': '#f3f4f8',
    'token-light-bg-panel': '#ffffff',
    'token-light-bg-elevated': '#eef0f5',
    'token-light-bg-elevated-hover': '#e4e7ef',
    'token-light-bg-input': '#ffffff',
    'token-light-bg-hover': 'rgba(15, 23, 42, 0.055)',
    'token-light-bg-active': 'rgba(79, 70, 229, 0.09)',
    'token-light-bg-selected': 'rgba(79, 70, 229, 0.14)',
    'token-light-bg-glass': 'rgba(255, 255, 255, 0.78)',
    'token-light-bg-glass-strong': 'rgba(255, 255, 255, 0.94)',
    'token-light-border': 'rgba(15, 23, 42, 0.11)',
    'token-light-border-strong': 'rgba(15, 23, 42, 0.19)',
    'token-light-border-focus': 'rgba(79, 70, 229, 0.72)',
    'token-light-border-input': 'rgba(15, 23, 42, 0.16)',
    'token-light-text-1': '#171923',
    'token-light-text-2': '#3e4352',
    'token-light-text-3': '#626b7b',
    'token-light-text-4': '#778092',
    'token-light-text-inverse': '#ffffff',
    'token-light-text-on-accent': '#ffffff',
    'token-light-accent': '#4f46e5',
    'token-light-accent-2': '#4338ca',
    'token-light-accent-3': '#6366f1',
    'token-light-accent-soft': 'rgba(79, 70, 229, 0.11)',
    'token-light-accent-glow': '0 0 24px rgba(79, 70, 229, 0.16)',
    'token-light-accent-gradient': 'linear-gradient(135deg, #4f46e5, #7c3aed)',
    'token-light-ok': '#16803c',
    'token-light-ok-soft': 'rgba(22, 128, 60, 0.11)',
    'token-light-warn': '#a85b08',
    'token-light-warn-soft': 'rgba(168, 91, 8, 0.12)',
    'token-light-err': '#b4232f',
    'token-light-err-soft': 'rgba(180, 35, 47, 0.1)',
    'token-light-info': '#086b91',
    'token-light-info-soft': 'rgba(8, 107, 145, 0.11)',
    'token-light-shadow-1': '0 1px 2px rgba(15, 23, 42, 0.08)',
    'token-light-shadow-2': '0 5px 16px rgba(15, 23, 42, 0.1)',
    'token-light-shadow-3': '0 16px 40px rgba(15, 23, 42, 0.14)',
    'token-light-shadow-lg': '0 24px 64px rgba(15, 23, 42, 0.17)',
    'token-light-shadow-glow': '0 0 32px rgba(79, 70, 229, 0.12)',
  },
  highContrast: {
    'token-hc-bg-app': '#000000',
    'token-hc-bg-panel': '#080808',
    'token-hc-bg-elevated': '#141414',
    'token-hc-bg-elevated-hover': '#222222',
    'token-hc-bg-input': '#000000',
    'token-hc-bg-hover': 'rgba(255, 255, 255, 0.12)',
    'token-hc-bg-active': 'rgba(255, 255, 255, 0.18)',
    'token-hc-bg-selected': 'rgba(255, 213, 74, 0.22)',
    'token-hc-bg-glass': '#080808',
    'token-hc-bg-glass-strong': '#000000',
    'token-hc-border-color': 'rgba(255, 255, 255, 0.55)',
    'token-hc-border-strong': '#ffffff',
    'token-hc-border-focus': '#ffd54a',
    'token-hc-border-input': '#ffffff',
    'token-hc-text-1': '#ffffff',
    'token-hc-text-2': '#f0f0f0',
    'token-hc-text-3': '#d0d0d0',
    'token-hc-text-4': '#b8b8b8',
    'token-hc-text-inverse': '#000000',
    'token-hc-accent': '#ffd54a',
    'token-hc-accent-2': '#ffe082',
    'token-hc-accent-3': '#fff0a6',
    'token-hc-accent-soft': 'rgba(255, 213, 74, 0.18)',
    'token-hc-accent-glow': 'none',
    'token-hc-accent-gradient': 'linear-gradient(135deg, #ffd54a, #ffe082)',
    'token-hc-ok': '#4ade80',
    'token-hc-ok-soft': 'rgba(74, 222, 128, 0.18)',
    'token-hc-warn': '#ffca55',
    'token-hc-warn-soft': 'rgba(255, 202, 85, 0.18)',
    'token-hc-err': '#ff7b86',
    'token-hc-err-soft': 'rgba(255, 123, 134, 0.18)',
    'token-hc-info': '#6fe7ff',
    'token-hc-info-soft': 'rgba(111, 231, 255, 0.18)',
    'token-hc-shadow-1': 'none',
    'token-hc-shadow-2': 'none',
    'token-hc-shadow-3': 'none',
    'token-hc-shadow-lg': 'none',
    'token-hc-shadow-glow': 'none',
    'token-hc-text-on-accent': '#000000',
    'token-hc-focus-ring-color': '#ffd54a',
  },
};

export function generateThemeTokensCss() {
  const lines = [':root {'];
  for (const [k, v] of Object.entries(HARNESS_TOKENS.dark)) {
    lines.push(`  --${k}: ${v};`);
  }
  for (const [k, v] of Object.entries(HARNESS_TOKENS.light)) {
    lines.push(`  --${k}: ${v};`);
  }
  for (const [k, v] of Object.entries(HARNESS_TOKENS.highContrast)) {
    lines.push(`  --${k}: ${v};`);
  }
  lines.push('}');
  return lines.join('\n');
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
