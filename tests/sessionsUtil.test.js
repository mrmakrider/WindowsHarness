import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterSessions, paginateSessions, bulkDeleteSessions } from '../server/lib/sessionsUtil.js';

const fixture = () => [
  {
    id: 's1',
    title: 'Project Bootstrap',
    workspace: 'C:/ws/proj',
    messages: [{ role: 'user', content: 'help me set up' }],
  },
  {
    id: 's2',
    title: 'Bug hunt',
    workspace: 'C:/ws/other',
    messages: [{ role: 'assistant', content: 'look at stack trace' }],
  },
  { id: 's3', title: 'Notes', workspace: 'C:/ws/proj', messages: [] },
];

test('filterSessions matches title/workspace/messages case-insensitively', () => {
  const s = fixture();
  assert.equal(filterSessions(s, 'bootstrap').length, 1);
  assert.equal(filterSessions(s, 'PROJ').length, 2); // workspace match for s1 & s3
  assert.equal(filterSessions(s, 'stack trace').length, 1);
  assert.equal(filterSessions(s, '').length, 3);
  assert.equal(filterSessions(s, 'ZZZ').length, 0);
});

test('paginateSessions slices and reports totals', () => {
  const s = fixture();
  const p0 = paginateSessions(s, 0, 2);
  assert.deepEqual(
    p0.sessions.map(x => x.id),
    ['s1', 's2'],
  );
  assert.equal(p0.total, 3);
  assert.equal(p0.limit, 2);
  assert.equal(p0.offset, 0);

  const p1 = paginateSessions(s, 2, 2);
  assert.deepEqual(
    p1.sessions.map(x => x.id),
    ['s3'],
  );

  const all = paginateSessions(s);
  assert.equal(all.sessions.length, 3);
  assert.equal(all.limit, 3);
});

test('bulkDeleteSessions removes only given ids', () => {
  const s = fixture();
  const r = bulkDeleteSessions(s, ['s1', 's3']);
  assert.equal(r.deleted, 2);
  assert.equal(r.remaining, 1);
  assert.deepEqual(
    r.sessions.map(x => x.id),
    ['s2'],
  );

  const none = bulkDeleteSessions(s, []);
  assert.equal(none.deleted, 0);
  assert.equal(none.remaining, 3);
});
