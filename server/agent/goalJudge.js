/**
 * goalJudge.js — Multi-turn autonomous goal state & verification judge.
 *
 * Ported from Sanuu7/AndroidHarness GoalJudge.kt (4.1):
 * manages `/goal` tasks with configurable turn/token/cost/time limits, an
 * optional verification command (`checkCommand`), 2–8 tracked sub-parts,
 * per-turn `changed` summaries, pause/resume in place, and "Keep improving".
 */

export const GOAL_DEFAULTS = Object.freeze({
  TURN_LIMIT: 20,
  MAX_TURN_LIMIT: 100,
  MAX_GOAL_CHARS: 4000,
  MAX_HISTORY: 100,
  MAX_PARTS: 8,
});

export const GOAL_STATUS = Object.freeze({
  ACTIVE: 'active',
  IMPROVING: 'improving',
  BLOCKED: 'blocked',
  MET: 'met',
  LIMIT: 'limit',
  PAUSED: 'paused',
  STOPPED: 'stopped',
});

export function createGoalState({
  goalText,
  turnLimit = GOAL_DEFAULTS.TURN_LIMIT,
  checkCommand = null,
  keepImproving = false,
  improveFocus = [],
  improveQueue = [],
  tokenBudget = 0,
  costBudgetUsd = 0,
  timeBudgetMinutes = 0,
} = {}) {
  const text = String(goalText || '').trim().slice(0, GOAL_DEFAULTS.MAX_GOAL_CHARS);
  if (!text) throw new Error('Goal description is required.');
  const limit = Math.max(1, Math.min(GOAL_DEFAULTS.MAX_TURN_LIMIT, Number(turnLimit) || GOAL_DEFAULTS.TURN_LIMIT));

  return {
    text,
    status: GOAL_STATUS.ACTIVE,
    turns: 0,
    turnLimit: limit,
    lastReason: null,
    setAt: Date.now(),
    startedAt: Date.now(),
    checkCommand: checkCommand ? String(checkCommand).trim() : null,
    history: [],
    parts: [],
    keepImproving: Boolean(keepImproving),
    reachedAtTurn: null,
    improveFocus: Array.isArray(improveFocus) ? improveFocus.map(s => String(s).trim()).filter(Boolean) : [],
    improveQueue: Array.isArray(improveQueue) ? improveQueue.map(s => String(s).trim()).filter(Boolean) : [],
    tokenBudget: Math.max(0, Number(tokenBudget) || 0),
    costBudgetUsd: Math.max(0, Number(costBudgetUsd) || 0),
    timeBudgetMinutes: Math.max(0, Number(timeBudgetMinutes) || 0),
    tokensUsed: 0,
    costUsedUsd: 0,
  };
}

/**
 * Parse a `/goal` slash command line into `{ text, turnLimit, checkCommand, keepImproving }`.
 * Supports optional inline flags: `--turns=N`, `--check="..."`, `--improve`.
 */
export function parseGoalSlashCommand(raw) {
  const trimmed = String(raw || '').trim();
  if (!/^\/goal\b/i.test(trimmed)) return null;
  let rest = trimmed.replace(/^\/goal\b/i, '').trim();

  let turnLimit = GOAL_DEFAULTS.TURN_LIMIT;
  let checkCommand = null;
  let keepImproving = false;

  const turnsMatch = rest.match(/(?:^|\s)--turns(?:=|\s+)(\d+)/i);
  if (turnsMatch) {
    turnLimit = Math.max(1, Math.min(GOAL_DEFAULTS.MAX_TURN_LIMIT, parseInt(turnsMatch[1], 10)));
    rest = rest.replace(turnsMatch[0], ' ');
  }

  const checkMatch = rest.match(/(?:^|\s)--check(?:=|\s+)(?:"([^"]+)"|'([^']+)'|(\S+))/i);
  if (checkMatch) {
    checkCommand = (checkMatch[1] || checkMatch[2] || checkMatch[3] || '').trim() || null;
    rest = rest.replace(checkMatch[0], ' ');
  }

  if (/(?:^|\s)--improve(?:\s|$)/i.test(rest)) {
    keepImproving = true;
    rest = rest.replace(/(?:^|\s)--improve(?=\s|$)/i, ' ');
  }

  return {
    text: rest.replace(/\s+/g, ' ').trim(),
    turnLimit,
    checkCommand,
    keepImproving,
  };
}

/**
 * Parse the judge model's JSON response into a normalized GoalVerdict.
 */
export function parseGoalJudgeVerdict(rawText) {
  const text = String(rawText || '').trim();
  if (!text) {
    return { outcome: 'CONTINUE', reason: 'Empty judge response.', next: 'Continue working toward the goal.', parts: [], changed: '' };
  }

  // Extract JSON object from fenced block or inline JSON
  let jsonText = text;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    jsonText = fenced[1].trim();
  } else {
    const first = text.indexOf('{');
    const last = text.lastIndexOf('}');
    if (first !== -1 && last > first) {
      jsonText = text.slice(first, last + 1);
    }
  }

  try {
    const obj = JSON.parse(jsonText);
    const rawOutcome = String(obj.outcome || 'CONTINUE').toUpperCase().trim();
    const outcome = ['MET', 'CONTINUE', 'BLOCKED', 'IMPROVE'].includes(rawOutcome) ? rawOutcome : 'CONTINUE';
    const reason = String(obj.reason || '').trim().slice(0, 600) || `Verdict: ${outcome}`;
    const next = String(obj.next || '').trim().slice(0, 600);
    const changed = String(obj.changed || '').trim().slice(0, 600);

    const parts = Array.isArray(obj.parts)
      ? obj.parts
          .slice(0, GOAL_DEFAULTS.MAX_PARTS)
          .map(p => {
            if (!p || typeof p !== 'object') return null;
            const name = String(p.name || '').trim().slice(0, 80);
            if (!name) return null;
            return { name, done: Boolean(p.done) };
          })
          .filter(Boolean)
      : [];

    return { outcome, reason, next, parts, changed };
  } catch {
    return {
      outcome: 'CONTINUE',
      reason: text.slice(0, 300),
      next: 'Verify remaining requirements and continue.',
      parts: [],
      changed: '',
    };
  }
}

/**
 * Fold a check verdict into a GoalState and return the updated state.
 */
export function applyGoalCheck(goalState, verdict, { checkCommandPassed = null, turnNumber = null } = {}) {
  const turn = turnNumber ?? goalState.turns + 1;
  let effectiveOutcome = verdict.outcome;

  // If a checkCommand was configured and failed, the goal cannot be MET yet.
  if (goalState.checkCommand && checkCommandPassed === false && (effectiveOutcome === 'MET' || effectiveOutcome === 'IMPROVE')) {
    effectiveOutcome = 'CONTINUE';
  }

  const prevParts = Array.isArray(goalState.parts) ? goalState.parts : [];
  const mergedParts =
    verdict.parts && verdict.parts.length > 0
      ? verdict.parts.map(vp => {
          const prev = prevParts.find(p => p.name.toLowerCase() === vp.name.toLowerCase());
          return {
            name: vp.name,
            done: Boolean(vp.done),
            doneAtTurn: vp.done ? prev?.doneAtTurn || turn : null,
          };
        })
      : prevParts;

  const checkEntry = {
    turn,
    outcome: effectiveOutcome,
    reason: verdict.reason,
    next: verdict.next || '',
    changed: verdict.changed || '',
    at: Date.now(),
  };

  let nextStatus = goalState.status;
  let reachedAtTurn = goalState.reachedAtTurn;
  let improveQueue = [...(goalState.improveQueue || [])];

  if (effectiveOutcome === 'MET') {
    if (goalState.keepImproving) {
      if (reachedAtTurn == null) reachedAtTurn = turn;
      nextStatus = GOAL_STATUS.IMPROVING;
    } else {
      nextStatus = GOAL_STATUS.MET;
    }
  } else if (effectiveOutcome === 'IMPROVE') {
    if (reachedAtTurn == null) reachedAtTurn = turn;
    if (improveQueue.length > 0) improveQueue.shift();
    nextStatus = GOAL_STATUS.IMPROVING;
  } else if (effectiveOutcome === 'BLOCKED') {
    nextStatus = GOAL_STATUS.BLOCKED;
  } else {
    nextStatus = GOAL_STATUS.ACTIVE;
  }

  // Enforce turn limit & optional budgets
  if (
    nextStatus !== GOAL_STATUS.MET &&
    nextStatus !== GOAL_STATUS.BLOCKED &&
    (turn >= goalState.turnLimit || isGoalBudgetExceeded(goalState))
  ) {
    nextStatus = GOAL_STATUS.LIMIT;
  }

  return {
    ...goalState,
    status: nextStatus,
    reachedAtTurn,
    lastReason: verdict.reason,
    parts: mergedParts,
    improveQueue,
    history: [...(goalState.history || []), checkEntry].slice(-GOAL_DEFAULTS.MAX_HISTORY),
  };
}

export function isGoalBudgetExceeded(goalState) {
  if (!goalState) return false;
  if (goalState.tokenBudget > 0 && goalState.tokensUsed >= goalState.tokenBudget) return true;
  if (goalState.costBudgetUsd > 0 && goalState.costUsedUsd >= goalState.costBudgetUsd) return true;
  if (goalState.timeBudgetMinutes > 0 && Date.now() - (goalState.startedAt || goalState.setAt) >= goalState.timeBudgetMinutes * 60_000) {
    return true;
  }
  return false;
}

/**
 * Build the prompt sent to the separate verification pass after a goal turn finishes.
 */
export function buildGoalJudgePrompt(goalState, { lastAssistantText = '', checkResult = null } = {}) {
  const partsHint =
    goalState.parts?.length > 0
      ? `Previously tracked parts:\n${goalState.parts.map(p => `- ${p.name}: ${p.done ? 'done' : 'pending'}`).join('\n')}`
      : 'Split the goal into 2 to 8 concrete named parts.';

  const checkSection = goalState.checkCommand
    ? `\nRequired check command: \`${goalState.checkCommand}\`\nCheck execution outcome: ${
        checkResult
          ? `${checkResult.passed ? 'PASSED' : 'FAILED'} (exit ${checkResult.exitCode ?? 0})\n${String(checkResult.output || '').slice(0, 2000)}`
          : 'Not yet run'
      }`
    : '';

  const improveSection =
    goalState.keepImproving && (goalState.reachedAtTurn != null || goalState.status === GOAL_STATUS.IMPROVING)
      ? `\nKeep-improving mode is active. Focus areas: ${(goalState.improveFocus || []).join(', ') || 'general quality'}. Queued user improvements: ${
          (goalState.improveQueue || []).join('; ') || 'none'
        }. If the main goal is already met and remaining turns should polish it, return outcome "IMPROVE" with one concrete improvement in "next" (or "MET" if no worthwhile improvement remains).`
      : '';

  return (
    `You are the independent verification judge for an autonomous agent goal.\n` +
    `Goal: ${goalState.text}\n` +
    `Turn: ${goalState.turns + 1} of ${goalState.turnLimit}\n` +
    `${partsHint}${checkSection}${improveSection}\n\n` +
    `Latest agent turn output:\n"""\n${String(lastAssistantText || '').slice(0, 6000)}\n"""\n\n` +
    `Respond ONLY with a single valid JSON object:\n` +
    `{\n` +
    `  "outcome": "MET" | "CONTINUE" | "BLOCKED" | "IMPROVE",\n` +
    `  "changed": "One short sentence describing what the latest turn changed.",\n` +
    `  "reason": "Concise explanation of why the goal is met, needs more work, or is blocked on the user.",\n` +
    `  "next": "Exact next concrete step if CONTINUE or IMPROVE, else empty string.",\n` +
    `  "parts": [{ "name": "Short part name", "done": true }]\n` +
    `}`
  );
}

export function buildGoalKickoffPrompt(goalState) {
  let note =
    `[Goal Mode Active — Turn 1/${goalState.turnLimit}]\n` +
    `Finish line: ${goalState.text}\n` +
    `Work steadily toward this goal. An independent check runs after each turn until all requirements are met.`;
  if (goalState.checkCommand) {
    note += `\nRequired verification command after your last change: \`${goalState.checkCommand}\``;
  }
  return note;
}

export function buildGoalContinuePrompt(goalState, verdict) {
  const header =
    verdict.outcome === 'IMPROVE'
      ? `[Goal Keep-Improving — Turn ${goalState.turns + 1}/${goalState.turnLimit}]`
      : `[Goal Continuation — Turn ${goalState.turns + 1}/${goalState.turnLimit}]`;
  const queued = goalState.improveQueue?.[0];
  const nextStep = queued || verdict.next || 'Continue completing the remaining goal parts.';
  return `${header}\nJudge feedback: ${verdict.reason}\nNext step: ${nextStep}`;
}
