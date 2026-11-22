/**
 * QuestionAutoContinue — handles automated resolution for unanswered agent questions.
 * Upstream AndroidHarness parity (commit 6744171a #87).
 *
 * When an agent asks a question with options, the model typically recommends one option
 * (either by appending "(Recommended)" or passing it as a hint). If the user does not
 * answer within a configurable timeout (default 5 minutes), the app continues with
 * the recommended option and notes to the model that the app chose on the user's behalf.
 */

const RECOMMENDED_MARKER = /\s*[(\[]\s*recommended\s*[)\]]\s*/i;

export class QuestionAutoContinue {
  static DELAY_MS = 5 * 60 * 1000; // 5 minutes

  /**
   * Cleans an option label by stripping "(Recommended)" markers.
   */
  static clean(text) {
    if (typeof text !== 'string') return '';
    const cleaned = text.replace(RECOMMENDED_MARKER, ' ').trim();
    return cleaned || text.trim();
  }

  /**
   * Resolves the recommended option index/indices from options and hints.
   *
   * @param {string[]} options - List of option strings.
   * @param {string[]|string} [namedHints] - Optional hint(s) or 1-based index numbers.
   * @param {boolean} [multiSelect=false] - Whether multiple options can be chosen.
   * @returns {{ labels: string[], recommended: number[] }}
   */
  static resolve(options = [], namedHints = [], multiSelect = false) {
    if (!Array.isArray(options) || options.length === 0) {
      return { labels: [], recommended: [] };
    }

    const labels = options.map(opt => this.clean(opt));
    const picked = new Set();

    // 1. Detect options explicitly tagged with "(Recommended)"
    options.forEach((text, idx) => {
      if (typeof text === 'string' && RECOMMENDED_MARKER.test(text)) {
        picked.add(idx);
      }
    });

    // 2. Process named hints (option text or 1-based integer strings)
    const hintsList = Array.isArray(namedHints) ? namedHints : namedHints != null ? [String(namedHints)] : [];

    for (const rawHint of hintsList) {
      if (rawHint == null) continue;
      const hint = String(rawHint).trim();
      if (!hint) continue;

      // Try matching by label text (case-insensitive)
      const cleanHint = this.clean(hint).toLowerCase();
      const textIdx = labels.findIndex(l => l.toLowerCase() === cleanHint);
      if (textIdx >= 0) {
        picked.add(textIdx);
        continue;
      }

      // Try matching by 1-based number
      const num = parseInt(hint, 10);
      if (!isNaN(num) && num >= 1 && num <= labels.length) {
        picked.add(num - 1);
      }
    }

    // 3. Fallback to option 0 if no recommendation was detected
    let chosen = Array.from(picked).sort((a, b) => a - b);
    if (chosen.length === 0) {
      chosen = [0];
    }

    return {
      labels,
      recommended: multiSelect ? chosen : chosen.slice(0, 1),
    };
  }

  /**
   * Builds the formatted answer text from the chosen option labels.
   */
  static formatAutoAnswer(labels, recommended) {
    if (!Array.isArray(recommended) || recommended.length === 0) return '';
    return recommended
      .map(idx => labels[idx])
      .filter(Boolean)
      .join('; ');
  }

  /**
   * The explanatory notice returned as the tool result, informing the model that
   * the choice was automated due to timeout and not an explicit user decision.
   */
  static formatAutoContinueNotice(answer) {
    return (
      `The user did not answer within 5 minutes, so the app continued with the option you recommended: ${answer}. ` +
      `This was not the user's own choice. Carry on with it, say in your next message that you did, and be ready to change course.`
    );
  }

  /**
   * Formats remaining countdown duration as m:ss.
   */
  static formatRemaining(deadlineMs, nowMs = Date.now()) {
    const diff = Math.max(0, deadlineMs - nowMs);
    const totalSec = Math.ceil(diff / 1000);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  }
}
