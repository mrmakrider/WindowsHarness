/**
 * commandRegistry.js — Extensible command registry (Phase 5 · T5.3).
 *
 * Backs a keyboard-first command palette. Modules register commands (actions,
 * navigation targets, tools, settings) and `search` returns ranked matches via
 * a small fuzzy subsequence scorer. Pure and injectable; the palette UI wiring
 * is separate.
 *
 * Command shape: { id, title, keywords?, category?, hint?, handler(ctx) }
 */

export function createSubsequenceScore(query) {
  const q = String(query || '')
    .toLowerCase()
    .trim();
  return function score(text) {
    if (!q) return 0;
    const t = String(text || '').toLowerCase();
    let qi = 0;
    let score = 0;
    let last = -1;
    for (let ti = 0; ti < t.length && qi < q.length; ti++) {
      if (t[ti] === q[qi]) {
        // Consecutive matches score higher.
        score += ti === last + 1 ? 2 : 1;
        last = ti;
        qi++;
      }
    }
    return qi === q.length ? score : -1;
  };
}

export function createCommandRegistry() {
  const commands = new Map();
  let scorer = createSubsequenceScore('');

  function setScorer(query) {
    scorer = createSubsequenceScore(query);
  }

  return {
    register(command) {
      if (!command || typeof command.id !== 'string' || !command.id) {
        throw new TypeError('register requires a command with a string id');
      }
      commands.set(command.id, command);
      return command.id;
    },
    unregister(id) {
      return commands.delete(id);
    },
    get(id) {
      return commands.get(id);
    },
    all() {
      return Array.from(commands.values());
    },
    count() {
      return commands.size;
    },
    search(query) {
      const q = String(query || '').trim();
      if (!q) {
        return this.all().sort((a, b) => (a.title || '').localeCompare(b.title || ''));
      }
      setScorer(q);
      const results = [];
      for (const cmd of commands.values()) {
        const haystack = [cmd.title, cmd.id, ...(cmd.keywords || [])].join(' ').toLowerCase();
        const s = scorer(haystack);
        if (s >= 0) results.push({ command: cmd, score: s });
      }
      results.sort((a, b) => b.score - a.score || (a.command.title || '').localeCompare(b.command.title || ''));
      return results.map(r => r.command);
    },
    execute(id, ctx) {
      const cmd = commands.get(id);
      if (!cmd) return { ok: false, reason: 'unknown-command' };
      if (typeof cmd.handler !== 'function') {
        return { ok: false, reason: 'no-handler' };
      }
      try {
        const out = cmd.handler(ctx || {});
        return { ok: true, command: cmd, result: out };
      } catch (error) {
        return { ok: false, reason: 'handler-error', error };
      }
    },
  };
}
