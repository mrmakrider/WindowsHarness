/**
 * Live Mode: Hands-Free Voice Pair-Programming
 * Ported from upstream AndroidHarness #22 (LiveMode.kt / LiveModeSession.kt)
 */

/** @typedef {Object} LiveExchange
 * @property {string} [user] - user utterance
 * @property {string} [assistant] - assistant response
 */

/**
 * Live Mode: Hands-Free Voice Pair-Programming
 * Ported from upstream AndroidHarness #22 (LiveMode.kt / LiveModeSession.kt)
 */

/** @readonly */
export const LiveModeAccess = {
  TALK: 'TALK', // No tools, purely conversational brainstorming
  READ: 'READ', // Read-only workspace inspection tools
  START_TASKS: 'START_TASKS', // Read tools + start_task handoff tool
};

/** @readonly */
export const LivePhase = {
  STARTING: 'STARTING',
  LISTENING: 'LISTENING',
  THINKING: 'THINKING',
  SPEAKING: 'SPEAKING',
  PAUSED: 'PAUSED',
};

export const LiveTranscript = {
  TAG: 'live_mode_conversation',

  /**
   * Format exchange array into tagged transcript string.
   * @param {Array<LiveExchange>} [exchanges=[]]
   * @returns {string}
   */
  format(exchanges = []) {
    let out = `<${this.TAG}>\n`;
    out += `<!-- Note: Recorded via voice Live Mode. Utterances may contain minor speech recognition phonetic errors. -->\n\n`;
    for (const ex of exchanges) {
      if (ex.user) {
        out += `User: ${ex.user}\n\n`;
      }
      if (ex.assistant) {
        out += `Assistant: ${ex.assistant}\n\n`;
      }
    }
    out += `</${this.TAG}>`;
    return out.trim();
  },

  /**
   * Parse tagged transcript back into exchange array.
   * @param {string} [content='']
   * @returns {Array<LiveExchange>}
   */
  parse(content = '') {
    const startTag = `<${this.TAG}>`;
    const endTag = `</${this.TAG}>`;
    const sIdx = content.indexOf(startTag);
    const eIdx = content.indexOf(endTag);
    if (sIdx === -1 || eIdx === -1) return [];

    const inner = content.slice(sIdx + startTag.length, eIdx);
    const lines = inner.split('\n');
    const exchanges = [];
    let curUser = '';
    let curAssistant = '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('<!--')) continue;
      if (trimmed.startsWith('User:')) {
        if (curUser || curAssistant) {
          exchanges.push({ user: curUser, assistant: curAssistant });
          curUser = '';
          curAssistant = '';
        }
        curUser = trimmed.slice(5).trim();
      } else if (trimmed.startsWith('Assistant:')) {
        curAssistant = trimmed.slice(10).trim();
      }
    }

    if (curUser || curAssistant) {
      exchanges.push({ user: curUser, assistant: curAssistant });
    }

    return exchanges;
  },

  /** @param {string} [text=''] @returns {boolean} */
  isTranscript(text = '') {
    return typeof text === 'string' && text.includes(`<${this.TAG}>`);
  },
};

/**
 * Returns the access-specific system prompt for voice pair-programming.
 * @param {keyof typeof LiveModeAccess} [accessLevel=LiveModeAccess.READ]
 * @param {string} [workspaceRoot='']
 * @returns {string}
 */
export function getLiveModeSystemPrompt(accessLevel = LiveModeAccess.READ, workspaceRoot = '') {
  let prompt = `You are Windows Harness Live Mode, an autonomous hands-free pair-programming voice companion.\n`;
  prompt += `Active Workspace: ${workspaceRoot || 'Current Project'}\n`;
  prompt += `You converse via voice with a developer. Keep your responses concise, natural, and directly speakable (avoid markdown tables, large ascii blocks, or lengthy fences).\n`;

  if (accessLevel === LiveModeAccess.TALK) {
    prompt += `ACCESS LEVEL: TALK ONLY.\nYou do not have tool access. Discuss architecture, ideas, debugging hypotheses, and conversational brainstorming.\n`;
  } else if (accessLevel === LiveModeAccess.READ) {
    prompt += `ACCESS LEVEL: READ ONLY.\nYou have read-only tools to inspect files, directory structures, and git status. When asked about code, look up the files first, then answer concisely.\n`;
  } else if (accessLevel === LiveModeAccess.START_TASKS) {
    prompt += `ACCESS LEVEL: START TASKS.\nYou have read-only tools to inspect the workspace, plus the 'start_task' tool.\n`;
    prompt += `When the developer asks you to perform an execution task, write changes, or run tests, inspect what is needed, then call 'start_task' with a clear, self-contained brief to hand off execution to the full coding agent.\n`;
  }

  return prompt;
}

/**
 * Tool schema for start_task handoff.
 */
export function getStartTaskSchema() {
  return {
    name: 'start_task',
    description:
      'Handoff an actionable implementation plan or coding task to the main autonomous agent for user-approved execution.',
    parameters: {
      type: 'object',
      properties: {
        brief: {
          type: 'string',
          description:
            'A detailed, actionable description of what the main agent should execute, including target files and requirements.',
        },
      },
      required: ['brief'],
    },
  };
}

export default {
  LiveModeAccess,
  LivePhase,
  LiveTranscript,
  getLiveModeSystemPrompt,
  getStartTaskSchema,
};
