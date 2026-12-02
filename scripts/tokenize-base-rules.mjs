import fs from 'node:fs';

const filePath = 'public/css/base.css';
let content = fs.readFileSync(filePath, 'utf8');

const replacements = [
  ['background: rgba(255, 255, 255, 0.05);\n  border: 1px solid var(--border-color);',
   'background: var(--bg-hover);\n  border: 1px solid var(--border-color);'],

  ['background: rgba(255, 255, 255, 0.08);\n  border-radius: 10px;',
   'background: var(--bg-hover);\n  border-radius: 10px;'],

  ['background: rgba(255, 255, 255, 0.18);',
   'background: var(--border-strong);'],

  ['background: rgba(10, 11, 18, 0.8);\n  backdrop-filter: blur(20px);',
   'background: var(--bg-glass);\n  backdrop-filter: blur(20px);'],

  ['background: var(--accent-gradient, linear-gradient(135deg, #6366f1, #4f46e5));',
   'background: var(--accent-gradient);'],

  ['box-shadow: var(--shadow-glow, 0 0 16px rgba(99, 102, 241, 0.35));',
   'box-shadow: var(--shadow-glow);'],

  ['color: #fff;\n}\n\n.brand-text {',
   'color: var(--text-on-accent, var(--text-1));\n}\n\n.brand-text {'],

  ['background: rgba(99, 102, 241, 0.12);\n  padding: 1px 6px;',
   'background: var(--accent-soft);\n  padding: 1px 6px;'],

  ['background: rgba(255, 255, 255, 0.03);\n  padding: 3px 6px;',
   'background: var(--bg-hover);\n  padding: 3px 6px;'],

  ['box-shadow: 0 0 0 2px var(--ok-soft, rgba(16, 185, 129, 0.2));',
   'box-shadow: 0 0 0 2px var(--ok-soft);'],

  ['box-shadow: 0 0 0 2px var(--warn-soft, rgba(245, 158, 11, 0.2));',
   'box-shadow: 0 0 0 2px var(--warn-soft);'],

  ['.mode-pill {\n  background: rgba(99, 102, 241, 0.08);\n  border-color: rgba(99, 102, 241, 0.2);\n}',
   '.mode-pill {\n  background: var(--accent-soft);\n  border-color: var(--border-focus);\n}'],

  ['.mode-pill.plan-mode {\n  background: rgba(245, 158, 11, 0.08);\n  border-color: rgba(245, 158, 11, 0.25);\n}',
   '.mode-pill.plan-mode {\n  background: var(--warn-soft);\n  border-color: var(--warn);\n}'],

  ['border-color: rgba(99, 102, 241, 0.3);\n}\n\n.kbd-shortcut {',
   'border-color: var(--border-focus);\n}\n\n.kbd-shortcut {'],

  ['.btn-primary {\n  background: var(--accent-gradient);\n  border-color: transparent;\n  color: #fff;\n  box-shadow: 0 0 20px rgba(99, 102, 241, 0.35);\n}',
   '.btn-primary {\n  background: var(--accent-gradient);\n  border-color: transparent;\n  color: var(--text-on-accent, var(--text-1));\n  box-shadow: var(--accent-glow);\n}'],

  ['box-shadow: 0 0 28px rgba(99, 102, 241, 0.45);',
   'box-shadow: var(--shadow-glow, var(--accent-glow));'],

  ['border: 1px solid rgba(99, 102, 241, 0.2);\n}\n\n.badge-ok {',
   'border: 1px solid var(--border-focus);\n}\n\n.badge-ok {'],

  ['border: 1px solid rgba(34, 197, 94, 0.2);\n}\n\n.badge-err {',
   'border: 1px solid var(--ok);\n}\n\n.badge-err {'],

  ['border: 1px solid rgba(239, 68, 68, 0.2);\n}\n\n.badge-warn {',
   'border: 1px solid var(--err);\n}\n\n.badge-warn {'],

  ['border: 1px solid rgba(245, 158, 11, 0.2);\n}\n\n.badge-info {',
   'border: 1px solid var(--warn);\n}\n\n.badge-info {'],

  ['border: 1px solid rgba(6, 182, 212, 0.2);\n}',
   'border: 1px solid var(--info);\n}'],

  ['box-shadow: 0 0 0 3px rgba(99, 102, 241, 0.1);',
   'box-shadow: 0 0 0 3px var(--accent-soft);'],

  ['background: rgba(255, 255, 255, 0.06);\n  border: 1px solid var(--border-color);\n  color: var(--text-2);\n  font-size: 11px;\n  font-weight: 700;\n  font-family: var(--font-mono);',
   'background: var(--bg-hover);\n  border: 1px solid var(--border-color);\n  color: var(--text-2);\n  font-size: 11px;\n  font-weight: 700;\n  font-family: var(--font-mono);'],

  ['background: rgba(99, 102, 241, 0.04);\n  border-radius: 8px;',
   'background: var(--accent-soft);\n  border-radius: 8px;'],

  ['.chatgpt-data-table tr:hover td {\n  background: rgba(255, 255, 255, 0.02);\n}',
   '.chatgpt-data-table tr:hover td {\n  background: var(--bg-hover);\n}']
];

for (const [target, repl] of replacements) {
  content = content.replaceAll(target, repl);
}

fs.writeFileSync(filePath, content, 'utf8');
console.log('base.css rules updated.');
