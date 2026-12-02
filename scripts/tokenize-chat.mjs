import fs from 'node:fs';

const filePath = 'public/css/chat.css';
let content = fs.readFileSync(filePath, 'utf8');

const replacements = [
  // 1. auto-scroll-hint
  ['box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);', 'box-shadow: var(--shadow-2);'],
  ['color: #fff;', 'color: var(--text-on-accent, var(--text-1));'],
  ['box-shadow: 0 6px 20px rgba(99, 102, 241, 0.4);', 'box-shadow: var(--accent-glow);'],

  // 2. welcome-card
  [`  background:
    radial-gradient(ellipse 100% 80% at 50% -20%, rgba(99, 102, 241, 0.18), transparent 65%),
    radial-gradient(ellipse 60% 60% at 100% 100%, rgba(139, 92, 246, 0.08), transparent 60%), var(--bg-elevated);
  border: 1px solid rgba(99, 102, 241, 0.2);
  border-radius: 20px;
  padding: 32px 34px;
  box-shadow:
    0 8px 32px rgba(0, 0, 0, 0.35),
    0 0 0 1px rgba(255, 255, 255, 0.03) inset,
    0 0 60px rgba(99, 102, 241, 0.06);`,
`  background:
    radial-gradient(ellipse 100% 80% at 50% -20%, var(--bg-selected), transparent 65%),
    radial-gradient(ellipse 60% 60% at 100% 100%, var(--accent-soft), transparent 60%), var(--bg-elevated);
  border: 1px solid var(--border-focus);
  border-radius: 20px;
  padding: 32px 34px;
  box-shadow:
    var(--shadow-3),
    0 0 0 1px var(--border-color) inset,
    var(--accent-glow);`],

  ['background: linear-gradient(90deg, transparent, rgba(99, 102, 241, 0.5), transparent);',
   'background: linear-gradient(90deg, transparent, var(--border-focus), transparent);'],

  // welcome icon glow
  [`  background: linear-gradient(135deg, #6366f1, #4338ca, #7c3aed);
  color: var(--text-on-accent, var(--text-1));
  box-shadow:
    0 6px 24px rgba(99, 102, 241, 0.45),
    0 0 40px rgba(99, 102, 241, 0.15);`,
`  background: var(--accent-gradient);
  color: var(--text-on-accent, var(--text-1));
  box-shadow: var(--shadow-glow, var(--accent-glow));`],

  [`@keyframes iconGlowPulse {
  0%,
  100% {
    box-shadow:
      0 6px 24px rgba(99, 102, 241, 0.45),
      0 0 40px rgba(99, 102, 241, 0.15);
  }
  50% {
    box-shadow:
      0 6px 28px rgba(99, 102, 241, 0.55),
      0 0 50px rgba(99, 102, 241, 0.25);
  }
}`,
`@keyframes iconGlowPulse {
  0%,
  100% {
    box-shadow: var(--shadow-glow, var(--accent-glow));
  }
  50% {
    box-shadow: var(--accent-glow);
  }
}`],

  ['color: #fff;', 'color: var(--text-1);'],

  // active folder badge
  [`  background: rgba(0, 0, 0, 0.35);
  border: 1px solid rgba(255, 255, 255, 0.06);`,
`  background: var(--bg-input);
  border: 1px solid var(--border-color);`],

  // suggestion tile
  [`  background: rgba(255, 255, 255, 0.025);
  border: 1px solid rgba(255, 255, 255, 0.06);`,
`  background: var(--bg-hover);
  border: 1px solid var(--border-color);`],

  ['background: radial-gradient(ellipse at 30% 0%, rgba(99, 102, 241, 0.06), transparent 70%);',
   'background: radial-gradient(ellipse at 30% 0%, var(--accent-soft), transparent 70%);'],

  [`  background: rgba(99, 102, 241, 0.08);
  border-color: rgba(99, 102, 241, 0.3);
  transform: translateY(-3px);
  box-shadow:
    0 12px 32px rgba(0, 0, 0, 0.4),
    0 0 0 1px rgba(99, 102, 241, 0.15) inset;`,
`  background: var(--accent-soft);
  border-color: var(--border-focus);
  transform: translateY(-3px);
  box-shadow:
    var(--shadow-3),
    0 0 0 1px var(--accent-soft) inset;`],

  // chip btn
  ['box-shadow: 0 0 12px rgba(99, 102, 241, 0.15);', 'box-shadow: var(--accent-glow);'],

  // action alert box
  [`  border: 1px solid rgba(79, 140, 255, 0.3);
  border-left: 3px solid var(--accent);
  border-radius: 12px;
  box-shadow: 0 4px 20px rgba(0, 0, 0, 0.3);`,
`  border: 1px solid var(--border-focus);
  border-left: 3px solid var(--accent);
  border-radius: 12px;
  box-shadow: var(--shadow-2);`],

  // composer container
  ['background: linear-gradient(to top, var(--bg-app), rgba(8, 9, 13, 0.6));',
   'background: linear-gradient(to top, var(--bg-app), var(--bg-glass));'],

  // composer card box
  [`  background: rgba(16, 18, 30, 0.92);
  backdrop-filter: blur(24px) saturate(1.2);
  -webkit-backdrop-filter: blur(24px) saturate(1.2);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 18px;
  box-shadow:
    0 -4px 24px rgba(0, 0, 0, 0.2),
    0 16px 48px rgba(0, 0, 0, 0.5),
    0 0 0 1px rgba(255, 255, 255, 0.04) inset;`,
`  background: var(--bg-glass-strong);
  backdrop-filter: blur(24px) saturate(1.2);
  -webkit-backdrop-filter: blur(24px) saturate(1.2);
  border: 1px solid var(--border-strong);
  border-radius: 18px;
  box-shadow:
    var(--shadow-3),
    0 0 0 1px var(--border-color) inset;`],

  [`.composer-card-box:focus-within {
  border-color: rgba(99, 102, 241, 0.5);
  box-shadow:
    0 -4px 24px rgba(0, 0, 0, 0.2),
    0 16px 48px rgba(0, 0, 0, 0.5),
    0 0 0 1px rgba(99, 102, 241, 0.2) inset,
    0 0 40px rgba(99, 102, 241, 0.12);
}`,
`.composer-card-box:focus-within {
  border-color: var(--border-focus);
  box-shadow:
    var(--shadow-3),
    var(--shadow-glow);
}`],

  ['border-bottom: 1px solid rgba(255, 255, 255, 0.04);', 'border-bottom: 1px solid var(--border-color);'],

  ['border: 1px solid rgba(99, 102, 241, 0.25);', 'border: 1px solid var(--border-focus);'],
  [`  background: rgba(99, 102, 241, 0.18);
  border-color: rgba(99, 102, 241, 0.4);`,
`  background: var(--bg-selected);
  border-color: var(--border-focus);`],

  ['border-color: rgba(245, 158, 11, 0.3);', 'border-color: var(--warn-soft);'],

  ['background: rgba(255, 255, 255, 0.05);', 'background: var(--bg-hover);'],
  [`  background: var(--accent);
  color: #ffffff;
  font-weight: 600;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.2);`,
`  background: var(--accent);
  color: var(--text-on-accent, var(--text-1));
  font-weight: 600;
  box-shadow: var(--shadow-1);`],

  // btn-send
  [`  background: linear-gradient(135deg, #6366f1, #4f46e5, #7c3aed);
  color: #fff;
  cursor: pointer;
  display: grid;
  place-items: center;
  box-shadow: 0 4px 16px rgba(99, 102, 241, 0.4);`,
`  background: var(--accent-gradient);
  color: var(--text-on-accent, var(--text-1));
  cursor: pointer;
  display: grid;
  place-items: center;
  box-shadow: var(--accent-glow);`],

  ['background: linear-gradient(135deg, transparent 40%, rgba(255, 255, 255, 0.15));',
   'background: linear-gradient(135deg, transparent 40%, var(--bg-hover));'],

  ['box-shadow: 0 6px 20px rgba(99, 102, 241, 0.5);', 'box-shadow: var(--shadow-glow, var(--accent-glow));'],

  // btn-stop
  ['border: 1px solid rgba(244, 63, 94, 0.35);', 'border: 1px solid var(--err);'],
  [`  background: rgba(244, 63, 94, 0.2);
  border-color: rgba(244, 63, 94, 0.5);
  box-shadow: 0 0 16px rgba(244, 63, 94, 0.15);`,
`  background: var(--err-soft);
  border-color: var(--err);
  box-shadow: var(--err-glow);`],

  ['border-top: 1px solid rgba(255, 255, 255, 0.04);', 'border-top: 1px solid var(--border-color);'],
  ['color: #94a3b8;', 'color: var(--text-3);'],
  ['background: var(--bg-inset, #0d1320);', 'background: var(--bg-inset, var(--bg-input));'],
  ['color: #fff;', 'color: var(--text-1);'],
  ['background: rgba(255, 255, 255, 0.08);', 'background: var(--bg-hover);'],
  ['background: linear-gradient(90deg, var(--ok), #34d399);', 'background: linear-gradient(90deg, var(--ok), var(--ok-soft));'],

  // autocomplete popover
  [`  box-shadow:
    0 -8px 32px rgba(0, 0, 0, 0.5),
    var(--shadow-3);`,
`  box-shadow:
    var(--shadow-lg),
    var(--shadow-3);`],

  // message-user
  [`  background: linear-gradient(135deg, rgba(99, 102, 241, 0.25), rgba(124, 58, 237, 0.2));
  border: 1px solid rgba(99, 102, 241, 0.35);
  color: #f8fafc;
  border-radius: 18px 18px 4px 18px;
  padding: 14px 20px;
  font-size: 14px;
  line-height: 1.6;
  box-shadow:
    0 4px 20px rgba(0, 0, 0, 0.3),
    0 0 0 1px rgba(99, 102, 241, 0.1) inset;`,
`  background: linear-gradient(135deg, var(--bg-selected), var(--accent-soft));
  border: 1px solid var(--border-focus);
  color: var(--text-1);
  border-radius: 18px 18px 4px 18px;
  padding: 14px 20px;
  font-size: 14px;
  line-height: 1.6;
  box-shadow:
    var(--shadow-2),
    0 0 0 1px var(--accent-soft) inset;`],

  // message-assistant
  [`  background: linear-gradient(180deg, var(--bg-elevated), rgba(19, 22, 34, 0.95));
  border: 1px solid rgba(255, 255, 255, 0.07);
  border-radius: 4px 18px 18px 18px;
  padding: 20px 22px;
  color: var(--text-1);
  font-size: 14px;
  line-height: 1.7;
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.3);`,
`  background: linear-gradient(180deg, var(--bg-elevated), var(--bg-panel));
  border: 1px solid var(--border-color);
  border-radius: 4px 18px 18px 18px;
  padding: 20px 22px;
  color: var(--text-1);
  font-size: 14px;
  line-height: 1.7;
  box-shadow: var(--shadow-2);`],

  // bubble copy btn
  [`  background: rgba(127, 127, 127, 0.1);
  border: 1px solid rgba(127, 127, 127, 0.2);`,
`  background: var(--bg-hover);
  border: 1px solid var(--border-color);`],

  ['background: rgba(99, 102, 241, 0.04);', 'background: var(--accent-soft);'],
  ['background: rgba(0, 0, 0, 0.35);', 'background: var(--bg-input);'],

  // thinking-box
  [`  border: 1px solid rgba(139, 92, 246, 0.15);
  border-radius: 12px;
  background: linear-gradient(180deg, rgba(139, 92, 246, 0.04), var(--bg-panel));`,
`  border: 1px solid var(--border-focus);
  border-radius: 12px;
  background: linear-gradient(180deg, var(--accent-soft), var(--bg-panel));`],

  ['border-color: rgba(139, 92, 246, 0.25);', 'border-color: var(--accent-2);'],
  [`  background: rgba(139, 92, 246, 0.04);
  border-bottom: 1px solid rgba(139, 92, 246, 0.08);`,
`  background: var(--accent-soft);
  border-bottom: 1px solid var(--border-color);`],
  ['background: rgba(139, 92, 246, 0.08);', 'background: var(--bg-active);'],

  // tool-card
  [`  border: 1px solid rgba(6, 182, 212, 0.12);
  border-radius: 12px;
  background: linear-gradient(180deg, rgba(6, 182, 212, 0.03), var(--bg-panel));`,
`  border: 1px solid var(--info-soft);
  border-radius: 12px;
  background: linear-gradient(180deg, var(--info-soft), var(--bg-panel));`],

  ['border-color: rgba(6, 182, 212, 0.22);', 'border-color: var(--info);'],
  [`  background: rgba(6, 182, 212, 0.04);
  border-bottom: 1px solid rgba(6, 182, 212, 0.08);`,
`  background: var(--info-soft);
  border-bottom: 1px solid var(--border-color);`],

  ['background: rgba(0, 0, 0, 0.25);', 'background: var(--bg-input);'],
  ['background: rgba(0, 0, 0, 0.3);', 'background: var(--bg-input);'],
  ['border: 1px solid rgba(239, 68, 68, 0.25);', 'border: 1px solid var(--err);'],

  // history card
  [`  border-color: rgba(99, 102, 241, 0.35);
  box-shadow: 0 10px 32px rgba(0, 0, 0, 0.4);`,
`  border-color: var(--border-focus);
  box-shadow: var(--shadow-3);`],

  ['background: rgba(255, 255, 255, 0.04);', 'background: var(--bg-hover);'],

  ['border-color: rgba(79, 140, 255, 0.35);', 'border-color: var(--border-focus);'],
  ['border-color: rgba(56, 189, 248, 0.35);', 'border-color: var(--info);'],
  ['border-color: rgba(239, 68, 68, 0.4);', 'border-color: var(--err);'],

  // chatgpt message
  ['box-shadow: 0 4px 20px rgba(0, 0, 0, 0.3);', 'box-shadow: var(--shadow-2);'],

  [`  background: linear-gradient(135deg, rgba(99, 102, 241, 0.25), rgba(124, 58, 237, 0.2));
  border-color: rgba(99, 102, 241, 0.35);
  color: #f8fafc;`,
`  background: linear-gradient(135deg, var(--bg-selected), var(--accent-soft));
  border-color: var(--border-focus);
  color: var(--text-1);`],

  [`  background: linear-gradient(180deg, var(--bg-elevated), rgba(19, 22, 34, 0.95));
  border-color: rgba(255, 255, 255, 0.07);`,
`  background: linear-gradient(180deg, var(--bg-elevated), var(--bg-panel));
  border-color: var(--border-color);`],

  // chatgpt tool status
  [`  background: rgba(239, 68, 68, 0.15);
  color: #f87171;`,
`  background: var(--err-soft);
  color: var(--err);`],

  [`  background: var(--danger-soft, rgba(239, 68, 68, 0.15));
  color: var(--danger, #ef4444);`,
`  background: var(--err-soft);
  color: var(--err);`],

  // typing pill
  [`  background: var(--bg-elevated);
  border: 1px solid rgba(99, 102, 241, 0.25);
  border-radius: 999px;
  box-shadow:
    0 4px 16px rgba(0, 0, 0, 0.3),
    0 0 12px rgba(99, 102, 241, 0.1);`,
`  background: var(--bg-elevated);
  border: 1px solid var(--border-focus);
  border-radius: 999px;
  box-shadow:
    var(--shadow-2),
    var(--accent-glow);`],

  // callouts
  ['.callout-note { background: rgba(99, 102, 241, 0.08); border-left-color: var(--accent-1); }',
   '.callout-note { background: var(--accent-soft); border-left-color: var(--accent); }'],
  ['.callout-tip { background: rgba(16, 185, 129, 0.08); border-left-color: var(--ok); }',
   '.callout-tip { background: var(--ok-soft); border-left-color: var(--ok); }'],
  ['.callout-important { background: rgba(249, 115, 22, 0.08); border-left-color: var(--warn); }',
   '.callout-important { background: var(--warn-soft); border-left-color: var(--warn); }'],
  ['.callout-warning { background: rgba(251, 191, 36, 0.08); border-left-color: var(--warn-soft); }',
   '.callout-warning { background: var(--warn-soft); border-left-color: var(--warn); }'],
  ['.callout-caution { background: rgba(239, 68, 68, 0.08); border-left-color: var(--error); }',
   '.callout-caution { background: var(--err-soft); border-left-color: var(--err); }'],
];

for (const [target, repl] of replacements) {
  content = content.replaceAll(target, repl);
}

fs.writeFileSync(filePath, content, 'utf8');
console.log('chat.css updated.');
