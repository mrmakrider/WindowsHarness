import test from 'node:test';
import assert from 'node:assert/strict';
import { QuestionAutoContinue } from '../server/lib/questionAutoContinue.js';

test('QuestionAutoContinue.clean removes (Recommended) marker variants', () => {
  assert.equal(QuestionAutoContinue.clean('PostgreSQL (Recommended)'), 'PostgreSQL');
  assert.equal(QuestionAutoContinue.clean('SQLite [recommended]'), 'SQLite');
  assert.equal(QuestionAutoContinue.clean('(RECOMMENDED) Fast API'), 'Fast API');
  assert.equal(QuestionAutoContinue.clean('MongoDB'), 'MongoDB');
});

test('QuestionAutoContinue.resolve detects marked recommendation', () => {
  const options = ['MySQL', 'PostgreSQL (Recommended)', 'MongoDB'];
  const res = QuestionAutoContinue.resolve(options);
  assert.deepEqual(res.labels, ['MySQL', 'PostgreSQL', 'MongoDB']);
  assert.deepEqual(res.recommended, [1]);
  assert.equal(QuestionAutoContinue.formatAutoAnswer(res.labels, res.recommended), 'PostgreSQL');
});

test('QuestionAutoContinue.resolve respects namedHints matching text or 1-based number', () => {
  const options = ['Option Alpha', 'Option Beta', 'Option Gamma'];

  // By text
  const resText = QuestionAutoContinue.resolve(options, ['Option Beta']);
  assert.deepEqual(resText.recommended, [1]);

  // By 1-based number
  const resNum = QuestionAutoContinue.resolve(options, ['3']);
  assert.deepEqual(resNum.recommended, [2]);
});

test('QuestionAutoContinue.resolve falls back to option 0 if no recommendation is provided', () => {
  const options = ['First choice', 'Second choice'];
  const res = QuestionAutoContinue.resolve(options);
  assert.deepEqual(res.recommended, [0]);
  assert.equal(QuestionAutoContinue.formatAutoAnswer(res.labels, res.recommended), 'First choice');
});

test('QuestionAutoContinue.resolve handles multiSelect correctly', () => {
  const options = ['Item 1 (Recommended)', 'Item 2', 'Item 3 (Recommended)'];
  const single = QuestionAutoContinue.resolve(options, [], false);
  assert.deepEqual(single.recommended, [0]); // Single takes first

  const multi = QuestionAutoContinue.resolve(options, [], true);
  assert.deepEqual(multi.recommended, [0, 2]); // Multi takes both
  assert.equal(QuestionAutoContinue.formatAutoAnswer(multi.labels, multi.recommended), 'Item 1; Item 3');
});

test('QuestionAutoContinue.resolve handles empty options safely', () => {
  const res = QuestionAutoContinue.resolve([]);
  assert.deepEqual(res.labels, []);
  assert.deepEqual(res.recommended, []);
  assert.equal(QuestionAutoContinue.formatAutoAnswer([], []), '');
});

test('QuestionAutoContinue notice explains automated continuation', () => {
  const notice = QuestionAutoContinue.formatAutoContinueNotice('PostgreSQL');
  assert.ok(notice.includes('PostgreSQL'));
  assert.ok(notice.includes('did not answer within 5 minutes'));
  assert.ok(notice.includes("This was not the user's own choice"));
});

test('QuestionAutoContinue formatRemaining produces valid m:ss format', () => {
  const now = 100000;
  assert.equal(QuestionAutoContinue.formatRemaining(now + 65000, now), '1:05');
  assert.equal(QuestionAutoContinue.formatRemaining(now + 5000, now), '0:05');
  assert.equal(QuestionAutoContinue.formatRemaining(now - 1000, now), '0:00');
});
