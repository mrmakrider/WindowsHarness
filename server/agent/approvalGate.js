/**
 * approvalGate.js — Seam 6
 *
 * Encapsulates the two interactive "gate" points inside an agent run:
 *
 *  1. `awaitApproval` — permission gating for risky tools in CONFIRM_* modes.
 *     Writes the pending-approval resolver onto `ctx.runState.pendingApproval`
 *     (exactly as the original `run()` loop did) and resolves when the engine
 *     or user answers via `AgentEngine.resolveApproval`.
 *
 *  2. `awaitQuestion` — the `ask_user` tool pausing (upstream QuestionAutoContinue
 *     parity). Writes the pending-question resolver onto
 *     `ctx.runState.pendingQuestion` and implements the auto-continue timer.
 *
 * Guardrails:
 *  - Both helpers are stateful (they mutate `ctx.runState` residue slots and
 *    call `ctx.emit`), so they are NOT pure modules — they are the sanctioned
 *    "stateful helpers via ctx.emit" pattern.
 *  - `activeRuns` ownership stays in `AgentEngine`; we only touch the resolver
 *    slots on the shared `runState`.
 */
import { QuestionAutoContinue } from '../lib/questionAutoContinue.js';

/** Tools that require approval under CONFIRM_RISKY (kept in sync with the original run() list). */
export const RISKY_TOOLS = new Set(['shell', 'shell_background', 'delete_file', 'git_commit']);

/** Decide whether a tool call needs user approval for a given permission mode. */
export function needsApproval(pMode, toolName) {
  return pMode === 'CONFIRM_ALL' || (pMode === 'CONFIRM_RISKY' && RISKY_TOOLS.has(toolName));
}

/**
 * Gate a tool call behind user approval (CONFIRM_* modes).
 * @param {object} ctx frozen RunContext
 * @param {object} call the staged tool call `{ id, name, arguments }`
 * @returns {Promise<boolean>} `true` to execute, `false` if denied by the user.
 */
export async function awaitApproval(ctx, call) {
  if (!needsApproval(ctx.pMode, call.name)) return true;
  if (!ctx.onApprovalNeeded) return true;

  ctx.emit('approval_needed', {
    sessionId: ctx.sessionId,
    callId: call.id,
    toolName: call.name,
    arguments: call.arguments,
  });

  const approved = await new Promise(resolve => {
    ctx.runState.pendingApproval = { resolve };
  });
  ctx.runState.pendingApproval = null;
  return approved;
}

/**
 * Handle an `ask_user` tool call: emit `question_needed`, wait for the answer
 * (manual via `AgentEngine.resolveQuestion`, or auto-continue on timeout), then
 * format the tool result + the content that should be pushed into the working
 * message list.
 *
 * @returns {Promise<{result: object, toolContent: string}|null>}
 *   `null` when the call is not an `ask_user` or no `onQuestionNeeded` handler
 *   is registered (the caller then falls through to normal execution).
 */
export async function awaitQuestion(ctx, call) {
  if (call.name !== 'ask_user') return null;
  if (!ctx.onQuestionNeeded) return null;

  const rawOptions = Array.isArray(call.arguments?.options) ? call.arguments.options : [];
  const multiSelect = Boolean(call.arguments?.multiSelect);
  const namedHints = Array.isArray(call.arguments?.recommended)
    ? call.arguments.recommended
    : call.arguments?.recommended
      ? [String(call.arguments.recommended)]
      : [];

  const { labels, recommended } = QuestionAutoContinue.resolve(rawOptions, namedHints, multiSelect);
  const autoContinueEnabled = ctx.configManager?.getSettings?.()?.autoContinueQuestions !== false;
  const timeoutMs = ctx.configManager?.getSettings?.()?.questionTimeoutMs || QuestionAutoContinue.DELAY_MS;
  const hasOptions = labels.length > 0;

  let timer = null;
  let deadline = null;

  if (autoContinueEnabled && hasOptions) {
    deadline = Date.now() + timeoutMs;
  }

  ctx.emit('question_needed', {
    sessionId: ctx.sessionId,
    callId: call.id,
    question: call.arguments?.question,
    options: labels,
    rawOptions,
    multiSelect,
    recommended,
    autoContinue: autoContinueEnabled && hasOptions,
    deadline,
  });

  const answer = await new Promise(resolve => {
    ctx.runState.pendingQuestion = { resolve };
    if (autoContinueEnabled && hasOptions) {
      timer = setTimeout(() => {
        const autoAnswer = QuestionAutoContinue.formatAutoAnswer(labels, recommended);
        const notice = QuestionAutoContinue.formatAutoContinueNotice(autoAnswer);
        ctx.emit('question_auto_continued', {
          sessionId: ctx.sessionId,
          callId: call.id,
          chosen: autoAnswer,
          recommended,
        });
        resolve({ text: autoAnswer, autoContinued: true, notice });
      }, timeoutMs);
    }
  });

  if (timer) clearTimeout(timer);
  ctx.runState.pendingQuestion = null;

  let questionResult;
  if (answer && typeof answer === 'object' && answer.autoContinued) {
    questionResult = {
      answer: answer.text,
      autoContinued: true,
      note: answer.notice,
    };
  } else {
    const ansText = typeof answer === 'string' ? answer : answer?.text || 'User provided no answer.';
    questionResult = { answer: ansText };
  }

  return {
    result: questionResult,
    toolContent: questionResult.autoContinued ? questionResult.note : JSON.stringify(questionResult),
  };
}
