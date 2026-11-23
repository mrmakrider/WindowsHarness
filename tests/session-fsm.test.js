import test from 'node:test';
import assert from 'node:assert/strict';

import { SessionFsm, SESSION_STATES } from '../public/src/chat/sessionFsm.js';

test('exposes the documented state set', () => {
  assert.ok(SESSION_STATES.includes('idle'));
  assert.ok(SESSION_STATES.includes('awaiting_approval'));
  assert.ok(SESSION_STATES.includes('cancelled'));
  assert.ok(SESSION_STATES.includes('error'));
});

test('invalid initial state is rejected', () => {
  assert.throws(() => new SessionFsm({ initial: 'bogus' }));
});

test('happy-path run: idle -> streaming -> tool -> approval -> streaming -> idle', () => {
  const fsm = new SessionFsm();
  assert.equal(fsm.state, 'idle');
  assert.equal(fsm.transition('start'), true);
  assert.equal(fsm.state, 'streaming');
  assert.equal(fsm.transition('tool_start'), true);
  assert.equal(fsm.state, 'tool_running');
  assert.equal(fsm.transition('tool_finish'), true);
  assert.equal(fsm.state, 'streaming');
  assert.equal(fsm.transition('approval_needed'), true);
  assert.equal(fsm.state, 'awaiting_approval');
  assert.equal(fsm.transition('resolve_approval'), true);
  assert.equal(fsm.state, 'streaming');
  assert.equal(fsm.transition('finish'), true);
  assert.equal(fsm.state, 'idle');
});

test('question/compaction cycles restore streaming', () => {
  const fsm = new SessionFsm({ initial: 'streaming' });
  assert.equal(fsm.transition('question_needed'), true);
  assert.equal(fsm.state, 'awaiting_question');
  assert.equal(fsm.transition('resolve_question'), true);
  assert.equal(fsm.state, 'streaming');
  assert.equal(fsm.transition('compact_start'), true);
  assert.equal(fsm.state, 'compacting');
  assert.equal(fsm.transition('compact_done'), true);
  assert.equal(fsm.state, 'streaming');
});

test('terminal states only accept reset', () => {
  const fsm = new SessionFsm({ initial: 'streaming' });
  assert.equal(fsm.transition('cancel'), true);
  assert.equal(fsm.state, 'cancelled');
  assert.equal(fsm.isTerminal, true);
  // No further transitions out of cancelled except reset.
  assert.equal(fsm.transition('start'), false);
  assert.equal(fsm.transition('approval_needed'), false);
  assert.equal(fsm.transition('reset'), true);
  assert.equal(fsm.state, 'idle');

  const fsm2 = new SessionFsm({ initial: 'tool_running' });
  assert.equal(fsm2.transition('error'), true);
  assert.equal(fsm2.state, 'error');
  assert.equal(fsm2.transition('tool_finish'), false);
  assert.equal(fsm2.transition('reset'), true);
});

test('illegal transitions are rejected and do not move state', () => {
  const fsm = new SessionFsm();
  assert.equal(fsm.transition('finish'), false); // idle has no finish
  assert.equal(fsm.state, 'idle');
  assert.equal(fsm.transition('bogus_event'), false);
  assert.equal(fsm.state, 'idle');
});

test('can() reflects legal transitions for the current state', () => {
  const fsm = new SessionFsm();
  assert.equal(fsm.can('start'), true);
  assert.equal(fsm.can('cancel'), false);
  fsm.transition('start');
  assert.equal(fsm.can('tool_start'), true);
  assert.equal(fsm.can('cancel'), true);
});

test('onChange and subscribe listeners receive (state, prev, reason)', () => {
  const seen = [];
  const fsm = new SessionFsm({ onChange: (s, p, r) => seen.push(`on:${p}->${s}:${r}`) });
  const unsub = fsm.subscribe((s, p, r) => seen.push(`sub:${p}->${s}:${r}`));
  fsm.transition('start', 'user-submit');
  unsub();
  fsm.transition('cancel', 'stop');
  assert.deepEqual(seen, [
    'on:idle->streaming:user-submit',
    'sub:idle->streaming:user-submit',
    'on:streaming->cancelled:stop',
  ]);
});
