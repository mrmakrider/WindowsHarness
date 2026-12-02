import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentEngine } from '../server/agentEngine.js';
import { ToolRegistry } from '../server/tools/index.js';

function createMockConfigManager() {
  return {
    getSettings: () => ({
      activeProvider: 'harness',
      activeModel: 'kilo-auto/free',
      permissionMode: 'FULL_AUTO',
      agentMode: 'CODE',
    }),
    getActiveProviderConfig: () => ({
      id: 'mock',
      type: 'OPENAI_COMPAT',
      baseUrl: 'http://127.0.0.1:9999/v1',
    }),
  };
}

test('AgentEngine.cancel aborts run, triggers abortController and emits cancelled event', async () => {
  const registry = new ToolRegistry(process.cwd());
  const config = createMockConfigManager();
  const engine = new AgentEngine(registry, config);

  const sessionId = 'test-stop-session';
  const abortController = new AbortController();

  let cancelledEvent = null;
  engine.on('cancelled', e => {
    cancelledEvent = e;
  });

  const mockRun = {
    sessionId,
    isDone: false,
    isCancelled: false,
    abortController,
    pendingInjections: [],
  };

  engine.activeRuns.set(sessionId, mockRun);

  assert.equal(engine.activeRuns.has(sessionId), true);
  assert.equal(abortController.signal.aborted, false);

  engine.cancel(sessionId);

  assert.equal(mockRun.isCancelled, true);
  assert.equal(abortController.signal.aborted, true);
  assert.equal(engine.activeRuns.has(sessionId), false);
  assert.deepEqual(cancelledEvent, { sessionId });
});

test('AgentEngine.cancel with fallback cancels the sole active run if specific ID was missed', () => {
  const registry = new ToolRegistry(process.cwd());
  const config = createMockConfigManager();
  const engine = new AgentEngine(registry, config);

  const sessionId = 'active_session_sole';
  const abortController = new AbortController();
  const mockRun = {
    sessionId,
    isDone: false,
    isCancelled: false,
    abortController,
    pendingInjections: [],
  };
  engine.activeRuns.set(sessionId, mockRun);

  let cancelledEvent = null;
  engine.on('cancelled', e => {
    cancelledEvent = e;
  });

  // Call cancel with non-matching ID or null
  engine.cancel('different_id');

  assert.equal(mockRun.isCancelled, true);
  assert.equal(abortController.signal.aborted, true);
  assert.equal(engine.activeRuns.has(sessionId), false);
  assert.deepEqual(cancelledEvent, { sessionId });
});

test('ToolRegistry.executeTool respects signal and aborts immediately', async () => {
  const registry = new ToolRegistry(process.cwd());
  const abortController = new AbortController();

  // Test 1: pre-aborted signal
  abortController.abort();
  const resPreAborted = await registry.executeTool(
    'shell',
    { command: 'echo 123' },
    {
      signal: abortController.signal,
      fullAccess: true,
    },
  );
  assert.equal(resPreAborted.cancelled, true);

  // Test 2: signal aborts during long command execution
  const activeController = new AbortController();
  const longCmdPromise = registry.executeTool(
    'shell',
    { command: 'Start-Sleep -Seconds 10; Write-Output done' },
    { signal: activeController.signal, fullAccess: true },
  );

  // Abort after 50ms
  setTimeout(() => activeController.abort(), 50);

  const resAborted = await longCmdPromise;
  assert.equal(resAborted.cancelled, true);
});

test('Frontend handleStopAgent logic handles event object and defaults to currentSessionId', () => {
  const currentSessionId = 'session_front_123';
  let capturedPayload = null;

  function simulateHandleStopAgent(targetSessionId = null) {
    const sessionId =
      typeof targetSessionId === 'string' && targetSessionId.trim() ? targetSessionId.trim() : currentSessionId;
    capturedPayload = { sessionId };
    return sessionId;
  }

  // Case 1: called directly without arguments (from () => handleStopAgent())
  assert.equal(simulateHandleStopAgent(), 'session_front_123');
  assert.deepEqual(capturedPayload, { sessionId: 'session_front_123' });

  // Case 2: called by addEventListener directly passing MouseEvent object
  const mockMouseEvent = { isTrusted: true, type: 'click', target: {} };
  assert.equal(simulateHandleStopAgent(mockMouseEvent), 'session_front_123');
  assert.deepEqual(capturedPayload, { sessionId: 'session_front_123' });

  // Case 3: called with explicit session ID string
  assert.equal(simulateHandleStopAgent('session_other_456'), 'session_other_456');
  assert.deepEqual(capturedPayload, { sessionId: 'session_other_456' });
});
