/**
 * cavemanMode.js — Optional terse "Caveman" reply modes.
 *
 * Ported from Sanuu7/AndroidHarness Caveman reply modes (FEATURES.md):
 * lets the user dial response verbosity down (`off` | `lite` | `full` | `ultra`)
 * while preserving exact code blocks, file paths, tool calls, and commands.
 */

export const CAVEMAN_MODES = Object.freeze(['off', 'lite', 'full', 'ultra']);

export function normalizeCavemanMode(mode) {
  const s = String(mode || 'off').trim().toLowerCase();
  return CAVEMAN_MODES.includes(s) ? s : 'off';
}

export function buildCavemanPrompt(mode = 'off') {
  const m = normalizeCavemanMode(mode);
  if (m === 'off') return '';

  const rules = {
    lite:
      'CAVEMAN MODE (LITE): Keep prose concise and direct. Cut filler, greetings, and throat-clearing. Keep full technical precision, code blocks, file paths, and command syntax intact.',
    full:
      'CAVEMAN MODE (FULL): Speak terse like caveman — short fragments, drop articles ("a/an/the") and pleasantries, bullet key facts only. NEVER alter code blocks, file paths, symbol names, or shell commands.',
    ultra:
      'CAVEMAN MODE (ULTRA): Maximum compression. Shortest telegraphic phrases or single-line bullets only. Zero filler words. Keep code blocks, exact identifiers, file paths, and errors verbatim.',
  };

  return `\n\n=== REPLY STYLE: ${rules[m]} ===\n`;
}
