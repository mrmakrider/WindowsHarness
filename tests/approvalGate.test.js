import test from 'node:test';
import assert from 'node:assert/strict';
import {
  needsApproval,
  RISKY_TOOLS,
  awaitApproval,
  awaitQuestion,
} from '../server/agent/approvalGate.js';

function makeCtx(overrides = {}) {
  const runState = { pendingApproval: null, pendingQuestion: null };
  const emitted = [];
  return {
    sessionId: 's1',
    pMode: 'FULL_AUTO',
    onApprovalNeeded: undefined,
    onQuestionNeeded: undefined,
    configManager: {
      getSettings: () => ({ autoContinueQuestions: true, questionTimeoutMs: 40 }),
    },
    runState,
    emit: (name, payload) => emitted.push([name, payload]),
    emitted,
    ...overrides,
  };
}

test('needsApproval: FULL_AUTO never requires approval', () => {
  assert.equal(needsApproval('FULL_AUTO', 'shell'), false);
  assert.equal(needsApproval('FULL_AUTO', 'read_file'), false);
});

test('needsApproval: CONFIRM_ALL always requires approval', () => {
  assert.equal(needsApproval('CONFIRM_ALL', 'shell'), true);
  assert.equal(needsApproval('CONFIRM_ALL', 'read_file'), true);
});

test('needsApproval: CONFIRM_RISKY only for risky tools', () => {
  assert.equal(needsApproval('CONFIRM_RISKY', 'shell'), true);
  assert.equal(needsApproval('CONFIRM_RISKY', 'shell_background'), true);
  assert.equal(needsApproval('CONFIRM_RISKY', 'delete_file'), true);
  assert.equal(needsApproval('CONFIRM_RISKY', 'git_commit'), true);
  assert.equal(needsApproval('CONFIRM_RISKY', 'read_file'), false);
  assert.deepEqual(
    [...RISKY_TOOLS].sort(),
    ['delete_file', 'git_commit', 'shell', 'shell_background'],
  );
});

test('awaitApproval: grants when approved (emits approval_needed)', async () => {
  const ctx = makeCtx({ pMode: 'CONFIRM_ALL', onApprovalNeeded: true });
  const call = { id: 'c1', name: 'shell', arguments: { command: 'echo hi' } };

  const promise = awaitApproval(ctx, call);
  assert.ok(ctx.runState.pendingApproval, 'pendingApproval should be set synchronously');
  assert.equal(ctx.emitted[0][0], 'approval_needed');
  assert.equal(ctx.emitted[0][1].callId, 'c1');

  ctx.runState.pendingApproval.resolve(true);
  const granted = await promise;
  assert.equal(granted, true);
  assert.equal(ctx.runState.pendingApproval, null, 'resolver should be cleared after');
});

test('awaitApproval: denies when user rejects', async () => {
  const ctx = makeCtx({ pMode: 'CONFIRM_ALL', onApprovalNeeded: true });
  const call = { id: 'c1', name: 'shell', arguments: {} };

  const promise = awaitApproval(ctx, call);
  ctx.runState.pendingApproval.resolve(false);
  const granted = await promise;
  assert.equal(granted, false);
  assert.equal(ctx.runState.pendingApproval, null);
});

test('awaitApproval: proceeds when no handler is wired (implicit approve)', async () => {
  const ctx = makeCtx({ pMode: 'CONFIRM_ALL', onApprovalNeeded: undefined });
  const granted = await awaitApproval(ctx, { id: 'c1', name: 'shell', arguments: {} });
  assert.equal(granted, true);
  assert.equal(ctx.runState.pendingApproval, null);
  assert.equal(ctx.emitted.length, 0);
});

test('awaitApproval: non-risky tool passes CONFIRM_RISKY without gating', async () => {
  const ctx = makeCtx({ pMode: 'CONFIRM_RISKY', onApprovalNeeded: true });
  const granted = await awaitApproval(ctx, { id: 'c1', name: 'read_file', arguments: {} });
  assert.equal(granted, true);
  assert.equal(ctx.runState.pendingApproval, null);
  assert.equal(ctx.emitted.length, 0);
});

test('awaitQuestion: returns null for non-ask_user calls', async () => {
  const ctx = makeCtx({ onQuestionNeeded: true });
  const out = await awaitQuestion(ctx, { id: 'c1', name: 'shell', arguments: {} });
  assert.equal(out, null);
});

test('awaitQuestion: auto-continues with recommended option on timeout', async () => {
  const ctx = makeCtx({ onQuestionNeeded: true });
  const call = {
    id: 'call_q1',
    name: 'ask_user',
    arguments: {
      question: 'Which DB?',
      options: ['MongoDB', 'PostgreSQL (Recommended)', 'SQLite'],
    },
  };

  const out = await awaitQuestion(ctx, call);
  assert.equal(ctx.emitted[0][0], 'question_needed');
  assert.ok(ctx.emitted.some(([n]) => n === 'question_auto_continued'));
  assert.ok(out.result.autoContinued, 'should be marked autoContinued');
  assert.equal(out.result.answer, 'PostgreSQL');
  assert.ok(typeof out.toolContent === 'string');
  assert.equal(ctx.runState.pendingQuestion, null, 'question resolver cleared after');
});

test('awaitQuestion: manual answer resolves immediately', async () => {
  const ctx = makeCtx({
    onQuestionNeeded: true,
    configManager: { getSettings: () => ({ autoContinueQuestions: true, questionTimeoutMs: 10000 }) },
  });
  const call = {
    id: 'call_q2',
    name: 'ask_user',
    arguments: { question: 'Pick one', options: ['A', 'B'] },
  };

  const promise = awaitQuestion(ctx, call);
  assert.ok(ctx.runState.pendingQuestion, 'pendingQuestion should be set synchronously');
  ctx.runState.pendingQuestion.resolve({ text: 'A' });
  const out = await promise;

  assert.equal(out.result.autoContinued, undefined);
  assert.equal(out.result.answer, 'A');
  assert.equal(ctx.runState.pendingQuestion, null);
});

test('awaitQuestion: string answer is normalized into { answer }', async () => {
  const ctx = makeCtx({
    onQuestionNeeded: true,
    configManager: { getSettings: () => ({ autoContinueQuestions: true, questionTimeoutMs: 10000 }) },
  });
  const call = { id: 'call_q3', name: 'ask_user', arguments: { question: 'Go?' } };

  const promise = awaitQuestion(ctx, call);
  ctx.runState.pendingQuestion.resolve('yes');
  const out = await promise;
  assert.equal(out.result.answer, 'yes');
});
