/**
 * toolExecutor.js — Seam 7
 *
 * Executes the staged tool calls of a single agent turn. This is the per-call
 * execution loop that previously lived inline inside `AgentEngine.run()`.
 *
 * It is a *stateful helper via ctx.emit*: it mutates the shared
 * `ctx.workingMessages` / `ctx.errorHistory` and emits lifecycle events through
 * `ctx.emit` so event ordering stays deterministic. Guardrails:
 *  - `activeRuns` ownership stays exclusively in `AgentEngine`.
 *  - No module-global mutable state — everything stateful lives on `runState`
 *    and the shared collections passed in via the frozen `ctx`.
 *  - Approval / question gating delegates to `approvalGate.js` (seam 6).
 */
import { PluginHooks } from '../lib/pluginHooks.js';
import { maskSecretsInObject } from '../lib/security.js';
import { emptyArgumentsHint } from '../lib/formatUtils.js';
import { awaitApproval, awaitQuestion } from './approvalGate.js';

/**
 * Run the execution gate for every staged tool call in this turn.
 * Mutates `ctx.workingMessages` and emits events. Returns nothing.
 */
export async function executeToolCalls(ctx, currentToolCalls) {
  const {
    runState,
    sessionId,
    workingMessages,
    pMode,
    allowSubagents,
    activePlugins,
    toolSchemaMap,
    errorHistory,
    toolOutputStore,
    configManager,
    pConfig,
    toolRegistry,
  } = ctx;

  for (const call of currentToolCalls) {
    if (runState.isCancelled || runState.abortController?.signal?.aborted) break;

    ctx.emit('tool_started', { sessionId, call });

    // Permission gating (seam 6 → approvalGate.awaitApproval)
    const granted = await awaitApproval(ctx, call);
    if (!granted) {
      const deniedResult = { error: `Tool call ${call.name} was denied by the user.` };
      ctx.emit('tool_finished', { sessionId, callId: call.id, result: deniedResult });
      workingMessages.push({
        role: 'tool',
        toolCallId: call.id,
        toolName: call.name,
        content: JSON.stringify(deniedResult),
      });
      continue;
    }

    // Handle ask_user tool pausing (seam 6 → approvalGate.awaitQuestion)
    if (call.name === 'ask_user' && ctx.onQuestionNeeded) {
      const q = await awaitQuestion(ctx, call);
      ctx.emit('tool_finished', { sessionId, callId: call.id, result: q.result });
      workingMessages.push({
        role: 'tool',
        toolCallId: call.id,
        toolName: call.name,
        content: q.toolContent,
      });
      continue;
    }

    // Reject tool calls whose arguments were truncated mid-JSON so the model
    // can retry or split them instead of executing garbage `{ raw: ... }` args.
    if (call._malformedArguments) {
      const parseErrResult = {
        error: `Tool call '${call.name}' had truncated/invalid JSON arguments (likely cut off by output token limit). Re-issue the call with valid JSON or break large writes into smaller pieces.`,
      };
      ctx.emit('tool_finished', { sessionId, callId: call.id, result: parseErrResult });
      workingMessages.push({
        role: 'tool',
        toolCallId: call.id,
        toolName: call.name,
        content: JSON.stringify(parseErrResult),
      });
      continue;
    }

    // Check PluginHooks tool.before
    try {
      const beforeHook = await PluginHooks.invoke(activePlugins, 'tool.before', {
        sessionId,
        tool: call.name,
        arguments: call.arguments,
      });
      if (beforeHook.denied) {
        const hookDeniedResult = {
          error: `Tool call '${call.name}' blocked by plugin hook: ${beforeHook.denied}`,
        };
        ctx.emit('tool_finished', { sessionId, callId: call.id, result: hookDeniedResult });
        workingMessages.push({
          role: 'tool',
          toolCallId: call.id,
          toolName: call.name,
          content: JSON.stringify(hookDeniedResult),
        });
        continue;
      }
    } catch {}

    // Normal Tool execution
    let result;
    try {
      if (runState.isCancelled || runState.abortController?.signal?.aborted) {
        result = { error: 'Action cancelled: agent stopped by user.', cancelled: true };
      } else {
        result = await toolRegistry.executeTool(call.name, call.arguments, {
          fullAccess: pMode === 'FULL_ACCESS',
          allowSubagents,
          sessionId,
          toolCallId: call.id,
          signal: runState.abortController?.signal,
          userDataDir: runState.userDataDir,
          userId: runState.userId,
          mediaOptions: ctx.mediaOptions || null,
          userPrompt: ctx.userPrompt || '',
          fromAgentRun: true,
        });
      }
    } catch (toolErr) {
      if (toolErr.name === 'AbortError' || runState.isCancelled || runState.abortController?.signal?.aborted) {
        result = { error: 'Action cancelled: agent stopped by user.', cancelled: true };
      } else {
        result = { error: toolErr.message };
      }
    }

    if (runState.isCancelled || runState.abortController?.signal?.aborted) {
      result = result || { error: 'Action cancelled: agent stopped by user.', cancelled: true };
      ctx.emit('tool_finished', { sessionId, callId: call.id, result });
      break;
    }

    ctx.emit('tool_finished', { sessionId, callId: call.id, result });

    // Ported hint (upstream ToolFailurePolicy): when the tool sends empty
    // arguments but its schema requires fields, prefix guidance to the
    // tool result so the model learns what to supply on the next attempt.
    // Mask secret-like patterns (API keys, tokens) before the result enters
    // the model context or the tool output store, so credentials never leak
    // into the conversation or the persisted store.
    const maskedResult = maskSecretsInObject(result);
    let toolContent = typeof maskedResult === 'string' ? maskedResult : JSON.stringify(maskedResult);
    const hint = emptyArgumentsHint(call.name, call.arguments, toolSchemaMap.get(call.name));
    if (hint) {
      toolContent = typeof maskedResult === 'string' ? `${toolContent}\n\n${hint}` : toolContent;
      if (typeof maskedResult !== 'string') {
        toolContent = JSON.stringify({ ...maskedResult, agentHint: hint });
      }
    }

    // Persist full untruncated output in toolOutputStore
    toolOutputStore.set(call.id, toolContent, sessionId);

    // Truncate for model if exceeding budget (upstream ContextHygiene.kt)
    const adaptiveSettings = configManager?.getSettings()?.adaptiveMediaRouting || {};
    const autoTrunc = adaptiveSettings.autoTruncateLargeOutput !== false;
    const maxCtx = pConfig?.contextWindow || configManager?.getSettings()?.globalModelDefaults?.contextWindow || 128000;
    const truncateLimit = autoTrunc ? Math.max(3000, Math.min(16000, Math.floor(maxCtx * 0.2))) : 32000;
    const modelToolContent = toolOutputStore.truncateForModel(toolContent, truncateLimit, call.id);

    workingMessages.push({
      role: 'tool',
      toolCallId: call.id,
      toolName: call.name,
      content: modelToolContent,
    });

    // Check PluginHooks tool.after
    try {
      const afterHook = await PluginHooks.invoke(activePlugins, 'tool.after', {
        sessionId,
        tool: call.name,
        arguments: call.arguments,
        result,
      });
      if (afterHook.instructions) {
        workingMessages.push({
          role: 'user',
          content: `[Plugin Notice: ${afterHook.instructions}]`,
        });
      }
    } catch {}

    // Loop Detection & Self-Correction
    if (result && result.error) {
      const errKey = `${call.name}:${result.error}`;
      errorHistory.push(errKey);
      if (errorHistory.length > 6) errorHistory.shift();

      if (errorHistory.length >= 3 && errorHistory.slice(-3).every(e => e === errKey)) {
        workingMessages.push({
          role: 'user',
          content: `[SYSTEM NOTICE: Self-Correction Directive] Tool '${call.name}' has failed 3 consecutive times with error: "${result.error}". Stop repeating this action. Reflect on why it failed, inspect your assumptions, or use an alternative tool.`,
        });
      }
    }
  }
}
