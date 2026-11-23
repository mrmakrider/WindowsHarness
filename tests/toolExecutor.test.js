import test from 'node:test';
import assert from 'node:assert/strict';
import { executeToolCalls } from '../server/agent/toolExecutor.js';
import { toolOutputStore } from '../server/lib/toolOutputStore.js';

function makeCtx(overrides = {}) {
  const runState = {
    isCancelled: false,
    abortController: new AbortController(),
    pendingApproval: null,
    pendingQuestion: null,
  };
  const emitted = [];
  const executed = [];
  const toolRegistry = {
    executeTool: async (name, args, opts) => {
      executed.push({ name, args, opts });
      return { ok: true, name };
    },
  };
  return {
    sessionId: 's1',
    runState,
    workingMessages: [],
    pMode: 'FULL_AUTO',
    pConfig: { contextWindow: 4000 },
    onApprovalNeeded: undefined,
    onQuestionNeeded: undefined,
    allowSubagents: true,
    activePlugins: [],
    toolSchemaMap: new Map(),
    errorHistory: [],
    toolOutputStore,
    toolRegistry,
    configManager: { getSettings: () => ({ adaptiveMediaRouting: {} }) },
    emit: (name, payload) => emitted.push([name, payload]),
    emitted,
    executed,
    ...overrides,
  };
}

test('executes each call, emits lifecycle events, appends tool messages', async () => {
  const ctx = makeCtx();
  const calls = [
    { id: 'c1', name: 'read_file', arguments: { path: 'a.txt' } },
    { id: 'c2', name: 'read_file', arguments: { path: 'b.txt' } },
  ];

  await executeToolCalls(ctx, calls);

  assert.equal(ctx.executed.length, 2);
  assert.equal(ctx.executed[0].name, 'read_file');
  assert.equal(ctx.executed[1].opts.fullAccess, false);

  assert.deepEqual(
    ctx.emitted.map(([n]) => n),
    ['tool_started', 'tool_finished', 'tool_started', 'tool_finished'],
  );

  const toolMsgs = ctx.workingMessages.filter(m => m.role === 'tool');
  assert.equal(toolMsgs.length, 2);
  assert.equal(toolMsgs[0].toolCallId, 'c1');
  assert.equal(toolMsgs[0].toolName, 'read_file');
});

test('full-access mode is forwarded to the registry', async () => {
  const ctx = makeCtx({ pMode: 'FULL_ACCESS' });
  await executeToolCalls(ctx, [{ id: 'c1', name: 'read_file', arguments: {} }]);
  assert.equal(ctx.executed[0].opts.fullAccess, true);
});

test('denied risky call under CONFIRM_ALL does not execute', async () => {
  const ctx = makeCtx({
    pMode: 'CONFIRM_ALL',
    onApprovalNeeded: true,
  });
  const calls = [{ id: 'c1', name: 'shell', arguments: { command: 'rm -rf' } }];

  const promise = executeToolCalls(ctx, calls);
  assert.ok(ctx.runState.pendingApproval, 'pendingApproval should be set synchronously');
  ctx.runState.pendingApproval.resolve(false);
  await promise;

  assert.equal(ctx.executed.length, 0, 'denied tool must not execute');
  assert.equal(ctx.workingMessages.length, 1);
  assert.equal(ctx.workingMessages[0].role, 'tool');
  assert.match(ctx.workingMessages[0].content, /denied by the user/);
});

test('approval grant proceeds to execution', async () => {
  const ctx = makeCtx({
    pMode: 'CONFIRM_ALL',
    onApprovalNeeded: true,
  });
  const calls = [{ id: 'c1', name: 'shell', arguments: { command: 'echo hi' } }];

  const promise = executeToolCalls(ctx, calls);
  ctx.runState.pendingApproval.resolve(true);
  await promise;

  assert.equal(ctx.executed.length, 1);
  assert.equal(ctx.executed[0].name, 'shell');
});

test('cancellation mid-loop breaks and skips remaining calls', async () => {
  const ctx = makeCtx();
  const executedNames = [];
  ctx.toolRegistry.executeTool = async name => {
    executedNames.push(name);
    ctx.runState.isCancelled = true; // cancel right after the first execution
    return { ok: true, name };
  };
  const calls = [
    { id: 'c1', name: 'read_file', arguments: {} },
    { id: 'c2', name: 'read_file', arguments: {} },
  ];

  await executeToolCalls(ctx, calls);
  assert.deepEqual(executedNames, ['read_file']);
});
