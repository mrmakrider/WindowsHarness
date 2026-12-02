import fs from 'node:fs';

const filePath = 'public/css/themes.css';
let content = fs.readFileSync(filePath, 'utf8');

const oldLightRoot = `:root {
  /* Light palette used by both explicit Light and System-in-Light modes. */
  --wh-light-bg-app: #f3f4f8;
  --wh-light-bg-panel: #ffffff;
  --wh-light-bg-elevated: #eef0f5;
  --wh-light-bg-elevated-hover: #e4e7ef;
  --wh-light-bg-input: #ffffff;
  --wh-light-bg-hover: rgba(15, 23, 42, 0.055);
  --wh-light-bg-active: rgba(79, 70, 229, 0.09);
  --wh-light-bg-selected: rgba(79, 70, 229, 0.14);
  --wh-light-bg-glass: rgba(255, 255, 255, 0.78);
  --wh-light-bg-glass-strong: rgba(255, 255, 255, 0.94);

  --wh-light-border: rgba(15, 23, 42, 0.11);
  --wh-light-border-strong: rgba(15, 23, 42, 0.19);
  --wh-light-border-focus: rgba(79, 70, 229, 0.72);
  --wh-light-border-input: rgba(15, 23, 42, 0.16);

  --wh-light-text-1: #171923;
  --wh-light-text-2: #3e4352;
  --wh-light-text-3: #626b7b;
  --wh-light-text-4: #778092;
  --wh-light-text-inverse: #ffffff;

  --wh-light-accent: #4f46e5;
  --wh-light-accent-2: #4338ca;
  --wh-light-accent-3: #6366f1;
  --wh-light-accent-soft: rgba(79, 70, 229, 0.11);
  --wh-light-accent-glow: 0 0 24px rgba(79, 70, 229, 0.16);
  --wh-light-accent-gradient: linear-gradient(135deg, #4f46e5, #7c3aed);

  --wh-light-ok: #16803c;
  --wh-light-ok-soft: rgba(22, 128, 60, 0.11);
  --wh-light-warn: #a85b08;
  --wh-light-warn-soft: rgba(168, 91, 8, 0.12);
  --wh-light-err: #b4232f;
  --wh-light-err-soft: rgba(180, 35, 47, 0.1);
  --wh-light-info: #086b91;
  --wh-light-info-soft: rgba(8, 107, 145, 0.11);

  --wh-light-shadow-1: 0 1px 2px rgba(15, 23, 42, 0.08);
  --wh-light-shadow-2: 0 5px 16px rgba(15, 23, 42, 0.1);
  --wh-light-shadow-3: 0 16px 40px rgba(15, 23, 42, 0.14);
  --wh-light-shadow-lg: 0 24px 64px rgba(15, 23, 42, 0.17);
  --wh-light-shadow-glow: 0 0 32px rgba(79, 70, 229, 0.12);
}`;

const newLightRoot = `:root {
  /* Light palette used by both explicit Light and System-in-Light modes. */
  --wh-light-bg-app: var(--token-light-bg-app);
  --wh-light-bg-panel: var(--token-light-bg-panel);
  --wh-light-bg-elevated: var(--token-light-bg-elevated);
  --wh-light-bg-elevated-hover: var(--token-light-bg-elevated-hover);
  --wh-light-bg-input: var(--token-light-bg-input);
  --wh-light-bg-hover: var(--token-light-bg-hover);
  --wh-light-bg-active: var(--token-light-bg-active);
  --wh-light-bg-selected: var(--token-light-bg-selected);
  --wh-light-bg-glass: var(--token-light-bg-glass);
  --wh-light-bg-glass-strong: var(--token-light-bg-glass-strong);

  --wh-light-border: var(--token-light-border);
  --wh-light-border-strong: var(--token-light-border-strong);
  --wh-light-border-focus: var(--token-light-border-focus);
  --wh-light-border-input: var(--token-light-border-input);

  --wh-light-text-1: var(--token-light-text-1);
  --wh-light-text-2: var(--token-light-text-2);
  --wh-light-text-3: var(--token-light-text-3);
  --wh-light-text-4: var(--token-light-text-4);
  --wh-light-text-inverse: var(--token-light-text-inverse);

  --wh-light-accent: var(--token-light-accent);
  --wh-light-accent-2: var(--token-light-accent-2);
  --wh-light-accent-3: var(--token-light-accent-3);
  --wh-light-accent-soft: var(--token-light-accent-soft);
  --wh-light-accent-glow: var(--token-light-accent-glow);
  --wh-light-accent-gradient: var(--token-light-accent-gradient);

  --wh-light-ok: var(--token-light-ok);
  --wh-light-ok-soft: var(--token-light-ok-soft);
  --wh-light-warn: var(--token-light-warn);
  --wh-light-warn-soft: var(--token-light-warn-soft);
  --wh-light-err: var(--token-light-err);
  --wh-light-err-soft: var(--token-light-err-soft);
  --wh-light-info: var(--token-light-info);
  --wh-light-info-soft: var(--token-light-info-soft);

  --wh-light-shadow-1: var(--token-light-shadow-1);
  --wh-light-shadow-2: var(--token-light-shadow-2);
  --wh-light-shadow-3: var(--token-light-shadow-3);
  --wh-light-shadow-lg: var(--token-light-shadow-lg);
  --wh-light-shadow-glow: var(--token-light-shadow-glow);
}`;

content = content.replace(oldLightRoot, newLightRoot);

// Body variables
content = content.replace('--text-on-accent: #ffffff;', '--text-on-accent: var(--text-inverse);');
content = content.replace('--mica-tint: rgba(255, 255, 255, 0.035);', '--mica-tint: var(--bg-hover);');
content = content.replace('--acrylic-tint: var(--bg-glass, rgba(16, 18, 28, 0.72));', '--acrylic-tint: var(--bg-glass);');
content = content.replaceAll('--mica-tint: rgba(255, 255, 255, 0.48);', '--mica-tint: var(--wh-light-bg-hover);');

// High contrast block
const oldHcBlock = `body.high-contrast-theme,
body[data-theme='high-contrast'] {
  color-scheme: dark;

  --bg-app: #000000;
  --bg-panel: #080808;
  --bg-elevated: #141414;
  --bg-elevated-hover: #222222;
  --bg-input: #000000;
  --bg-hover: rgba(255, 255, 255, 0.12);
  --bg-active: rgba(255, 255, 255, 0.18);
  --bg-selected: rgba(255, 213, 74, 0.22);
  --bg-glass: #080808;
  --bg-glass-strong: #000000;

  --border-color: rgba(255, 255, 255, 0.55);
  --border-strong: #ffffff;
  --border-focus: #ffd54a;
  --border-input: #ffffff;

  --text-1: #ffffff;
  --text-2: #f0f0f0;
  --text-3: #d0d0d0;
  --text-4: #b8b8b8;
  --text-inverse: #000000;

  --accent: #ffd54a;
  --accent-2: #ffe082;
  --accent-3: #fff0a6;
  --accent-soft: rgba(255, 213, 74, 0.18);
  --accent-glow: none;
  --accent-gradient: linear-gradient(135deg, #ffd54a, #ffe082);

  --ok: #4ade80;
  --ok-soft: rgba(74, 222, 128, 0.18);
  --warn: #ffca55;
  --warn-soft: rgba(255, 202, 85, 0.18);
  --err: #ff7b86;
  --err-soft: rgba(255, 123, 134, 0.18);
  --info: #6fe7ff;
  --info-soft: rgba(111, 231, 255, 0.18);

  --shadow-1: none;
  --shadow-2: none;
  --shadow-3: none;
  --shadow-lg: none;
  --shadow-glow: none;

  --mica-tint: #080808;
  --acrylic-tint: #080808;
  --acrylic-blur: 0px;
  --acrylic-saturation: 100%;
  --text-on-accent: #000000;
  --focus-ring-color: #ffd54a;
}`;

const newHcBlock = `body.high-contrast-theme,
body[data-theme='high-contrast'] {
  color-scheme: dark;

  --bg-app: var(--token-hc-bg-app);
  --bg-panel: var(--token-hc-bg-panel);
  --bg-elevated: var(--token-hc-bg-elevated);
  --bg-elevated-hover: var(--token-hc-bg-elevated-hover);
  --bg-input: var(--token-hc-bg-input);
  --bg-hover: var(--token-hc-bg-hover);
  --bg-active: var(--token-hc-bg-active);
  --bg-selected: var(--token-hc-bg-selected);
  --bg-glass: var(--token-hc-bg-glass);
  --bg-glass-strong: var(--token-hc-bg-glass-strong);

  --border-color: var(--token-hc-border-color);
  --border-strong: var(--token-hc-border-strong);
  --border-focus: var(--token-hc-border-focus);
  --border-input: var(--token-hc-border-input);

  --text-1: var(--token-hc-text-1);
  --text-2: var(--token-hc-text-2);
  --text-3: var(--token-hc-text-3);
  --text-4: var(--token-hc-text-4);
  --text-inverse: var(--token-hc-text-inverse);

  --accent: var(--token-hc-accent);
  --accent-2: var(--token-hc-accent-2);
  --accent-3: var(--token-hc-accent-3);
  --accent-soft: var(--token-hc-accent-soft);
  --accent-glow: var(--token-hc-accent-glow);
  --accent-gradient: var(--token-hc-accent-gradient);

  --ok: var(--token-hc-ok);
  --ok-soft: var(--token-hc-ok-soft);
  --warn: var(--token-hc-warn);
  --warn-soft: var(--token-hc-warn-soft);
  --err: var(--token-hc-err);
  --err-soft: var(--token-hc-err-soft);
  --info: var(--token-hc-info);
  --info-soft: var(--token-hc-info-soft);

  --shadow-1: var(--token-hc-shadow-1, none);
  --shadow-2: var(--token-hc-shadow-2, none);
  --shadow-3: var(--token-hc-shadow-3, none);
  --shadow-lg: var(--token-hc-shadow-lg, none);
  --shadow-glow: var(--token-hc-shadow-glow, none);

  --mica-tint: var(--token-hc-bg-panel);
  --acrylic-tint: var(--token-hc-bg-panel);
  --acrylic-blur: 0px;
  --acrylic-saturation: 100%;
  --text-on-accent: var(--token-hc-text-on-accent);
  --focus-ring-color: var(--token-hc-focus-ring-color);
}`;

content = content.replace(oldHcBlock, newHcBlock);

fs.writeFileSync(filePath, content, 'utf8');
console.log('themes.css updated.');
