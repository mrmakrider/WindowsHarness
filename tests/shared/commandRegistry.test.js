import test from 'node:test';
import assert from 'node:assert/strict';

import { createCommandRegistry, createSubsequenceScore } from '../../public/src/shared/commandRegistry.js';

function sampleRegistry() {
  const reg = createCommandRegistry();
  reg.register({
    id: 'chat.new',
    title: 'New Chat',
    keywords: ['new', 'conversation'],
    category: 'chat',
    handler: () => ({ goto: 'chat' }),
  });
  reg.register({
    id: 'nav.files',
    title: 'Open Files',
    keywords: ['files', 'editor'],
    category: 'nav',
    handler: () => ({ goto: 'files' }),
  });
  reg.register({
    id: 'settings.provider',
    title: 'Provider Settings',
    keywords: ['settings', 'llm'],
    category: 'settings',
    handler: () => ({ goto: 'settings/provider' }),
  });
  reg.register({ id: 'sys.clear', title: 'Clear History', category: 'system', handler: () => ({ cleared: true }) });
  return reg;
}

test('register requires a string id', () => {
  const reg = createCommandRegistry();
  assert.throws(() => reg.register({ title: 'no id' }), TypeError);
});

test('search matches by title/id/keywords and ranks by fuzzy score', () => {
  const reg = sampleRegistry();
  const all = reg.search('');
  assert.equal(all.length, 4);

  const files = reg.search('files');
  assert.equal(files.length, 1);
  assert.equal(files[0].id, 'nav.files');

  const settings = reg.search('provider');
  assert.equal(settings.length >= 1, true);
  assert.equal(settings[0].id, 'settings.provider');

  // partial/misspelled subsequence still matches ranked above non-matches
  const chat = reg.search('nw chat');
  assert.ok(chat.some(c => c.id === 'chat.new'));
  assert.equal(reg.search('zzznope').length, 0);
});

test('search with no query returns all sorted by title', () => {
  const titles = sampleRegistry()
    .search('')
    .map(c => c.title);
  assert.deepEqual(titles, ['Clear History', 'New Chat', 'Open Files', 'Provider Settings']);
});

test('execute dispatches handler and safely handles unknowns', () => {
  const reg = sampleRegistry();
  const r = reg.execute('chat.new', {});
  assert.equal(r.ok, true);
  assert.deepEqual(r.result, { goto: 'chat' });

  const missing = reg.execute('nope', {});
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, 'unknown-command');

  reg.register({
    id: 'throws',
    title: 'T',
    handler: () => {
      throw new Error('boom');
    },
  });
  const bad = reg.execute('throws', {});
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'handler-error');
});

test('createSubsequenceScore rewards consecutive matches', () => {
  const sc = createSubsequenceScore('ab');
  // 'ab' adjacent in "zzab" (+1 then +2) beats gapped "q a x b" (+1 then +1).
  assert.ok(sc('zzab') > sc('q a x b'));
  assert.ok(sc('q a x b') > 0);
  assert.ok(sc('zzyy') < 0); // no subsequence match
});
