import test from 'node:test';
import assert from 'node:assert/strict';

import { createAgentStateReducer, canTransition } from '../../public/src/shared/agentStates.js';

test('canTransition allows only legal moves', () => {
  assert.equal(canTransition('idle', 'starting'), true);
  assert.equal(canTransition('starting', 'running'), true);
  assert.equal(canTransition('running', 'waiting_approval'), true);
  assert.equal(canTransition('running', 'done'), true);
  assert.equal(canTransition('idle', 'running'), false);
  assert.equal(canTransition('done', 'running'), false);
  assert.equal(canTransition('cancelled', 'starting'), false);
});

test('reducer walks a valid lifecycle and sets timestamps', () => {
  const r = createAgentStateReducer();
  assert.equal(r.apply('a', 'starting', { ts: 10 }).ok, true);
  assert.equal(r.get('a').state, 'starting');
  assert.equal(r.apply('a', 'running').ok, true);
  assert.equal(r.apply('a', 'waiting_approval').ok, true);
  assert.equal(r.apply('a', 'running').ok, true);
  const fin = r.apply('a', 'done', { ts: 99 });
  assert.equal(fin.ok, true);
  assert.equal(r.get('a').endedAt, 99);
  assert.equal(r.get('a').startedAt, 10);
});

test('invalid transition is rejected without mutating state', () => {
  const r = createAgentStateReducer();
  const bad = r.apply('b', 'done'); // idle -> done is illegal
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'invalid-transition');
  assert.equal(r.get('b').state, 'idle');
});

test('flag and inject attach metadata', () => {
  const r = createAgentStateReducer();
  r.flag('c', 'allowWrite', true);
  r.inject('c', 'run lints');
  const a = r.get('c');
  assert.equal(a.flags.allowWrite, true);
  assert.equal(a.lastInjection.message, 'run lints');
  assert.equal(r.list().length, 1);
});
