/**
 * In-memory store and pagination buffer for tool outputs.
 * Ported from upstream ReadToolOutputTool.kt, ContextHygiene.kt & ToolOutputText.kt.
 *
 * Keeps large tool results (e.g. shell logs, large file contents, directory dumps)
 * retrievable without blowing up the active LLM context window.
 */

class ToolOutputStore {
  constructor(maxEntries = 500) {
    this.maxEntries = maxEntries;
    this.outputs = new Map(); // key -> { text, timestamp, sessionId }
  }

  _key(toolCallId, sessionId = null) {
    if (sessionId) {
      return `${sessionId}:${toolCallId}`;
    }
    return String(toolCallId);
  }

  /**
   * Persist a tool's full raw output.
   * @param {string} toolCallId
   * @param {string} text
   * @param {string} [sessionId]
   */
  set(toolCallId, text, sessionId = null) {
    if (!toolCallId) return;
    const str = typeof text === 'string' ? text : JSON.stringify(text);

    // Evict oldest if full
    if (this.outputs.size >= this.maxEntries) {
      const firstKey = this.outputs.keys().next().value;
      this.outputs.delete(firstKey);
    }

    const key = this._key(toolCallId, sessionId);
    this.outputs.set(key, {
      text: str,
      timestamp: Date.now(),
      sessionId: sessionId || null,
    });

    // Also index by bare toolCallId for cross-lookup
    if (sessionId && !this.outputs.has(toolCallId)) {
      this.outputs.set(toolCallId, {
        text: str,
        timestamp: Date.now(),
        sessionId: sessionId || null,
      });
    }
  }

  /**
   * Retrieve a tool's full raw output.
   * @param {string} toolCallId
   * @param {string} [sessionId]
   * @returns {string|null}
   */
  get(toolCallId, sessionId = null) {
    if (!toolCallId) return null;
    if (sessionId) {
      const scoped = this.outputs.get(this._key(toolCallId, sessionId));
      if (scoped) return scoped.text;
    }
    const bare = this.outputs.get(String(toolCallId));
    return bare ? bare.text : null;
  }

  /**
   * Clear entries for a session or everything.
   * @param {string} [sessionId]
   */
  clear(sessionId = null) {
    if (!sessionId) {
      this.outputs.clear();
      return;
    }
    for (const [key, entry] of this.outputs.entries()) {
      if (entry.sessionId === sessionId || key.startsWith(`${sessionId}:`)) {
        this.outputs.delete(key);
      }
    }
  }

  /**
   * Read a paged window from stored text.
   *
   * @param {string} output
   * @param {number} [offset=1] 1-based character offset
   * @param {number} [limit=4000] characters per page (1..12000)
   * @returns {string}
   */
  page(output, offset = 1, limit = 4000) {
    if (typeof output !== 'string') return '';
    const numOffset = Number.isInteger(offset) ? offset : parseInt(offset, 10) || 1;
    const numLimit = Number.isInteger(limit) ? limit : parseInt(limit, 10) || 4000;

    if (numOffset < 1) {
      throw new Error('offset must be greater than 0.');
    }
    if (numLimit < 1 || numLimit > 12000) {
      throw new Error('limit must be between 1 and 12000.');
    }

    if (numOffset > output.length) {
      return `[offset ${numOffset} is beyond end of output: ${output.length} chars]`;
    }

    let start = numOffset - 1;
    // Guard against splitting surrogate pairs
    if (start > 0 && output.charCodeAt(start) >= 0xdc00 && output.charCodeAt(start) <= 0xdfff) {
      // low surrogate, move back to high surrogate
      if (output.charCodeAt(start - 1) >= 0xd800 && output.charCodeAt(start - 1) <= 0xdbff) {
        start--;
      }
    }

    let end = Math.min(output.length, start + numLimit);
    if (end < output.length && output.charCodeAt(end - 1) >= 0xd800 && output.charCodeAt(end - 1) <= 0xdbff) {
      // high surrogate at end boundary, include matching low surrogate
      if (output.charCodeAt(end) >= 0xdc00 && output.charCodeAt(end) <= 0xdfff) {
        end++;
      }
    }

    const chunk = output.slice(start, end);
    const paginationNotice =
      `\n[showing chars ${start + 1}..${end} of ${output.length}` +
      (end < output.length ? `; next offset=${end + 1}` : '') +
      ']';

    return chunk + paginationNotice;
  }

  /**
   * Model-facing truncation when tool output exceeds budget.
   * Upstream ContextHygiene.kt: preserves head and tail slices, injecting
   * a recovery hint referencing read_tool_output.
   *
   * @param {string} text
   * @param {number} [maxChars=12000]
   * @param {string} [toolCallId=null]
   * @returns {string}
   */
  truncateForModel(text, maxChars = 12000, toolCallId = null) {
    if (typeof text !== 'string' || text.length <= maxChars) {
      return text;
    }

    const omitted = text.length - maxChars;
    const recovery = toolCallId
      ? ` Use read_tool_output with tool_call_id="${toolCallId}" and offset/limit to retrieve omitted text.`
      : '';
    const marker = `\n[truncated ${omitted} chars of tool output.${recovery}]\n`;
    const keep = Math.max(64, Math.floor((maxChars - marker.length) / 2));

    return text.slice(0, keep) + marker + text.slice(-keep);
  }
}

export const toolOutputStore = new ToolOutputStore();
export { ToolOutputStore };
