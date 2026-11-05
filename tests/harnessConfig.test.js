import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadHarnessConfig, parseJsonc } from '../server/lib/harnessConfig.js';

test('parseJsonc strips comments', () => {
  const cfg = parseJsonc('{\n  // a comment\n  "a": 1 /* block */\n}');
  assert.deepEqual(cfg, { a: 1 });
});

test('loadHarnessConfig resolves env/file refs and redacts secrets', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hcfg-'));
  try {
    process.env.HCFG_TEST_VAR = 'resolved-value';
    fs.writeFileSync(
      path.join(dir, 'harness.jsonc'),
      `{
        // workspace instructions
        "instructions": "Follow the repo conventions",
        "mcpServers": {
          "demo": {
            "command": "node",
            "args": ["x.js"],
            "env": {
              "THING": "{env:HCFG_TEST_VAR}",
              "SECRET": "{secret:github_token}",
              "FILE": "{file:notes.txt}"
            }
          }
        }
      }`,
    );
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'file-contents');

    const res = loadHarnessConfig(dir);
    assert.equal(res.hasConfig, true);
    assert.equal(res.configPath, 'harness.jsonc');
    assert.equal(res.instructions, 'Follow the repo conventions');
    assert.equal(res.mcpServers.demo.env.THING, 'resolved-value');
    assert.equal(res.mcpServers.demo.env.SECRET, '<(secret: redacted)>');
    assert.equal(res.mcpServers.demo.env.FILE, 'file-contents');
  } finally {
    delete process.env.HCFG_TEST_VAR;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
