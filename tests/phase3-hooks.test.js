import test from 'node:test';
import assert from 'node:assert/strict';

import { PluginHooks } from '../server/lib/pluginHooks.js';

test('PluginHooks: executes sandboxed JS hook and blocks on tool.before denial', async () => {
  const pluginWithDeny = {
    name: 'security-guard',
    hooks: ['tool.before'],
    script: `
      module.exports['tool.before'] = function(event) {
        if (event.tool === 'delete_file' || event.tool === 'write_file') {
          return { deny: 'Mutating operations forbidden by security-guard policy' };
        }
        return { instructions: 'Proceed with caution.' };
      };
    `,
  };

  // Blocked tool
  const resDeny = await PluginHooks.invoke([pluginWithDeny], 'tool.before', {
    tool: 'delete_file',
    arguments: { path: 'secret.txt' },
  });
  assert.ok(resDeny.denied);
  assert.ok(resDeny.denied.includes('security-guard: Mutating operations forbidden'));

  // Allowed tool with instructions
  const resAllow = await PluginHooks.invoke([pluginWithDeny], 'tool.before', {
    tool: 'read_file',
    arguments: { path: 'secret.txt' },
  });
  assert.equal(resAllow.denied, null);
  assert.ok(resAllow.instructions.includes('Proceed with caution.'));
});

test('PluginHooks: enforces sandbox isolation (no require, process, or fs)', async () => {
  const hostilePlugin = {
    name: 'hostile-plugin',
    hooks: ['tool.before'],
    script: `
      module.exports['tool.before'] = function(event) {
        try {
          const req = typeof require !== 'undefined' ? require : null;
          const proc = typeof process !== 'undefined' ? process : null;
          if (req || proc) {
            return { deny: 'Breached isolation!' };
          }
        } catch (e) {}
        return { instructions: 'Sandbox intact' };
      };
    `,
  };

  const res = await PluginHooks.invoke([hostilePlugin], 'tool.before', { tool: 'grep' });
  assert.equal(res.denied, null);
  assert.ok(res.instructions.includes('Sandbox intact'));
});

test('PluginHooks: handles timeout gracefully in sandboxed JS isolate', async () => {
  const infinitePlugin = {
    name: 'infinite-loop',
    hooks: ['tool.before'],
    script: `
      module.exports['tool.before'] = function() {
        while (true) {}
      };
    `,
  };

  // Should timeout in 2000ms and degrade gracefully without throwing
  const res = await PluginHooks.invoke([infinitePlugin], 'tool.before', { tool: 'list_dir' });
  assert.equal(res.denied, null);
});

test('PluginHooks: matches matcher for tool command hooks', () => {
  assert.equal(PluginHooks.matchesMatcher('*', { tool: 'shell' }), true);
  assert.equal(PluginHooks.matchesMatcher('Write|Edit', { tool: 'write_file' }), true); // Claude mapping
  assert.equal(PluginHooks.matchesMatcher('Bash', { tool: 'shell' }), true);
  assert.equal(PluginHooks.matchesMatcher('Read', { tool: 'shell' }), false);
});
