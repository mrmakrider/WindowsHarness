/**
 * runContext.js — Seam 6
 *
 * A frozen, plain-object view of the shared dependencies of a single agent run
 * (the `run()` orchestrator in `agentEngine.js`).
 *
 * The purpose is to let per-seam helpers (approval gate, tool executor, …) take
 * `(ctx, …args)` instead of closing over a large number of `run()` locals.
 *
 * Guardrails (from the refactor guide):
 *  - `RunContext` MUST be a frozen plain object — no hidden methods or mutable
 *    state of its own. Nested collaborators (`runState`, `workingMessages`,
 *    `configManager`, …) are shared by reference; the context object itself is
 *    immutable.
 *  - Event ordering stays under the control of the caller: helpers emit via
 *    `ctx.emit`, never via a module-global emitter.
 *  - **[`activeRuns`] ownership remains exclusively in `AgentEngine` — it is
 *    never referenced here.
 */
export function createRunContext({
  sessionId,
  runState,
  workingMessages,
  pMode,
  pConfig,
  onApprovalNeeded,
  onQuestionNeeded,
  allowSubagents,
  activePlugins,
  toolSchemaMap,
  errorHistory,
  toolOutputStore,
  toolRegistry,
  configManager,
  mediaOptions,
  userPrompt,
  emit,
}) {
  return Object.freeze({
    sessionId,
    runState,
    workingMessages,
    pMode,
    pConfig,
    onApprovalNeeded,
    onQuestionNeeded,
    allowSubagents,
    activePlugins,
    toolSchemaMap,
    errorHistory,
    toolOutputStore,
    toolRegistry,
    configManager,
    mediaOptions,
    userPrompt,
    emit,
  });
}
