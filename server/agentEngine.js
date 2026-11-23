import { EventEmitter } from 'events';
import path from 'path';
import { getProviderInstance, HarnessKeylessProvider } from './llm/providers.js';
import { checkpointManager } from './checkpoint.js';
import { agentMemory } from './memory.js';
import { estimateContext } from './lib/contextBudget.js';
import { getTieredMemory } from './lib/tieredMemory.js';
import { getUserDataDir } from './lib/userIdentity.js';
import { QuestionAutoContinue } from './lib/questionAutoContinue.js';
import { toolOutputStore } from './lib/toolOutputStore.js';
import { PluginHooks } from './lib/pluginHooks.js';
import { maskSecretsInObject } from './lib/security.js';
import { costLedger } from './lib/costLedger.js';
import { getLiveModeSystemPrompt, getStartTaskSchema, LiveModeAccess } from './lib/liveMode.js';
import { RunRecovery } from './lib/runRecovery.js';
import { unwrapJsonToText, emptyArgumentsHint, formatJsonObjectToText } from './lib/formatUtils.js';
import { applySlashCommand } from './agent/slashCommands.js';
import { steerConversation } from './agent/conversation.js';
import { buildToolSchemaMap } from './agent/toolSchema.js';
import { buildSystemPrompt } from './agent/systemPromptBuilder.js';

// Re-export the extracted formatting utilities so existing importers of this
// module (e.g. tests/emptyArgumentsHint.test.js) are unaffected.
export { unwrapJsonToText, emptyArgumentsHint, formatJsonObjectToText };

export class AgentEngine extends EventEmitter {
  constructor(toolRegistry, configManager) {
    super();
    this.toolRegistry = toolRegistry;
    this.configManager = configManager;
    this.activeRuns = new Map(); // sessionId -> runState
  }

  get activeRun() {
    for (const r of this.activeRuns.values()) {
      if (!r.isDone && !r.isCancelled) return r;
    }
    return null;
  }

  set activeRun(val) {
    if (val && val.sessionId) {
      this.activeRuns.set(val.sessionId, val);
    }
  }

  generateSystemPrompt(workspaceRoot, agentMode, permissionMode) {
    return buildSystemPrompt({ workspaceRoot, agentMode, permissionMode, configManager: this.configManager });
  }

  async run({
    sessionId,
    prompt,
    history = [],
    workspaceRoot,
    permissionMode,
    agentMode,
    providerConfig,
    activeModel,
    onApprovalNeeded,
    onQuestionNeeded,
    resume = false,
    resumePrompt = null,
    conversationType = 'auto',
    mediaOptions = null,
  }) {
    const existing = this.activeRuns.get(sessionId);
    if (existing && !existing.isDone && !existing.isCancelled) {
      this.injectUserMessage(prompt, sessionId);
      return { success: true, injected: true };
    }

    const runState = {
      sessionId,
      isCancelled: false,
      isDone: false,
      pendingApproval: null,
      pendingQuestion: null,
      pendingInjections: [],
      abortController: new AbortController(),
    };
    this.activeRuns.set(sessionId, runState);
    const restoreCheckpointScope = checkpointManager.scopeTo(sessionId);
    checkpointManager.startTurn(`turn_${sessionId}_${Date.now()}`);

    this.toolRegistry.setWorkspace(workspaceRoot);
    const pMode = permissionMode || this.configManager.getSettings().permissionMode || 'FULL_AUTO';
    let aMode = agentMode || this.configManager.getSettings().agentMode || 'ACT';
    const pConfig = providerConfig || this.configManager.getActiveProviderConfig();
    const model = activeModel || this.configManager.getSettings().activeModel;

    // Process Slash Commands or Resume Prompt
    let effectivePrompt = prompt || '';
    if (!effectivePrompt && (resume || resumePrompt)) {
      effectivePrompt = RunRecovery.resolvePrompt(
        resumePrompt,
        this.configManager?.get?.('resumePrompt') || this.configManager?.getSettings?.()?.resumePrompt,
      );
    }
    const slash = applySlashCommand(effectivePrompt);
    if (slash) {
      effectivePrompt = slash.prompt;
      if (slash.mode) aMode = slash.mode;
    }

    // Adaptive Conversation Type Steering
    effectivePrompt = steerConversation(conversationType, effectivePrompt);

    const provider = pConfig.id === 'harness' ? new HarnessKeylessProvider() : getProviderInstance(pConfig.type);

    let systemPrompt = this.generateSystemPrompt(workspaceRoot, aMode, pMode);
    if (pConfig.systemPrompt && typeof pConfig.systemPrompt === 'string' && pConfig.systemPrompt.trim()) {
      systemPrompt += `\n\n=== CUSTOM MODEL INSTRUCTIONS (${pConfig.name || pConfig.id}) ===\n${pConfig.systemPrompt.trim()}\n`;
    }
    const globalInstructions = this.configManager?.getSettings?.()?.globalModelDefaults?.customInstructions;
    if (globalInstructions && typeof globalInstructions === 'string' && globalInstructions.trim()) {
      systemPrompt += `\n\n=== GLOBAL CUSTOM INSTRUCTIONS ===\n${globalInstructions.trim()}\n`;
    }
    const allowSubagents = this.configManager?.getSettings?.()?.allowSubagents !== false;
    const tools = this.toolRegistry.getToolSchemas(aMode, { allowSubagents });

    // Build a name -> parameters lookup so we can hint required fields when the
    // agent sends empty arguments (ported from upstream ToolFailurePolicy).
    const toolSchemaMap = buildToolSchemaMap(tools);

    const activePlugins = PluginHooks.loadPlugins(workspaceRoot);
    const workingMessages = [...history];
    if (effectivePrompt) {
      const lastMsg = workingMessages[workingMessages.length - 1];
      if (!lastMsg || lastMsg.role !== 'user' || lastMsg.content !== effectivePrompt) {
        workingMessages.push({ role: 'user', content: effectivePrompt });
      }
    }

    // Lifecycle hooks: session.start and message.received
    try {
      const sessionStart = await PluginHooks.invoke(activePlugins, 'session.start', { sessionId, workspaceRoot });
      if (sessionStart.instructions) {
        workingMessages.push({ role: 'user', content: `[Plugin Instructions: ${sessionStart.instructions}]` });
      }
      if (effectivePrompt) {
        const msgHook = await PluginHooks.invoke(activePlugins, 'message.received', {
          sessionId,
          message: effectivePrompt,
        });
        if (msgHook.instructions) {
          workingMessages.push({ role: 'user', content: `[Plugin Instructions: ${msgHook.instructions}]` });
        }
      }
    } catch {}

    // Auto-recall project memory so prior decisions/conventions/facts ground
    // this run. Results are injected into the resident context; if none are
    // relevant the run proceeds untouched.
    try {
      const recallQuery = effectivePrompt || (history?.length ? String(history[0]?.content || '') : '');
      const recalled = agentMemory.recall(recallQuery, {
        limit: 8,
        scope: path.basename(workspaceRoot) || workspaceRoot,
        minImportance: 1,
      });
      if (recalled.success && recalled.results.length > 0) {
        const lines = recalled.results.map(
          r => `- ${r.content}${r.tags?.length ? ` [tags: ${r.tags.join(', ')}]` : ''}`,
        );
        workingMessages.unshift({ role: 'system', content: '[Recalled project memory]\n' + lines.join('\n') });
        this.emit('memory_recalled', { sessionId, count: recalled.results.length });
      }
    } catch {}

    // Tiered Sieve Memory: losslessly archive the conversation, then build a
    // bounded resident view, auto-compacting the oldest segments when the soft
    // token threshold is reached. Never loses the full conversation — the cold
    // archive persists it verbatim.
    let tieredMemory = null;
    try {
      const maxContext =
        pConfig?.contextWindow ||
        this.configManager?.getSettings?.()?.globalModelDefaults?.contextWindow ||
        this.configManager?.getSettings?.()?.contextLimit ||
        128000;
      const thresholdPct =
        (this.configManager?.getSettings?.()?.globalModelDefaults?.autoCompactThreshold || 80) / 100;
      const softLimit = Math.floor(maxContext * thresholdPct);

      tieredMemory = getTieredMemory({
        sessionId,
        dataDir: path.join(getUserDataDir(workspaceRoot || process.cwd()), 'tiered'),
        softLimit,
        contextLimit: maxContext,
      });
      tieredMemory.ingest(workingMessages);
      const residentStart = await tieredMemory.buildResident(workingMessages);
      if (residentStart.compacted) {
        workingMessages.length = 0;
        workingMessages.push(...residentStart.messages);
        this.emit('context_compacted', {
          sessionId,
          compaction: residentStart.compaction,
          utilization: tieredMemory.utilization(workingMessages),
        });
      }
    } catch {
      // Tiered memory must never break the agent loop; degrade gracefully.
      tieredMemory = null;
    }

    let iterations = 0;
    const maxIterations = Number(this.configManager?.getSettings?.()?.maxRunIterations) || 25;
    let totalOutputTokens = 0;
    let totalInputTokens = 0;
    const startTime = Date.now();
    const errorHistory = [];

    // Optional wall-clock budget: when exceeded, abort the current stream and
    // stop the loop (soft limit) instead of hanging on a stalled provider.
    const runBudgetMs = Number(this.configManager?.getSettings?.()?.runTimeoutMs) || 0;
    const runTimeout = runBudgetMs > 0 ? setTimeout(() => runState.abortController?.abort(), runBudgetMs) : null;

    try {
      while (iterations < maxIterations && !runState.isCancelled) {
        // Drain any user messages injected before this LLM turn
        if (runState.pendingInjections && runState.pendingInjections.length > 0) {
          while (runState.pendingInjections.length > 0) {
            const injected = runState.pendingInjections.shift();
            workingMessages.push({ role: 'user', content: injected });
          }
        }

        iterations++;
        this.emit('iteration_start', { sessionId, iteration: iterations });
        try {
          const maxLimit =
            pConfig?.contextWindow ||
            this.configManager?.getSettings?.()?.globalModelDefaults?.contextWindow ||
            this.configManager?.getSettings?.()?.contextLimit ||
            128000;
          const est = estimateContext(workingMessages, systemPrompt, tools, maxLimit);
          this.emit('context_usage', { sessionId, ...est });
        } catch {}

        // Auto-compact on the fly if the growing resident view (tool results
        // accumulate turn-over-turn) re-crosses the soft threshold.
        if (tieredMemory && !runState.isCancelled) {
          try {
            const residentMid = await tieredMemory.buildResident(workingMessages);
            if (residentMid.compacted) {
              workingMessages.length = 0;
              workingMessages.push(...residentMid.messages);
              this.emit('context_compacted', {
                sessionId,
                compaction: residentMid.compaction,
                utilization: tieredMemory.utilization(workingMessages),
              });
            }
          } catch {
            // ignore — streaming must proceed regardless
          }
        }

        let currentAssistantText = '';
        let currentThinkingText = '';
        const currentToolCalls = [];

        const turnStart = Date.now();
        let turnInTokens = 0;
        let turnOutTokens = 0;
        let streamAborted = false;
        const adaptive = this.configManager?.getSettings()?.adaptiveMediaRouting || {};
        const adaptiveFallback = adaptive.adaptiveFallback !== false && adaptive.enabled !== false;
        const fallbackProvId = adaptive.fallbackProvider || 'harness';
        const reqTimeoutSec = parseInt(adaptive.requestTimeoutSeconds, 10) || 120;
        const maxRetries = adaptive.maxRetries !== undefined ? Number(adaptive.maxRetries) : 2;

        let activeProvider = provider;
        let activePConfig = pConfig;
        let activeModel = model;
        let streamSuccess = false;
        let streamErr = null;

        for (let attempt = 0; attempt <= maxRetries && !streamSuccess && !runState.isCancelled; attempt++) {
          if (attempt > 0) {
            this.emit('thinking_delta', {
              sessionId,
              delta: `\n⏳ [Auto-Retry] Transient error on attempt ${attempt}. Retrying with backoff...\n`,
            });
            await new Promise(r => setTimeout(r, 1000 * Math.pow(2, attempt - 1)));
          }

          let combinedSignal = runState.abortController.signal;
          try {
            if (typeof AbortSignal.timeout === 'function' && typeof AbortSignal.any === 'function') {
              combinedSignal = AbortSignal.any([runState.abortController.signal, AbortSignal.timeout(reqTimeoutSec * 1000)]);
            }
          } catch {}

          try {
            await activeProvider.streamChat(
              {
                config: activePConfig,
                systemPrompt,
                messages: workingMessages,
                tools,
                options: { model: activeModel, ...(mediaOptions || {}) },
                signal: combinedSignal,
              },
              event => {
                if (runState.isCancelled) return;

                if (event.type === 'text') {
                  currentAssistantText += event.delta;
                  this.emit('text_delta', { sessionId, delta: event.delta });
                } else if (event.type === 'thinking') {
                  currentThinkingText += event.delta;
                  this.emit('thinking_delta', { sessionId, delta: event.delta });
                } else if (event.type === 'tool_call') {
                  currentToolCalls.push(event.call);
                  this.emit('tool_call_staged', { sessionId, call: event.call });
                } else if (event.type === 'usage') {
                  if (event.outputTokens) {
                    totalOutputTokens += event.outputTokens;
                    turnOutTokens += event.outputTokens;
                  }
                  if (event.inputTokens) {
                    totalInputTokens += event.inputTokens;
                    turnInTokens += event.inputTokens;
                  }
                }
              },
            );
            streamSuccess = true;
          } catch (e) {
            streamErr = e;
            if (runState.isCancelled || e?.name === 'AbortError') {
              if (runState.isCancelled) {
                streamAborted = true;
                break;
              }
            }
            if (e.name === 'TimeoutError' || (combinedSignal && combinedSignal.aborted && !runState.isCancelled)) {
              this.emit('thinking_delta', {
                sessionId,
                delta: `\n⚠️ [Timeout Guard] Request exceeded ${reqTimeoutSec}s timeout ceiling.\n`,
              });
            }
            const isTransient = /429|500|502|503|504|timeout|network|econnrefused/i.test(e.message || '');
            if (attempt < maxRetries && isTransient) {
              continue;
            }
            break;
          }
        }

        // Adaptive Fallback to backup provider if primary failed
        if (!streamSuccess && !streamAborted && !runState.isCancelled && adaptiveFallback && fallbackProvId && fallbackProvId !== 'none' && fallbackProvId !== activePConfig?.id) {
          try {
            const allProviders = this.configManager?.getSettings()?.providers || {};
            const fbConfig = allProviders[fallbackProvId] || allProviders.harness;
            if (fbConfig) {
              this.emit('thinking_delta', {
                sessionId,
                delta: `\n⚡ [Adaptive Fallback] Primary provider encountered issue (${streamErr?.message || 'failed'}). Automatically failing over to backup provider "${fbConfig.name || fallbackProvId}" to complete request...\n`,
              });
              const fbProvider = fbConfig.id === 'harness' ? new HarnessKeylessProvider() : getProviderInstance(fbConfig.type);
              const fbModel = fbConfig.defaultModel || 'kilo-auto/free';

              await fbProvider.streamChat(
                {
                  config: fbConfig,
                  systemPrompt,
                  messages: workingMessages,
                  tools,
                  options: { model: fbModel, ...(mediaOptions || {}) },
                  signal: runState.abortController.signal,
                },
                event => {
                  if (runState.isCancelled) return;
                  if (event.type === 'text') {
                    currentAssistantText += event.delta;
                    this.emit('text_delta', { sessionId, delta: event.delta });
                  } else if (event.type === 'thinking') {
                    currentThinkingText += event.delta;
                    this.emit('thinking_delta', { sessionId, delta: event.delta });
                  } else if (event.type === 'tool_call') {
                    currentToolCalls.push(event.call);
                    this.emit('tool_call_staged', { sessionId, call: event.call });
                  }
                },
              );
              streamSuccess = true;
              activePConfig = fbConfig;
              activeModel = fbModel;
            }
          } catch (fbErr) {
            console.warn('Adaptive fallback failed:', fbErr.message);
          }
        }

        if (!streamSuccess && !streamAborted) {
          throw streamErr;
        }

        // Record cost + per-turn token/latency stats for this stream.
        try {
          costLedger.record({
            provider: pConfig.type || pConfig.id,
            model,
            inputTokens: turnInTokens,
            outputTokens: turnOutTokens,
          });
        } catch {}
        this.emit('turn_stats', {
          sessionId,
          iteration: iterations,
          inputTokens: turnInTokens,
          outputTokens: turnOutTokens,
          latencyMs: Date.now() - turnStart,
        });

        if (streamAborted) break;

        if (runState.isCancelled) break;

        let sanitizedContent = currentAssistantText || '';
        let finalThinking = currentThinkingText || '';
        const thinkMatch = sanitizedContent.match(/<think>([\s\S]*?)<\/think>/i);
        if (thinkMatch) {
          finalThinking = (finalThinking ? finalThinking + '\n' : '') + thinkMatch[1].trim();
          sanitizedContent = sanitizedContent.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
        }

        // Unpack any JSON envelopes, AndroidHarness RichResponse blocks, or accidental raw JSON into clean text
        sanitizedContent = unwrapJsonToText(sanitizedContent);

        // Ensure all parallel tool calls in this turn retain thoughtSignature (e.g. for Gemini thinking models)
        const turnThoughtSig = currentToolCalls.find(
          c => c && typeof (c.thoughtSignature || c.thought_signature) === 'string',
        );
        const resolvedTurnSig = turnThoughtSig
          ? turnThoughtSig.thoughtSignature || turnThoughtSig.thought_signature
          : undefined;
        if (resolvedTurnSig) {
          for (const c of currentToolCalls) {
            if (c && !c.thoughtSignature && !c.thought_signature) {
              c.thoughtSignature = resolvedTurnSig;
            }
          }
        }

        // Commit assistant message
        const assistantMsg = {
          role: 'assistant',
          content: sanitizedContent,
          thinking: finalThinking.trim() || undefined,
          toolCalls: currentToolCalls.length > 0 ? currentToolCalls : undefined,
        };
        workingMessages.push(assistantMsg);
        this.emit('assistant_turn_committed', { sessionId, message: assistantMsg });

        // If no tool calls, check if user injected a message to continue, else turn complete
        if (currentToolCalls.length === 0) {
          if (runState.pendingInjections && runState.pendingInjections.length > 0) {
            continue;
          }
          break;
        }

        // Execute tool calls
        for (const call of currentToolCalls) {
          if (runState.isCancelled || runState.abortController?.signal?.aborted) break;

          this.emit('tool_started', { sessionId, call });

          // Permission gating
          const isRisky =
            call.name === 'shell' ||
            call.name === 'shell_background' ||
            call.name === 'delete_file' ||
            call.name === 'git_commit';
          const needsApproval = pMode === 'CONFIRM_ALL' || (pMode === 'CONFIRM_RISKY' && isRisky);

          if (needsApproval && onApprovalNeeded) {
            this.emit('approval_needed', {
              sessionId,
              callId: call.id,
              toolName: call.name,
              arguments: call.arguments,
            });
            const approved = await new Promise(resolve => {
              runState.pendingApproval = { resolve };
            });
            runState.pendingApproval = null;

            if (!approved) {
              const deniedResult = { error: `Tool call ${call.name} was denied by the user.` };
              this.emit('tool_finished', { sessionId, callId: call.id, result: deniedResult });
              workingMessages.push({
                role: 'tool',
                toolCallId: call.id,
                toolName: call.name,
                content: JSON.stringify(deniedResult),
              });
              continue;
            }
          }

          // Handle ask_user tool pausing (upstream QuestionAutoContinue parity, commit 6744171a)
          if (call.name === 'ask_user' && onQuestionNeeded) {
            const rawOptions = Array.isArray(call.arguments?.options) ? call.arguments.options : [];
            const multiSelect = Boolean(call.arguments?.multiSelect);
            const namedHints = Array.isArray(call.arguments?.recommended)
              ? call.arguments.recommended
              : call.arguments?.recommended
                ? [String(call.arguments.recommended)]
                : [];

            const { labels, recommended } = QuestionAutoContinue.resolve(rawOptions, namedHints, multiSelect);
            const autoContinueEnabled = this.configManager?.getSettings?.()?.autoContinueQuestions !== false;
            const timeoutMs = this.configManager?.getSettings?.()?.questionTimeoutMs || QuestionAutoContinue.DELAY_MS;
            const hasOptions = labels.length > 0;

            let timer = null;
            let deadline = null;

            if (autoContinueEnabled && hasOptions) {
              deadline = Date.now() + timeoutMs;
            }

            this.emit('question_needed', {
              sessionId,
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
              runState.pendingQuestion = { resolve };
              if (autoContinueEnabled && hasOptions) {
                timer = setTimeout(() => {
                  const autoAnswer = QuestionAutoContinue.formatAutoAnswer(labels, recommended);
                  const notice = QuestionAutoContinue.formatAutoContinueNotice(autoAnswer);
                  this.emit('question_auto_continued', {
                    sessionId,
                    callId: call.id,
                    chosen: autoAnswer,
                    recommended,
                  });
                  resolve({ text: autoAnswer, autoContinued: true, notice });
                }, timeoutMs);
              }
            });

            if (timer) clearTimeout(timer);
            runState.pendingQuestion = null;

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

            this.emit('tool_finished', { sessionId, callId: call.id, result: questionResult });
            workingMessages.push({
              role: 'tool',
              toolCallId: call.id,
              toolName: call.name,
              content: questionResult.autoContinued ? questionResult.note : JSON.stringify(questionResult),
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
              this.emit('tool_finished', { sessionId, callId: call.id, result: hookDeniedResult });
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
              result = await this.toolRegistry.executeTool(call.name, call.arguments, {
                fullAccess: pMode === 'FULL_ACCESS',
                allowSubagents,
                sessionId,
                toolCallId: call.id,
                signal: runState.abortController?.signal,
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
            this.emit('tool_finished', { sessionId, callId: call.id, result });
            break;
          }

          this.emit('tool_finished', { sessionId, callId: call.id, result });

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
          const adaptiveSettings = this.configManager?.getSettings()?.adaptiveMediaRouting || {};
          const autoTrunc = adaptiveSettings.autoTruncateLargeOutput !== false;
          const maxCtx = pConfig?.contextWindow ||
            this.configManager?.getSettings()?.globalModelDefaults?.contextWindow ||
            128000;
          const truncateLimit = autoTrunc
            ? Math.max(3000, Math.min(16000, Math.floor(maxCtx * 0.2)))
            : 32000;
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

        // Drain any user messages injected during tool execution before next iteration
        if (runState.pendingInjections && runState.pendingInjections.length > 0) {
          while (runState.pendingInjections.length > 0) {
            const injected = runState.pendingInjections.shift();
            workingMessages.push({ role: 'user', content: injected });
          }
        }
      }

      if (runState.isCancelled) {
        this.emit('cancelled', { sessionId });
        return { success: false, cancelled: true };
      }

      const durationMs = Date.now() - startTime;
      runState.isDone = true;
      checkpointManager.commitTurn();

      // Persist the final conversation into the lossless cold archive.
      if (tieredMemory) {
        try {
          tieredMemory.ingest(workingMessages);
        } catch {
          // ignore
        }
      }

      this.emit('run_finished', {
        sessionId,
        messages: workingMessages,
        durationMs,
        totalInputTokens,
        totalOutputTokens,
        iterations,
      });
      return { success: true, messages: workingMessages };
    } catch (err) {
      runState.isDone = true;
      this.emit('error', { sessionId, message: err.message });
      throw err;
    } finally {
      if (runTimeout) clearTimeout(runTimeout);
      this.activeRuns.delete(sessionId);
      if (restoreCheckpointScope) restoreCheckpointScope();
      PluginHooks.invoke(activePlugins, 'session.end', { sessionId }).catch(() => {});
    }
  }

  cancel(sessionId = null) {
    const requestAbort = run => {
      run.isCancelled = true;
      run.abortController?.abort();
      if (run.pendingApproval) run.pendingApproval.resolve(false);
      if (run.pendingQuestion) run.pendingQuestion.resolve('Cancelled');
    };
    if (sessionId) {
      const run = this.activeRuns.get(sessionId);
      if (run) {
        requestAbort(run);
        this.activeRuns.delete(sessionId);
        this.emit('cancelled', { sessionId });
      } else if (this.activeRuns.size === 1) {
        const [soleId, soleRun] = this.activeRuns.entries().next().value;
        requestAbort(soleRun);
        this.activeRuns.delete(soleId);
        this.emit('cancelled', { sessionId: soleId });
      }
    } else {
      for (const [sId, run] of this.activeRuns.entries()) {
        requestAbort(run);
        this.emit('cancelled', { sessionId: sId });
      }
      this.activeRuns.clear();
    }
  }

  resolveApproval(approved, sessionId = null) {
    if (sessionId) {
      const run = this.activeRuns.get(sessionId);
      if (run?.pendingApproval) run.pendingApproval.resolve(approved);
    } else {
      for (const run of this.activeRuns.values()) {
        if (run?.pendingApproval) {
          run.pendingApproval.resolve(approved);
          break;
        }
      }
    }
  }

  resolveQuestion(answer, sessionId = null) {
    if (sessionId) {
      const run = this.activeRuns.get(sessionId);
      if (run?.pendingQuestion) run.pendingQuestion.resolve(answer);
    } else {
      for (const run of this.activeRuns.values()) {
        if (run?.pendingQuestion) {
          run.pendingQuestion.resolve(answer);
          break;
        }
      }
    }
  }

  injectUserMessage(text, sessionId = null) {
    let run = null;
    if (sessionId) {
      run = this.activeRuns.get(sessionId);
    } else {
      for (const r of this.activeRuns.values()) {
        if (!r.isDone && !r.isCancelled) {
          run = r;
          break;
        }
      }
    }
    if (!run || run.isDone || run.isCancelled) return false;
    run.pendingInjections = run.pendingInjections || [];
    run.pendingInjections.push(text);
    this.emit('message_injected', { text, sessionId: run.sessionId });
    return true;
  }

  async askLive({ message, conversation = [], accessLevel = LiveModeAccess.READ }) {
    const wsRoot = this.toolRegistry.workspaceRoot;
    const sysPrompt = getLiveModeSystemPrompt(accessLevel, wsRoot);

    let tools = [];
    if (accessLevel === LiveModeAccess.READ) {
      tools = this.toolRegistry.getToolSchemas().filter(t => t.readOnly);
    } else if (accessLevel === LiveModeAccess.START_TASKS) {
      tools = [...this.toolRegistry.getToolSchemas().filter(t => t.readOnly), getStartTaskSchema()];
    }

    const pConfig = this.configManager.getActiveProvider();
    const provider = pConfig.id === 'harness' ? new HarnessKeylessProvider() : getProviderInstance(pConfig.type);

    const requestMessages = [];
    for (const ex of conversation) {
      if (ex.user) requestMessages.push({ role: 'user', content: ex.user });
      if (ex.assistant) requestMessages.push({ role: 'assistant', content: ex.assistant });
    }
    requestMessages.push({ role: 'user', content: message });

    let replyText = '';
    let handoff = null;
    let toolCallToRun = null;

    await provider.streamChat(
      {
        config: pConfig,
        systemPrompt: sysPrompt,
        messages: requestMessages,
        tools: tools.length > 0 ? tools : undefined,
        options: { model: pConfig.model },
      },
      event => {
        if (event.type === 'text') {
          replyText += event.delta || '';
        } else if (event.type === 'tool_call') {
          const call = event.call || event.toolCall;
          if (call && call.name === 'start_task') {
            try {
              const args = typeof call.arguments === 'string' ? JSON.parse(call.arguments) : call.arguments;
              handoff = { brief: args.brief || '' };
            } catch {
              handoff = { brief: String(call.arguments || '') };
            }
          } else if (call) {
            toolCallToRun = call;
          }
        }
      },
    );

    // If a read tool was called during live voice turn, execute and stream follow-up
    if (toolCallToRun && !handoff) {
      try {
        const args =
          typeof toolCallToRun.arguments === 'string' ? JSON.parse(toolCallToRun.arguments) : toolCallToRun.arguments;
        const toolRes = await this.toolRegistry.executeTool(toolCallToRun.name, args);
        const resStr = typeof toolRes === 'string' ? toolRes : JSON.stringify(toolRes);

        requestMessages.push({
          role: 'assistant',
          content: replyText || null,
          toolCalls: [toolCallToRun],
        });
        requestMessages.push({
          role: 'tool',
          toolCallId: toolCallToRun.id || 'call_live',
          name: toolCallToRun.name,
          content: resStr.slice(0, 4000),
        });

        let followUp = '';
        await provider.streamChat(
          {
            config: pConfig,
            systemPrompt: sysPrompt,
            messages: requestMessages,
            options: { model: pConfig.model },
          },
          event => {
            if (event.type === 'text') {
              followUp += event.delta || '';
            }
          },
        );
        replyText = followUp || replyText;
      } catch {}
    }

    return { reply: replyText.trim(), handoff };
  }
}

