import { EventEmitter } from 'events';
import { HarnessKeylessProvider } from './llm/adapters/index.js';
import { getProviderInstance } from './llm/router.js';
import { configManager as defaultConfigManager, configStore, REDACTED_SECRET } from './config.js';
import { checkpointManager } from './checkpoint.js';
import { agentMemory } from './memory.js';
import { estimateContext, compactMessages } from './lib/contextBudget.js';
import { getTieredMemory } from './lib/tieredMemory.js';
import { ContextOverflowBudget, modelContextKey } from './lib/contextOverflow.js';
import {
  probeServerContextLimit,
  resolveEffectiveContextLimit,
  formatLoweredCompactionNotice,
} from './lib/serverContext.js';
import {
  FREE_RATE_RETRIES,
  isFreeRateLimitFailure,
  getRetryDelayMs,
  formatStallMessage,
} from './lib/streamRetry.js';
import { saveAttachmentsToWorkspace, annotatePromptWithSavedAttachments } from './lib/imageWorkspaceNotes.js';
import {
  createGoalState,
  parseGoalSlashCommand,
  parseGoalJudgeVerdict,
  applyGoalCheck,
  buildGoalJudgePrompt,
  buildGoalKickoffPrompt,
  buildGoalContinuePrompt,
  GOAL_STATUS,
} from './agent/goalJudge.js';
import { toolOutputStore } from './lib/toolOutputStore.js';
import { PluginHooks } from './lib/pluginHooks.js';
import { costLedger } from './lib/costLedger.js';
import { getLiveModeSystemPrompt, getStartTaskSchema, LiveModeAccess } from './lib/liveMode.js';
import { RunRecovery } from './lib/runRecovery.js';
import { unwrapJsonToText, emptyArgumentsHint, formatJsonObjectToText } from './lib/formatUtils.js';
import { applySlashCommand } from './agent/slashCommands.js';
import { steerConversation } from './agent/conversation.js';
import { buildToolSchemaMap } from './agent/toolSchema.js';
import {
  recallProjectMemory,
  createTieredMemory,
  maybeCompactResident,
  finalizeTieredMemory,
} from './agent/memoryOrchestrator.js';
import { buildSystemPrompt } from './agent/systemPromptBuilder.js';
import { orchestrateSkills } from './agent/skillOrchestrator.js';
import { createRunContext } from './agent/runContext.js';
import { executeToolCalls } from './agent/toolExecutor.js';

// Re-export the extracted formatting utilities so existing importers of this
// module (e.g. tests/emptyArgumentsHint.test.js) are unaffected.
export { unwrapJsonToText, emptyArgumentsHint, formatJsonObjectToText };

const MAX_AUTO_CONTINUATIONS = 5;
const MAX_EMPTY_NUDGES = 2;

export function isTokenLimitStop(reason) {
  return typeof reason === 'string' && /^(length|max_tokens)$/i.test(reason.trim());
}

function hasUnclosedCodeFence(text) {
  if (!text || typeof text !== 'string') return false;
  const matches = text.match(/```/g);
  return Boolean(matches && matches.length % 2 === 1);
}

function buildContinuationPrompt(partialText, emptyOrThinkingOnly = false) {
  if (emptyOrThinkingOnly || !partialText || !partialText.trim()) {
    return (
      '[System Auto-Continue]: Your previous turn stopped before producing a visible response or tool call. ' +
      'Proceed immediately and provide your answer or call the next tool.'
    );
  }
  const tail = partialText.slice(-160);
  return (
    '[System Auto-Continue]: Your previous response was cut off before finishing, right after:\n' +
    '"""\n' +
    tail +
    '\n"""\n' +
    'Continue seamlessly from the exact next character after that snippet without repeating prior text, or call the next tool if you were mid-task.'
  );
}

export function coalesceContinuationMessages(messages) {
  const out = [];
  let skipNextMergeBreak = false;
  for (const raw of messages || []) {
    if (!raw) continue;
    if (raw._internalContinuation) {
      skipNextMergeBreak = true;
      continue;
    }
    const clean = { ...raw };
    delete clean._internalContinuation;
    if (Array.isArray(clean.toolCalls)) {
      clean.toolCalls = clean.toolCalls.map(tc => {
        if (!tc || typeof tc !== 'object') return tc;
        const { _malformedArguments, _rawArguments, ...rest } = tc;
        return rest;
      });
    }

    const prev = out[out.length - 1];
    if (
      skipNextMergeBreak &&
      prev &&
      prev.role === 'assistant' &&
      (!prev.toolCalls || prev.toolCalls.length === 0) &&
      clean.role === 'assistant'
    ) {
      prev.content = (prev.content || '') + (clean.content || '');
      if (clean.thinking) {
        prev.thinking = prev.thinking ? `${prev.thinking}\n${clean.thinking}` : clean.thinking;
      }
      if (clean.toolCalls && clean.toolCalls.length > 0) {
        prev.toolCalls = clean.toolCalls;
      }
      skipNextMergeBreak = false;
      continue;
    }

    skipNextMergeBreak = false;
    out.push(clean);
  }
  return out;
}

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
    userId = null,
    userDataDir = null,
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
    attachments = [],
  }) {
    const existing = this.activeRuns.get(sessionId);
    if (existing && !existing.isDone && !existing.isCancelled) {
      this.injectUserMessage(prompt, sessionId);
      return { success: true, injected: true };
    }

    const runState = {
      sessionId,
      userId,
      userDataDir,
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

    const emitScoped = (evt, payload = {}) => {
      this.emit(evt, { sessionId, userId, ...payload });
    };

    this.toolRegistry.setWorkspace(workspaceRoot);
    const runCfgMgr =
      userDataDir && userId && this.configManager === defaultConfigManager
        ? configStore.getForUser(userId, userDataDir)
        : this.configManager;
    const runSettings = runCfgMgr?.getSettings?.() || {};

    const stripRedactedSecret = obj => {
      if (!obj || typeof obj !== 'object') return {};
      const out = { ...obj };
      if (out.apiKey === REDACTED_SECRET) delete out.apiKey;
      if (out.apiToken === REDACTED_SECRET) delete out.apiToken;
      if (out.sttApiKey === REDACTED_SECRET) delete out.sttApiKey;
      return out;
    };
    const mergedMediaOptions = {
      ...(mediaOptions || {}),
      imageGen: {
        ...(runSettings.imageGen || {}),
        ...stripRedactedSecret(mediaOptions?.imageGen),
      },
      videoGen: {
        ...(runSettings.videoGen || {}),
        ...stripRedactedSecret(mediaOptions?.videoGen),
      },
      audioGen: {
        ...(runSettings.audioGen || {}),
        ...stripRedactedSecret(mediaOptions?.audioGen),
      },
    };

    const pMode = permissionMode || runSettings.permissionMode || 'FULL_AUTO';
    let aMode = agentMode || runSettings.agentMode || 'ACT';
    const pConfig = providerConfig || runCfgMgr.getActiveProviderConfig();
    const model = activeModel || runSettings.activeModel;

    // Process Slash Commands or Resume Prompt
    const rawUserPrompt = String(prompt || '');
    let effectivePrompt = prompt || '';
    if (!effectivePrompt && (resume || resumePrompt)) {
      effectivePrompt = RunRecovery.resolvePrompt(
        resumePrompt,
        runCfgMgr?.get?.('resumePrompt') || runSettings?.resumePrompt,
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
    const globalInstructions = runSettings?.globalModelDefaults?.customInstructions;
    if (globalInstructions && typeof globalInstructions === 'string' && globalInstructions.trim()) {
      systemPrompt += `\n\n=== GLOBAL CUSTOM INSTRUCTIONS ===\n${globalInstructions.trim()}\n`;
    }
    const imgCfg = mergedMediaOptions.imageGen || {};
    const vidCfg = mergedMediaOptions.videoGen || {};
    systemPrompt +=
      `\n\n=== CONFIGURED MEDIA STUDIO DEFAULTS ===\n` +
      `- Image Studio: provider="${imgCfg.provider || 'auto'}", model="${imgCfg.model || 'auto'}"\n` +
      `- Video Studio: provider="${vidCfg.provider || 'auto'}", model="${vidCfg.model || 'auto'}"\n` +
      `- IMPORTANT: When calling 'generate_image' or 'generate_video', OMIT the 'model' and 'provider' arguments unless the user explicitly requested a specific model or provider in their message. Omitting them guarantees the user's configured Studio model is used.\n`;
    const allowSubagents = this.configManager?.getSettings?.()?.allowSubagents !== false;
    const tools = this.toolRegistry.getToolSchemas(aMode, { allowSubagents });

    // Build a name -> parameters lookup so we can hint required fields when the
    // agent sends empty arguments (ported from upstream ToolFailurePolicy).
    const toolSchemaMap = buildToolSchemaMap(tools);

    const activePlugins = PluginHooks.loadPlugins(workspaceRoot);
    const workingMessages = [...history];
    // Code-mode image attachments (#149): persist copies into .harness/attachments
    // and attach a workspace-path note ONLY in the model's message copy.
    const isCodeChat = String(conversationType || 'auto').toLowerCase() !== 'chat';
    const savedAttachments =
      isCodeChat && Array.isArray(attachments) && attachments.length > 0
        ? saveAttachmentsToWorkspace(workspaceRoot, attachments)
        : [];
    const modelPrompt = annotatePromptWithSavedAttachments(effectivePrompt, savedAttachments);

    if (modelPrompt) {
      const lastMsg = workingMessages[workingMessages.length - 1];
      if (!lastMsg || lastMsg.role !== 'user' || lastMsg.content !== modelPrompt) {
        workingMessages.push({ role: 'user', content: modelPrompt });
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
    recallProjectMemory({
      agentMemory,
      query: effectivePrompt,
      history,
      workspaceRoot,
      workingMessages,
      emit: emitScoped,
      sessionId,
    });

    // Skill Orchestrator: automatically route the user's request to matching
    // enabled skills and inject their methodology directly into context so the
    // agent applies the skill without needing to explicitly call skill_view.
    if (modelPrompt) {
      try {
        const { injections } = orchestrateSkills({ prompt: modelPrompt });
        for (const inj of injections) {
          workingMessages.push(inj);
        }
      } catch { /* orchestrator must never break the run */ }
    }

    // Probe self-hosted llama.cpp `/props` + combine with learned context limits (#143).
    const configuredMaxContext =
      Number(pConfig?.contextWindow) ||
      Number(runSettings?.globalModelDefaults?.contextWindow) ||
      Number(runSettings?.contextLimit) ||
      128000;
    const modelMeta = Array.isArray(pConfig?.models) ? pConfig.models.find(m => m && m.id === model) : null;
    const catalogLimit = Number(modelMeta?.contextLength || modelMeta?.contextTokens) || null;
    const mKey = modelContextKey(pConfig?.id, model);
    const learnedLimit = Number(runSettings?.learnedContextLimits?.[mKey]) || null;
    const pIdLower = String(pConfig?.id || '').toLowerCase();
    const shouldProbeProps =
      pConfig?.probeServerContext === true ||
      ['custom', 'llamacpp', 'llama.cpp', 'local', 'lmstudio', 'selfhosted', 'self-hosted'].includes(pIdLower);
    const serverLimit = shouldProbeProps
      ? await probeServerContextLimit(pConfig?.baseUrl).catch(() => null)
      : null;
    const effectiveMaxContext = resolveEffectiveContextLimit({
      configured: configuredMaxContext,
      catalogLimit,
      learnedLimit,
      serverLimit,
    });
    const overflowBudget = new ContextOverflowBudget(effectiveMaxContext);

    const configuredAutoCompact = Number(runSettings?.autoCompactTokens) || 0;
    if (configuredAutoCompact > 0) {
      const loweredMsg = formatLoweredCompactionNotice({
        configuredThreshold: configuredAutoCompact,
        effectiveThreshold: Math.min(configuredAutoCompact, Math.floor(effectiveMaxContext * 0.85)),
        contextLimit: effectiveMaxContext,
      });
      if (loweredMsg) {
        emitScoped('context_notice', { message: loweredMsg, contextLimit: effectiveMaxContext });
      }
    }

    // Tiered Sieve Memory: losslessly archive the conversation, then build a
    // bounded resident view, auto-compacting the oldest segments when the soft
    // token threshold is reached. Never loses the full conversation — the cold
    // archive persists it verbatim.
    const tieredMemory = await createTieredMemory({
      getTieredMemory,
      sessionId,
      workspaceRoot,
      userDataDir,
      pConfig: { ...(pConfig || {}), contextWindow: effectiveMaxContext },
      configManager: this.configManager,
      workingMessages,
      emit: emitScoped,
    });

    let iterations = 0;
    const maxIterations = Number(this.configManager?.getSettings?.()?.maxRunIterations) || 60;
    let totalOutputTokens = 0;
    let totalInputTokens = 0;
    const startTime = Date.now();
    const errorHistory = [];
    let autoContinuations = 0;
    let emptyNudges = 0;
    let lastTurnExecutedTools = false;

    // Frozen view of the run's shared dependencies, consumed by the extracted
    // per-seam helpers (approval gate, tool executor). This keeps those helpers
    // from closing over many run() locals — they take `ctx` instead.
    const ctx = createRunContext({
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
      toolRegistry: this.toolRegistry,
      configManager: runCfgMgr,
      mediaOptions: mergedMediaOptions,
      userPrompt: rawUserPrompt,
      emit: emitScoped,
    });

    // Optional wall-clock budget: when exceeded, abort the current stream and
    // stop the loop (soft limit) instead of hanging on a stalled provider.
    const runBudgetMs = Number(this.configManager?.getSettings?.()?.runTimeoutMs) || 0;
    const runTimeout = runBudgetMs > 0 ? setTimeout(() => runState.abortController?.abort(), runBudgetMs) : null;

    const streamTurnOnce = async ({ prov, cfg, mod, msgs, turnTools, reqTimeoutSec, onFinishMeta }) => {
      let idleController = null;
      let idleTimer = null;
      let combinedSignal = runState.abortController.signal;
      try {
        idleController = new AbortController();
        if (typeof AbortSignal.any === 'function') {
          combinedSignal = AbortSignal.any([runState.abortController.signal, idleController.signal]);
        } else {
          combinedSignal = idleController.signal;
          runState.abortController.signal?.addEventListener('abort', () => idleController.abort(), { once: true });
        }
      } catch {}

      const resetIdleTimer = () => {
        if (idleTimer) clearTimeout(idleTimer);
        if (reqTimeoutSec > 0 && idleController) {
          idleTimer = setTimeout(() => {
            idleController.abort(new DOMException(`Stream stalled for ${reqTimeoutSec}s`, 'TimeoutError'));
          }, reqTimeoutSec * 1000);
        }
      };
      resetIdleTimer();

      const attemptToolCalls = [];
      let attemptText = '';
      let attemptThinking = '';
      let attemptFinishReason = null;
      let attemptInThinkTag = false;
      let turnInTokens = 0;
      let turnOutTokens = 0;

      try {
        await prov.streamChat(
          {
            config: cfg,
            systemPrompt,
            messages: msgs,
            tools: turnTools,
            options: { model: mod, ...(mediaOptions || {}) },
            signal: combinedSignal,
          },
          event => {
            if (runState.isCancelled) return;
            resetIdleTimer();

            if (event.type === 'text') {
              attemptText += event.delta;
              emitScoped('text_delta', { delta: event.delta });
            } else if (event.type === 'thinking') {
              attemptThinking += event.delta;
              emitScoped('thinking_delta', { delta: event.delta });
            } else if (event.type === 'tool_call') {
              attemptToolCalls.push(event.call);
              emitScoped('tool_call_staged', { call: event.call });
            } else if (event.type === 'usage') {
              if (event.outputTokens) {
                totalOutputTokens += event.outputTokens;
                turnOutTokens += event.outputTokens;
              }
              if (event.inputTokens) {
                totalInputTokens += event.inputTokens;
                turnInTokens += event.inputTokens;
              }
            } else if (event.type === 'done') {
              if (event.finishReason) attemptFinishReason = event.finishReason;
              if (event.inThinkTag) attemptInThinkTag = true;
            }
          },
        );
      } finally {
        if (idleTimer) clearTimeout(idleTimer);
        onFinishMeta?.({
          text: attemptText,
          thinking: attemptThinking,
          toolCalls: attemptToolCalls,
          finishReason: attemptFinishReason,
          inThinkTag: attemptInThinkTag,
          turnInTokens,
          turnOutTokens,
        });
      }

      return {
        text: attemptText,
        thinking: attemptThinking,
        toolCalls: attemptToolCalls,
        finishReason: attemptFinishReason,
        inThinkTag: attemptInThinkTag,
        turnInTokens,
        turnOutTokens,
        abortedSignal: combinedSignal,
      };
    };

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
        lastTurnExecutedTools = false;
        emitScoped('iteration_start', { iteration: iterations });
        try {
          const est = estimateContext(workingMessages, systemPrompt, tools, overflowBudget.limit);
          emitScoped('context_usage', est);
        } catch {}

        // Auto-compact on the fly if the growing resident view (tool results
        // accumulate turn-over-turn) re-crosses the soft threshold.
        if (!runState.isCancelled) {
          await maybeCompactResident({
            tieredMemory,
            workingMessages,
            sessionId,
            emit: emitScoped,
          });
        }

        let currentAssistantText = '';
        let currentThinkingText = '';
        let currentToolCalls = [];
        let turnFinishReason = null;
        let inThinkTagAtEnd = false;

        const turnStart = Date.now();
        let turnInTokens = 0;
        let turnOutTokens = 0;
        let streamAborted = false;
        const scopedCfgMgr =
          userDataDir && userId && this.configManager === defaultConfigManager
            ? configStore.getForUser(userId, userDataDir)
            : this.configManager;
        const scopedSettings = scopedCfgMgr?.getSettings?.() || {};
        const adaptive = scopedSettings.adaptiveMediaRouting || scopedSettings.adaptive || {};
        const adaptiveFallback = adaptive.adaptiveFallback !== false && adaptive.enabled !== false;
        const fallbackProvId = adaptive.fallbackProvider || 'harness';
        const reqTimeoutSec = parseInt(adaptive.requestTimeoutSeconds, 10) || 120;
        const maxRetries = adaptive.maxRetries !== undefined ? Number(adaptive.maxRetries) : 2;

        let activeProvider = provider;
        let activePConfig = pConfig;
        let activeModel = model;
        let streamSuccess = false;
        let streamErr = null;

        const buildAttemptMessages = () => {
          if (currentAssistantText.trim() && currentToolCalls.length === 0) {
            return [
              ...workingMessages,
              { role: 'assistant', content: currentAssistantText },
              { role: 'user', content: buildContinuationPrompt(currentAssistantText, false) },
            ];
          }
          return workingMessages;
        };

        const accumulateAttempt = res => {
          currentAssistantText += res.text || '';
          currentThinkingText += res.thinking || '';
          if (Array.isArray(res.toolCalls) && res.toolCalls.length > 0) {
            currentToolCalls = res.toolCalls;
          }
          if (res.finishReason) turnFinishReason = res.finishReason;
          inThinkTagAtEnd = Boolean(res.inThinkTag);
          turnInTokens += res.turnInTokens || 0;
          turnOutTokens += res.turnOutTokens || 0;
        };

        let nextRetryDelayMs = 0;
        for (let attempt = 0; attempt <= FREE_RATE_RETRIES && !streamSuccess && !runState.isCancelled; attempt++) {
          if (attempt > 0) {
            emitScoped('thinking_delta', {
              delta: `\n⏳ [Auto-Retry] Attempt ${attempt} — waiting ${(nextRetryDelayMs / 1000).toFixed(1)}s before retrying...\n`,
            });
            await new Promise(r => setTimeout(r, nextRetryDelayMs));
          }

          let partialMeta = null;
          try {
            const res = await streamTurnOnce({
              prov: activeProvider,
              cfg: activePConfig,
              mod: activeModel,
              msgs: buildAttemptMessages(),
              turnTools: tools,
              reqTimeoutSec,
              onFinishMeta: meta => {
                partialMeta = meta;
              },
            });
            accumulateAttempt(res);
            overflowBudget.settle();
            streamSuccess = true;
          } catch (e) {
            streamErr = e;
            // Even when streamChat threw mid-stream, any partial text that already
            // streamed to the UI must be tracked so retry/fallback continues cleanly
            // instead of repeating from the beginning.
            if (partialMeta && partialMeta.text) {
              currentAssistantText += partialMeta.text;
              currentThinkingText += partialMeta.thinking || '';
            }
            if (runState.isCancelled) {
              streamAborted = true;
              break;
            }
            // Reactive context-overflow recovery (#143 / 51759312)
            const estNow = estimateContext(workingMessages, systemPrompt, tools, overflowBudget.limit).estimatedTokens || 0;
            const attemptKey = modelContextKey(activePConfig?.id, activeModel);
            if (overflowBudget.recover(e?.message || '', estNow, attemptKey)) {
              if (overflowBudget.learnedLimit && runCfgMgr?.saveSettings) {
                try {
                  const prevMap = runCfgMgr.getSettings()?.learnedContextLimits || {};
                  runCfgMgr.saveSettings({
                    learnedContextLimits: { ...prevMap, [attemptKey]: overflowBudget.learnedLimit },
                  });
                } catch {}
              }
              const compacted = compactMessages(workingMessages, {
                softLimit: Math.floor(overflowBudget.limit * 0.65),
                hardLimit: Math.floor(overflowBudget.limit * 0.85),
                keepRecent: 4,
              });
              workingMessages.length = 0;
              workingMessages.push(...compacted.messages);
              const notice = overflowBudget.notice();
              emitScoped('thinking_delta', { delta: `\n🧠 [Context Recovery] ${notice}\n` });
              emitScoped('context_notice', { message: notice, contextLimit: overflowBudget.limit });
              nextRetryDelayMs = 250;
              continue;
            }

            const isIdleTimeout = e?.name === 'TimeoutError' || /Stream stalled/i.test(e?.message || '');
            if (isIdleTimeout) {
              const stallMsg = formatStallMessage({
                timeoutSec: reqTimeoutSec,
                model: activeModel,
                providerName: activePConfig?.name || activePConfig?.id || '',
              });
              emitScoped('thinking_delta', {
                delta: `\n⚠️ [Timeout Guard] ${stallMsg}\n`,
              });
            }

            const freeRate =
              e?.isFreeRateLimit ||
              isFreeRateLimitFailure({
                status: e?.status,
                message: e?.message || '',
                providerId: activePConfig?.id,
                model: activeModel,
              });
            const effectiveMaxRetries = freeRate ? Math.max(maxRetries, FREE_RATE_RETRIES) : maxRetries;
            const isTransient =
              isIdleTimeout ||
              freeRate ||
              e?.name === 'AbortError' ||
              /429|500|502|503|504|timeout|network|econnrefused|econnreset|epipe|fetch failed|socket hang up|terminated|premature close|overloaded|rate limit|provider stream|finish_reason=error/i.test(
                e?.message || '',
              );
            if (attempt < effectiveMaxRetries && isTransient) {
              nextRetryDelayMs = getRetryDelayMs({
                attempt: attempt + 1,
                isFreeRate: freeRate,
                retryAfterSeconds: e?.retryAfterSeconds,
              });
              continue;
            }
            break;
          }
        }

        // Adaptive Fallback to backup provider if primary failed
        const isLocalEndpointCfg = cfg => {
          if (!cfg) return false;
          const id = String(cfg.id || '').toLowerCase();
          if (id === 'ollama' || id === 'lmstudio') return true;
          const u = String(cfg.baseUrl || cfg.endpoint || '').toLowerCase();
          return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(
            u,
          );
        };
        const privacyCfgMgr =
          userDataDir && userId && this.configManager === defaultConfigManager
            ? configStore.getForUser(userId, userDataDir)
            : this.configManager;
        const privacySettings = privacyCfgMgr?.getSettings?.() || {};
        const privacyAdaptive = privacySettings.adaptiveMediaRouting || privacySettings.adaptive || {};
        const localPrivacyLocked = Boolean(privacyAdaptive.localPrivacyLock) && isLocalEndpointCfg(activePConfig);

        if (
          !streamSuccess &&
          !streamAborted &&
          !runState.isCancelled &&
          adaptiveFallback &&
          fallbackProvId &&
          fallbackProvId !== 'none' &&
          fallbackProvId !== activePConfig?.id
        ) {
          try {
            const allProviders = privacySettings.providers || {};
            const fbConfig = allProviders[fallbackProvId] || allProviders.harness;
            if (localPrivacyLocked && !isLocalEndpointCfg(fbConfig)) {
              emitScoped('thinking_delta', {
                delta: `\n🔒 [Local Privacy Lock] Blocked automatic cloud failover to "${fbConfig?.name || fallbackProvId}" to keep prompts/code strictly on your local endpoint.\n`,
              });
            } else if (fbConfig) {
              emitScoped('thinking_delta', {
                delta: `\n⚡ [Adaptive Fallback] Primary provider encountered issue (${streamErr?.message || 'failed'}). Automatically failing over to backup provider "${fbConfig.name || fallbackProvId}" to complete request...\n`,
              });
              const fbProvider =
                fbConfig.id === 'harness' ? new HarnessKeylessProvider() : getProviderInstance(fbConfig.type);
              const fbModel = fbConfig.defaultModel || 'kilo-auto/free';

              const fbRes = await streamTurnOnce({
                prov: fbProvider,
                cfg: fbConfig,
                mod: fbModel,
                msgs: buildAttemptMessages(),
                turnTools: tools,
                reqTimeoutSec,
              });
              accumulateAttempt(fbRes);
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
        emitScoped('turn_stats', {
          iteration: iterations,
          inputTokens: turnInTokens,
          outputTokens: turnOutTokens,
          latencyMs: Date.now() - turnStart,
        });

        if (streamAborted) break;

        if (runState.isCancelled) break;

        const rawAssistantBeforeUnwrap = currentAssistantText || '';
        let sanitizedContent = rawAssistantBeforeUnwrap;
        let finalThinking = currentThinkingText || '';
        const thinkMatch = sanitizedContent.match(/<think>([\s\S]*?)<\/think>/i);
        if (thinkMatch) {
          finalThinking = (finalThinking ? finalThinking + '\n' : '') + thinkMatch[1].trim();
          sanitizedContent = sanitizedContent.replace(/<think>[\s\S]*?<\/think>/gi, '');
        }

        // Unpack any JSON envelopes, AndroidHarness RichResponse blocks, or accidental raw JSON into clean text
        const unwrappedContent = unwrapJsonToText(sanitizedContent);
        const isPlainTextPassThrough = sanitizedContent.trim() === unwrappedContent;
        const truncatedPreCheck =
          currentToolCalls.length === 0 &&
          (isTokenLimitStop(turnFinishReason) ||
            (inThinkTagAtEnd && unwrappedContent.trim().length === 0) ||
            (!turnFinishReason && hasUnclosedCodeFence(unwrappedContent)));
        if (isPlainTextPassThrough) {
          const leadingWs = autoContinuations > 0 ? sanitizedContent.match(/^(\s+)/)?.[1] || '' : '';
          const trailingWs =
            truncatedPreCheck && autoContinuations < MAX_AUTO_CONTINUATIONS
              ? sanitizedContent.match(/(\s+)$/)?.[1] || ''
              : '';
          sanitizedContent = leadingWs + unwrappedContent + trailingWs;
        } else {
          sanitizedContent = unwrappedContent;
        }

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
        emitScoped('assistant_turn_committed', { message: assistantMsg });

        // If no tool calls, check injections, token-limit truncation, or empty-turn cutoff
        if (currentToolCalls.length === 0) {
          if (runState.pendingInjections && runState.pendingInjections.length > 0) {
            continue;
          }

          const truncatedByLimit =
            isTokenLimitStop(turnFinishReason) ||
            (inThinkTagAtEnd && sanitizedContent.trim().length === 0) ||
            (!turnFinishReason && hasUnclosedCodeFence(sanitizedContent));

          if (truncatedByLimit && autoContinuations < MAX_AUTO_CONTINUATIONS) {
            autoContinuations++;
            emptyNudges = 0;
            workingMessages.push({
              role: 'user',
              content: buildContinuationPrompt(sanitizedContent, sanitizedContent.trim().length === 0),
              _internalContinuation: true,
            });
            continue;
          }

          const isCompletelyEmpty = sanitizedContent.trim().length === 0 && !turnFinishReason;
          const isThinkingOnlyCutoff = sanitizedContent.trim().length === 0 && finalThinking.trim().length > 0;
          if ((isCompletelyEmpty || isThinkingOnlyCutoff) && emptyNudges < MAX_EMPTY_NUDGES) {
            emptyNudges++;
            workingMessages.push({
              role: 'user',
              content: buildContinuationPrompt('', true),
              _internalContinuation: true,
            });
            continue;
          }

          break;
        }

        autoContinuations = 0;
        emptyNudges = 0;
        lastTurnExecutedTools = true;

        // Execute tool calls (seam 7 → toolExecutor.executeToolCalls)
        await executeToolCalls(ctx, currentToolCalls);

        // Drain any user messages injected during tool execution before next iteration
        if (runState.pendingInjections && runState.pendingInjections.length > 0) {
          while (runState.pendingInjections.length > 0) {
            const injected = runState.pendingInjections.shift();
            workingMessages.push({ role: 'user', content: injected });
          }
        }
      }

      // If iteration budget ended immediately after tool calls, give the model one
      // final tool-free wrap-up turn so the user gets a summary rather than a dead stop.
      if (iterations >= maxIterations && lastTurnExecutedTools && !runState.isCancelled && maxIterations > 1) {
        try {
          const wrapRes = await streamTurnOnce({
            prov: provider,
            cfg: pConfig,
            mod: model,
            msgs: [
              ...workingMessages,
              {
                role: 'user',
                content: `[System Notice]: Maximum tool iterations (${maxIterations}) reached. Provide a clear summary of what was completed, any partial state, and what remains (without calling tools).`,
                _internalContinuation: true,
              },
            ],
            turnTools: [],
            reqTimeoutSec: parseInt(this.configManager?.getSettings?.()?.adaptiveMediaRouting?.requestTimeoutSeconds, 10) || 120,
          });
          const wrapContent = unwrapJsonToText(wrapRes.text || '');
          if (wrapContent.trim()) {
            const wrapMsg = {
              role: 'assistant',
              content: wrapContent,
              thinking: wrapRes.thinking?.trim() || undefined,
            };
            workingMessages.push(wrapMsg);
            emitScoped('assistant_turn_committed', { message: wrapMsg });
          }
        } catch {}
      }

      if (runState.isCancelled) {
        emitScoped('cancelled');
        return { success: false, cancelled: true };
      }

      const durationMs = Date.now() - startTime;
      runState.isDone = true;
      checkpointManager.commitTurn();

      const cleanMessages = coalesceContinuationMessages(workingMessages);

      // Persist the final conversation into the lossless cold archive.
      await finalizeTieredMemory({ tieredMemory, workingMessages: cleanMessages });

      emitScoped('run_finished', {
        messages: cleanMessages,
        durationMs,
        totalInputTokens,
        totalOutputTokens,
        iterations,
      });
      return { success: true, messages: cleanMessages };
    } catch (err) {
      runState.isDone = true;
      emitScoped('error', { message: err.message });
      throw err;
    } finally {
      if (runTimeout) clearTimeout(runTimeout);
      this.activeRuns.delete(sessionId);
      if (restoreCheckpointScope) restoreCheckpointScope();
      PluginHooks.invoke(activePlugins, 'session.end', { sessionId }).catch(() => {});
    }
  }

  cancel(sessionId = null, userId = null) {
    const requestAbort = run => {
      run.isCancelled = true;
      run.abortController?.abort();
      if (run.pendingApproval) run.pendingApproval.resolve(false);
      if (run.pendingQuestion) run.pendingQuestion.resolve('Cancelled');
    };
    const emitCancelled = (sId, run) => {
      const payload = { sessionId: sId };
      if (run?.userId !== undefined && run.userId !== null) payload.userId = run.userId;
      else if (userId !== undefined && userId !== null) payload.userId = userId;
      this.emit('cancelled', payload);
    };
    if (sessionId) {
      const run = this.activeRuns.get(sessionId);
      if (run) {
        if (userId && run.userId && run.userId !== userId) {
          return false;
        }
        requestAbort(run);
        this.activeRuns.delete(sessionId);
        emitCancelled(sessionId, run);
        return true;
      }
      // Single-active-run fallback when sessionId drifted or was missed
      if (this.activeRuns.size === 1) {
        const [[soleId, soleRun]] = Array.from(this.activeRuns.entries());
        if (!userId || !soleRun.userId || soleRun.userId === userId) {
          requestAbort(soleRun);
          this.activeRuns.delete(soleId);
          emitCancelled(soleId, soleRun);
          return true;
        }
      }
      return false;
    } else if (userId) {
      for (const [sId, run] of Array.from(this.activeRuns.entries())) {
        if (run.userId === userId) {
          requestAbort(run);
          this.activeRuns.delete(sId);
          emitCancelled(sId, run);
        }
      }
      return true;
    } else {
      for (const [sId, run] of this.activeRuns.entries()) {
        requestAbort(run);
        emitCancelled(sId, run);
      }
      this.activeRuns.clear();
      return true;
    }
  }

  /**
   * Autonomous multi-turn Goal Loop (`/goal`, ported from Sanuu7/AndroidHarness GoalJudge.kt).
   * Runs turns until the independent judge verdict is `MET`, `BLOCKED`, `LIMIT`, or cancelled.
   */
  async runGoal(params) {
    const parsed = params.goalConfig || parseGoalSlashCommand(params.prompt) || {};
    let goalState = params.existingGoalState || createGoalState({
      goalText: parsed.text || params.prompt,
      turnLimit: parsed.turnLimit,
      checkCommand: parsed.checkCommand,
      keepImproving: parsed.keepImproving,
      improveFocus: parsed.improveFocus,
      improveQueue: parsed.improveQueue,
      tokenBudget: parsed.tokenBudget,
      costBudgetUsd: parsed.costBudgetUsd,
      timeBudgetMinutes: parsed.timeBudgetMinutes,
    });
    goalState.status = GOAL_STATUS.ACTIVE;

    const emitGoal = () => {
      this.emit('goal_progress', { sessionId: params.sessionId, userId: params.userId, goal: goalState });
    };
    emitGoal();

    let currentHistory = Array.isArray(params.history) ? [...params.history] : [];
    let currentPrompt = buildGoalKickoffPrompt(goalState);

    while (goalState.turns < goalState.turnLimit) {
      const turnRes = await this.run({
        ...params,
        prompt: currentPrompt,
        history: currentHistory,
      });

      if (!turnRes || turnRes.cancelled) {
        goalState = { ...goalState, status: GOAL_STATUS.STOPPED };
        emitGoal();
        return { success: false, cancelled: true, goal: goalState, messages: currentHistory };
      }

      currentHistory = Array.isArray(turnRes.messages) ? turnRes.messages : currentHistory;
      const lastAssistant = [...currentHistory].reverse().find(m => m && m.role === 'assistant');

      let checkResult = null;
      if (goalState.checkCommand) {
        try {
          const execRes = await this.toolRegistry.executeTool(
            'run_tests',
            { command: goalState.checkCommand, timeoutMs: 60000 },
            { fullAccess: params.permissionMode === 'FULL_ACCESS', sessionId: params.sessionId },
          );
          checkResult = execRes;
        } catch (err) {
          checkResult = { passed: false, exitCode: 1, output: err.message };
        }
      }

      // Independent judge verification pass
      const runCfgMgr =
        params.userDataDir && params.userId && this.configManager === defaultConfigManager
          ? configStore.getForUser(params.userId, params.userDataDir)
          : this.configManager;
      const pConfig = params.providerConfig || runCfgMgr.getActiveProviderConfig();
      const model = params.activeModel || runCfgMgr.getSettings()?.activeModel;
      const provider = pConfig.id === 'harness' ? new HarnessKeylessProvider() : getProviderInstance(pConfig.type);

      let judgeText = '';
      try {
        await provider.streamChat(
          {
            config: pConfig,
            systemPrompt: 'You are a strict goal verification judge. Output valid JSON only.',
            messages: [
              {
                role: 'user',
                content: buildGoalJudgePrompt(goalState, {
                  lastAssistantText: lastAssistant?.content || '',
                  checkResult,
                }),
              },
            ],
            tools: [],
            options: { model },
          },
          evt => {
            if (evt.type === 'text') judgeText += evt.delta;
          },
        );
      } catch (err) {
        judgeText = JSON.stringify({
          outcome: 'CONTINUE',
          reason: `Judge check failed (${err.message}); continuing.`,
          next: 'Verify remaining work.',
          changed: '',
        });
      }

      const verdict = parseGoalJudgeVerdict(judgeText);
      goalState = applyGoalCheck(goalState, verdict, {
        checkCommandPassed: checkResult ? Boolean(checkResult.passed) : null,
        turnNumber: goalState.turns + 1,
      });
      emitGoal();

      if (
        goalState.status === GOAL_STATUS.MET ||
        goalState.status === GOAL_STATUS.BLOCKED ||
        goalState.status === GOAL_STATUS.LIMIT
      ) {
        return { success: true, goal: goalState, messages: currentHistory };
      }

      goalState = { ...goalState, turns: goalState.turns + 1 };
      currentPrompt = buildGoalContinuePrompt(goalState, verdict);
    }

    goalState = { ...goalState, status: GOAL_STATUS.LIMIT };
    emitGoal();
    return { success: true, goal: goalState, messages: currentHistory };
  }

  resolveApproval(approved, sessionId = null, userId = null) {
    if (sessionId) {
      const run = this.activeRuns.get(sessionId);
      if (run && (!userId || !run.userId || run.userId === userId)) {
        if (run?.pendingApproval) run.pendingApproval.resolve(approved);
      }
    } else if (userId) {
      for (const run of this.activeRuns.values()) {
        if (run?.userId === userId && run?.pendingApproval) {
          run.pendingApproval.resolve(approved);
          break;
        }
      }
    }
  }

  resolveQuestion(answer, sessionId = null, userId = null) {
    if (sessionId) {
      const run = this.activeRuns.get(sessionId);
      if (run && (!userId || !run.userId || run.userId === userId)) {
        if (run?.pendingQuestion) run.pendingQuestion.resolve(answer);
      }
    } else if (userId) {
      for (const run of this.activeRuns.values()) {
        if (run?.userId === userId && run?.pendingQuestion) {
          run.pendingQuestion.resolve(answer);
          break;
        }
      }
    }
  }

  injectUserMessage(text, sessionId = null, userId = null) {
    let run = null;
    if (sessionId) {
      run = this.activeRuns.get(sessionId);
      if (run && userId && run.userId && run.userId !== userId) run = null;
    } else if (userId) {
      for (const r of this.activeRuns.values()) {
        if (!r.isDone && !r.isCancelled && r.userId === userId) {
          run = r;
          break;
        }
      }
    } else if (this.activeRuns.size === 1) {
      const [sole] = this.activeRuns.values();
      if (sole && !sole.isDone && !sole.isCancelled) run = sole;
    }
    if (!run || run.isDone || run.isCancelled) return false;
    run.pendingInjections = run.pendingInjections || [];
    run.pendingInjections.push(text);
    const payload = { text, sessionId: run.sessionId };
    if (run.userId !== undefined && run.userId !== null) payload.userId = run.userId;
    this.emit('message_injected', payload);
    return true;
  }

  async askLive({ message, conversation = [], accessLevel = LiveModeAccess.READ, configManager = null }) {
    const wsRoot = this.toolRegistry.workspaceRoot;
    const sysPrompt = getLiveModeSystemPrompt(accessLevel, wsRoot);

    let tools = [];
    if (accessLevel === LiveModeAccess.READ) {
      tools = this.toolRegistry.getToolSchemas().filter(t => t.readOnly);
    } else if (accessLevel === LiveModeAccess.START_TASKS) {
      tools = [...this.toolRegistry.getToolSchemas().filter(t => t.readOnly), getStartTaskSchema()];
    }

    const cfgMgr = configManager || this.configManager;
    const pConfig =
      typeof cfgMgr.getActiveProviderConfig === 'function'
        ? cfgMgr.getActiveProviderConfig()
        : cfgMgr.getActiveProvider();
    const activeModel = pConfig.model || pConfig.defaultModel || 'kilo-auto/free';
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
        options: { model: activeModel },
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
            options: { model: activeModel },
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
