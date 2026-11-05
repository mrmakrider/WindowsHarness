import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { ToolRegistry } from '../server/tools/index.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-oc-'));

function cleanup() {
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

test('opencode tools are registered in CODE-mode schemas', () => {
  const reg = new ToolRegistry(tmp);
  const schemas = reg.getToolSchemas('CODE');
  const names = schemas.map(s => s.name);
  for (const required of ['opencode_check', 'opencode_run']) {
    assert.ok(names.includes(required), `expected tool '${required}' to be registered`);
  }
  const run = schemas.find(s => s.name === 'opencode_run');
  assert.equal(run.isRisky, true);
  assert.ok(run.parameters.required.includes('task'), 'opencode_run requires a task');
});

test('opencode_run requires a task', async () => {
  const reg = new ToolRegistry(tmp);
  const res = await reg.executeTool('opencode_run', {});
  assert.match(String(res.error), /task is required/);
});

test('opencode_check reports installation and version when present', async t => {
  t.after(cleanup);
  const reg = new ToolRegistry(tmp);
  const res = await reg.executeTool('opencode_check', {});
  assert.ok('installed' in res, 'response includes installed flag');
  if (res.installed) {
    assert.ok(res.path && fs.existsSync(res.path), 'path resolves to an existing executable');
    assert.ok(typeof res.version === 'string' && res.version.length > 0, 'version string reported');
  } else {
    assert.ok(res.error, 'explains why not installed');
  }
});
