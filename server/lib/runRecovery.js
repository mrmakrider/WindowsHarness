/**
 * Windows Harness — RunRecovery & Prompt Resolution
 * Ported and adapted from Sanuu7/AndroidHarness RunRecovery.kt / TaskControl.kt
 */

export const RunRecovery = {
  CONTINUE_PROMPT:
    'Resume the interrupted task from saved progress. Completed tool results are authoritative. Inspect uncertain outcomes before further actions; do not repeat completed operations.',

  MAX_PROMPT_CHARS: 2000,

  /**
   * The chat's own prompt wins, then the app setting, then the built-in text.
   * Blank values never win. Truncated to MAX_PROMPT_CHARS.
   *
   * @param {string|null|undefined} chatPrompt
   * @param {string|null|undefined} appPrompt
   * @returns {string}
   */
  resolvePrompt(chatPrompt, appPrompt = '') {
    if (typeof chatPrompt === 'string' && chatPrompt.trim().length > 0) {
      return chatPrompt.trim().slice(0, this.MAX_PROMPT_CHARS);
    }
    if (typeof appPrompt === 'string' && appPrompt.trim().length > 0) {
      return appPrompt.trim().slice(0, this.MAX_PROMPT_CHARS);
    }
    return this.CONTINUE_PROMPT;
  },

  /**
   * Text the user typed, trimmed and capped; null when it is empty or just
   * the prompt that would apply anyway.
   *
   * @param {string|null|undefined} typed
   * @param {string|null|undefined} fallback
   * @returns {string|null}
   */
  customPrompt(typed, fallback = '') {
    if (!typed || typeof typed !== 'string') return null;
    const trimmed = typed.trim().slice(0, this.MAX_PROMPT_CHARS).trim();
    if (!trimmed || trimmed === (fallback || '').trim()) return null;
    return trimmed;
  },

  CHAT_CONTINUATION_ID_PREFIX: 'internal-chat-continuation-',

  isInternalChatContinuation(id) {
    return typeof id === 'string' && id.startsWith(this.CHAT_CONTINUATION_ID_PREFIX);
  },
};
