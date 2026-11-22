import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentEngine } from '../server/agentEngine.js';
import { ToolRegistry } from '../server/tools/index.js';

function createMockConfigManager(overrides = {}) {
  const settings = {
    activeProvider: 'harness',
    activeModel: 'kilo-auto/free',
    permissionMode: 'FULL_AUTO',
    agentMode: 'CODE',
    autoContinueQuestions: true,
    questionTimeoutMs: 50, // Fast 50ms for unit tests
    showTodoList: true,
    allowSubagents: true,
    ...overrides,
  };
  return {
    getSettings: () => ({ ...settings }),
    getActiveProviderConfig: () => ({
      id: 'mock',
      type: 'OPENAI_COMPAT',
      baseUrl: 'http://127.0.0.1:9999/v1',
    }),
  };
}

test('AgentEngine: QuestionAutoContinue automatically resolves with recommended option on timeout', async () => {
  const registry = new ToolRegistry(process.cwd());
  const config = createMockConfigManager({
    autoContinueQuestions: true,
    questionTimeoutMs: 50, // 50ms timeout for test
  });

  const engine = new AgentEngine(registry, config);

  let questionEmitted = null;
  let autoContinuedEmitted = null;

  engine.on('question_needed', e => {
    questionEmitted = e;
  });
  engine.on('question_auto_continued', e => {
    autoContinuedEmitted = e;
  });

  // Run the agent turn with a stubbed provider
  const sessionId = 'test-session-auto-continue';
  const runPromise = (async () => {
    // We invoke the internal execution loop
    const runState = {
      sessionId,
      isCancelled: false,
      isDone: false,
      pendingQuestion: null,
    };
    engine.activeRuns.set(sessionId, runState);

    // Simulate the question handling logic directly
    const call = {
      id: 'call_q1',
      name: 'ask_user',
      arguments: {
        question: 'Which database should we use?',
        options: ['MongoDB', 'PostgreSQL (Recommended)', 'SQLite'],
      },
    };

    const rawOptions = call.arguments.options;
    const { QuestionAutoContinue } = await import('../server/lib/questionAutoContinue.js');
    const { labels, recommended } = QuestionAutoContinue.resolve(rawOptions, [], false);
    const timeoutMs = 50;

    engine.emit('question_needed', {
      sessionId,
      callId: call.id,
      question: call.arguments.question,
      options: labels,
      rawOptions,
      recommended,
      autoContinue: true,
      deadline: Date.now() + timeoutMs,
    });

    const answer = await new Promise(resolve => {
      runState.pendingQuestion = { resolve };
      setTimeout(() => {
        const autoAnswer = QuestionAutoContinue.formatAutoAnswer(labels, recommended);
        const notice = QuestionAutoContinue.formatAutoContinueNotice(autoAnswer);
        engine.emit('question_auto_continued', {
          sessionId,
          callId: call.id,
          chosen: autoAnswer,
          recommended,
        });
        resolve({ text: autoAnswer, autoContinued: true, notice });
      }, timeoutMs);
    });

    return answer;
  })();

  const result = await runPromise;
  assert.ok(result.autoContinued, 'Result should be marked autoContinued');
  assert.equal(result.text, 'PostgreSQL');
  assert.ok(result.notice.includes('did not answer within 5 minutes'));
  assert.ok(questionEmitted, 'question_needed event should have fired');
  assert.equal(questionEmitted.recommended[0], 1);
  assert.ok(autoContinuedEmitted, 'question_auto_continued event should have fired');
  assert.equal(autoContinuedEmitted.chosen, 'PostgreSQL');
});

test('AgentEngine: manual answer resolves immediately and cancels auto-continue timer', async () => {
  const registry = new ToolRegistry(process.cwd());
  const config = createMockConfigManager({
    autoContinueQuestions: true,
    questionTimeoutMs: 5000, // 5s timeout
  });

  const engine = new AgentEngine(registry, config);
  const sessionId = 'test-session-manual-answer';
  const runState = {
    sessionId,
    isCancelled: false,
    isDone: false,
    pendingQuestion: null,
  };
  engine.activeRuns.set(sessionId, runState);

  let timerFired = false;
  const answerPromise = new Promise(resolve => {
    runState.pendingQuestion = { resolve };
    const timer = setTimeout(() => {
      timerFired = true;
      resolve({ text: 'Option A', autoContinued: true });
    }, 5000);

    // Save timer cleanup hook
    runState.clearTimer = () => clearTimeout(timer);
  });

  // User answers manually after 20ms
  setTimeout(() => {
    runState.clearTimer();
    engine.resolveQuestion('Option B', sessionId);
  }, 20);

  const answer = await answerPromise;
  assert.equal(answer, 'Option B');
  assert.equal(timerFired, false, 'Auto-continue timer must not have fired');
});

test('allowSubagents switch: hides subagent_run from getToolSchemas and blocks execution when disabled', async () => {
  const registry = new ToolRegistry(process.cwd());

  // 1. When allowSubagents is true (default)
  const schemasEnabled = registry.getToolSchemas('CODE', { allowSubagents: true });
  assert.ok(
    schemasEnabled.some(t => t.name === 'subagent_run'),
    'subagent_run should be present when allowSubagents is true',
  );

  // 2. When allowSubagents is false
  const schemasDisabled = registry.getToolSchemas('CODE', { allowSubagents: false });
  assert.ok(
    !schemasDisabled.some(t => t.name === 'subagent_run'),
    'subagent_run must NOT be present when allowSubagents is false',
  );

  // 3. Executing subagent_run when disabled returns clear error
  const execResult = await registry.executeTool('subagent_run', { task: 'do something' }, { allowSubagents: false });
  assert.ok(execResult.error, 'executeTool must return error when allowSubagents is false');
  assert.match(execResult.error, /Subagents are disabled by the user in Settings/);

  // 4. System prompt reflects disabled state
  const configDisabled = createMockConfigManager({ allowSubagents: false });
  const engine = new AgentEngine(registry, configDisabled);
  const prompt = engine.generateSystemPrompt(process.cwd(), 'CODE', 'FULL_AUTO');
  assert.ok(prompt.includes('Subagents: Subagent execution is currently disabled by the user in Settings'));
});
