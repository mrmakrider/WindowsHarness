import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applySlashCommand } from '../server/agent/slashCommands.js';
import { steerConversation } from '../server/agent/conversation.js';

test('applySlashCommand rewrites known commands and sets mode overrides', () => {
  const t = applySlashCommand('/test');
  assert.ok(t && t.prompt.includes('run_tests') && t.mode === null);

  const r = applySlashCommand('/review my changes');
  assert.equal(r.mode, 'REVIEWER');
  assert.ok(r.prompt.includes('code review'));

  const p = applySlashCommand('/plan');
  assert.equal(p.mode, 'ARCHITECT');

  const rs = applySlashCommand('/research');
  assert.equal(rs.mode, 'RESEARCHER');
});

test('applySlashCommand returns null for non-commands and unknown commands', () => {
  assert.equal(applySlashCommand('just a normal prompt'), null);
  assert.equal(applySlashCommand(''), null);
  assert.equal(applySlashCommand('/totally-unknown'), null);
});

test('steerConversation routes auto image/video prompts', () => {
  const img = steerConversation('auto', 'generate an image of a red fox');
  assert.ok(img.includes("generate_image"));
  const vid = steerConversation('auto', 'create a clip of waves');
  assert.ok(vid.includes('generate_video'));
  assert.equal(steerConversation('auto', 'refactor the config loader'), 'refactor the config loader');
});

test('steerConversation honors explicit image/video types and skips slash prompts', () => {
  assert.ok(steerConversation('image', 'anything').includes('generate_image'));
  assert.ok(steerConversation('video', 'anything').includes('generate_video'));
  assert.equal(steerConversation('auto', '/help'), '/help');
});
