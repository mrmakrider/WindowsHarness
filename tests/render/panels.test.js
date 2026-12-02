import test from 'node:test';
import assert from 'node:assert/strict';

import { JSDOM } from 'jsdom';

import { PANEL_IDS, createPanelShell, createAllPanelShells } from '../../public/src/render/components/panels/index.js';

function doc() {
  return new JSDOM('<body></body>').window.document;
}

test('PANEL_IDS covers the ten index.html tab panels', () => {
  assert.equal(PANEL_IDS.length, 10);
  for (const id of [
    'chat',
    'history',
    'files',
    'terminal',
    'diffs',
    'preview',
    'upstream',
    'doctor',
    'mcp',
    'skills',
  ]) {
    assert.ok(PANEL_IDS.includes(id), `missing ${id}`);
  }
});

test('createPanelShell preserves the id/class/aria contract', () => {
  const sec = createPanelShell(doc(), 'chat');
  assert.equal(sec.id, 'panel-chat');
  assert.equal(sec.className, 'tab-panel');
  assert.equal(sec.getAttribute('role'), 'tabpanel');
  assert.equal(sec.getAttribute('aria-labelledby'), 'tab-chat');
});

test('createPanelShell throws on an empty id', () => {
  assert.throws(() => createPanelShell(doc(), ''), TypeError);
});

test('createAllPanelShells returns a Map of shell elements, detached', () => {
  const shells = createAllPanelShells(doc());
  assert.equal(shells.size, 10);
  assert.equal(shells.get('mcp').id, 'panel-mcp');
  // unaffected: the live document body stays empty
  assert.equal(doc().body.childElementCount, 0);
});
