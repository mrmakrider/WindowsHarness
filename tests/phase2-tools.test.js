import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

import { readVisualGuide } from '../server/lib/visualGuide.js';
import { toolOutputStore, ToolOutputStore } from '../server/lib/toolOutputStore.js';
import { loadHarnessConfig } from '../server/lib/harnessConfig.js';
import { ToolRegistry } from '../server/tools/index.js';

test('visualGuide: returns basics by default and handles module selection', () => {
  const basicsOnly = readVisualGuide([]);
  assert.ok(basicsOnly.includes('## Basics'));
  assert.ok(basicsOnly.includes('FENCES. Write the markup directly'));
  assert.ok(basicsOnly.includes('--background --foreground --muted'));

  const multi = readVisualGuide(['diagram', 'chart']);
  assert.ok(multi.includes('## Basics'));
  assert.ok(multi.includes('## Diagram'));
  assert.ok(multi.includes('## Chart'));
  assert.ok(multi.includes('Use harness-svg for static diagrams'));

  // Comma-separated string support
  const fromString = readVisualGuide('mockup, art');
  assert.ok(fromString.includes('## Mockup'));
  assert.ok(fromString.includes('## Art'));

  // Unknown module throws descriptive error
  assert.throws(() => readVisualGuide(['nonexistent_module']), /Unknown module: nonexistent_module/);
});

test('toolOutputStore: stores, retrieves, pages, and truncates outputs', () => {
  const store = new ToolOutputStore(10);
  const sample = 'A'.repeat(500) + 'B'.repeat(500);

  store.set('call_abc', sample, 'session_1');
  assert.equal(store.get('call_abc', 'session_1'), sample);
  assert.equal(store.get('call_abc'), sample); // cross-lookup fallback

  // Paging page 1
  const paged1 = store.page(sample, 1, 200);
  assert.ok(paged1.startsWith('A'.repeat(200)));
  assert.ok(paged1.includes('[showing chars 1..200 of 1000; next offset=201]'));

  // Paging page 2
  const paged2 = store.page(sample, 201, 200);
  assert.ok(paged2.includes('[showing chars 201..400 of 1000; next offset=401]'));

  // Offset beyond end
  const beyond = store.page(sample, 1500, 200);
  assert.equal(beyond, '[offset 1500 is beyond end of output: 1000 chars]');

  // Validation
  assert.throws(() => store.page(sample, 0, 100), /offset must be greater than 0/);
  assert.throws(() => store.page(sample, 1, 0), /limit must be between 1 and 12000/);
  assert.throws(() => store.page(sample, 1, 15000), /limit must be between 1 and 12000/);

  // Truncation helper (ContextHygiene recovery hint)
  const hugeText = 'X'.repeat(20000);
  const truncated = store.truncateForModel(hugeText, 12000, 'call_huge');
  assert.ok(truncated.length < 13000);
  assert.ok(
    truncated.includes(
      '[truncated 8000 chars of tool output. Use read_tool_output with tool_call_id="call_huge" and offset/limit to retrieve omitted text.]',
    ),
  );
});

test('harnessConfig: parses and normalizes references array', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-cfg-test-'));
  try {
    const configContent = {
      name: 'Test Project',
      references: ['docs/readme.md', { path: 'docs/architecture.md', title: 'System Architecture' }],
    };
    fs.writeFileSync(path.join(tmpDir, 'harness.json'), JSON.stringify(configContent, null, 2));

    const cfg = loadHarnessConfig(tmpDir);
    assert.equal(cfg.hasConfig, true);
    assert.equal(cfg.references.length, 2);
    assert.deepEqual(cfg.references[0], { path: 'docs/readme.md', title: 'readme.md' });
    assert.deepEqual(cfg.references[1], { path: 'docs/architecture.md', title: 'System Architecture', glob: false });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('toolRegistry: executes visual_guide, read_tool_output, and reference_read', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-tools-test-'));
  try {
    const docsDir = path.join(tmpDir, 'docs');
    fs.mkdirSync(docsDir, { recursive: true });
    fs.writeFileSync(path.join(docsDir, 'guide.md'), 'Guide content for testing references.');
    fs.writeFileSync(
      path.join(tmpDir, 'harness.json'),
      JSON.stringify({
        references: [{ path: 'docs/guide.md', title: 'Developer Guide' }],
      }),
    );

    const registry = new ToolRegistry(tmpDir);

    // 1. visual_guide tool
    const vgRes = await registry.executeTool('visual_guide', { modules: ['diagram'] });
    assert.equal(vgRes.success, true);
    assert.ok(vgRes.content.includes('## Basics'));
    assert.ok(vgRes.content.includes('## Diagram'));

    // 2. read_tool_output tool
    toolOutputStore.set('test_call_99', 'Hello tool output store! Line 2 here.', 'sess_test');
    const readOutRes = await registry.executeTool(
      'read_tool_output',
      { tool_call_id: 'test_call_99', offset: 1, limit: 10 },
      { sessionId: 'sess_test' },
    );
    assert.equal(readOutRes.success, true);
    assert.ok(readOutRes.content.startsWith('Hello tool'));
    assert.ok(readOutRes.content.includes('[showing chars 1..10 of 37; next offset=11]'));

    // Missing tool_call_id
    const missingCall = await registry.executeTool('read_tool_output', { tool_call_id: 'nonexistent' });
    assert.ok(missingCall.error);

    // 3. reference_read tool
    const refRes = await registry.executeTool('reference_read', { name: '1' });
    assert.equal(refRes.success, true);
    assert.ok(refRes.content.includes('# Developer Guide (docs/guide.md)'));
    assert.ok(refRes.content.includes('Guide content for testing references.'));

    // reference_read by title/path
    const refByTitle = await registry.executeTool('reference_read', { name: 'Developer Guide' });
    assert.equal(refByTitle.success, true);
    assert.ok(refByTitle.content.includes('# Developer Guide (docs/guide.md)'));

    // reference_read out of bounds
    const outOfBounds = await registry.executeTool('reference_read', { name: '99' });
    assert.ok(outOfBounds.error.includes('Choose a reference number from 1 to 1'));

    // 4. Schema availability in various modes
    for (const mode of ['ARCHITECT', 'ASK', 'DEBUG', 'REVIEWER', 'RESEARCHER', 'CODE']) {
      const schemas = registry.getToolSchemas(mode);
      const names = new Set(schemas.map(s => s.name));
      assert.ok(names.has('visual_guide'), `visual_guide missing in ${mode}`);
      assert.ok(names.has('read_tool_output'), `read_tool_output missing in ${mode}`);
      assert.ok(names.has('reference_read'), `reference_read missing in ${mode}`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
