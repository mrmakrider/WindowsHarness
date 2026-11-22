import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ToolRegistry } from '../server/tools/index.js';
import fs from 'fs';
import os from 'os';
import path from 'path';

test('resolvePath joins relative path against workspace root', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-sandbox-'));
  const reg = new ToolRegistry(dir);
  const resolved = reg.resolvePath('src/index.js');
  assert.equal(resolved, path.join(dir, 'src', 'index.js'));
});

test('resolvePath passes through absolute paths', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-sandbox-'));
  const reg = new ToolRegistry(dir);
  const abs = path.join(os.tmpdir(), 'elsewhere.txt');
  assert.equal(reg.resolvePath(abs), abs);
});

test('assertInsideWorkspace accepts files inside the workspace', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-sandbox-'));
  const reg = new ToolRegistry(dir);
  const inside = path.join(dir, 'sub', 'file.txt');
  assert.doesNotThrow(() => reg.assertInsideWorkspace(inside, false));
});

test('assertInsideWorkspace rejects paths outside the workspace', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-sandbox-'));
  const reg = new ToolRegistry(dir);
  const outside = path.join(os.tmpdir(), 'other', 'file.txt');
  assert.throws(() => reg.assertInsideWorkspace(outside, false), /Access denied/);
});

test('assertInsideWorkspace allows outside paths when fullAccess is enabled', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-sandbox-'));
  const reg = new ToolRegistry(dir);
  const outside = path.join(os.tmpdir(), 'other', 'file.txt');
  assert.doesNotThrow(() => reg.assertInsideWorkspace(outside, true));
});

test('getToolSchemas returns the expected tools', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-sandbox-'));
  const reg = new ToolRegistry(dir);
  const schemas = reg.getToolSchemas('ACT');
  const names = schemas.map(s => s.name);
  for (const required of ['read_file', 'write_file', 'shell', 'git_status', 'browser_navigate', 'run_tests']) {
    assert.ok(names.includes(required), `expected tool '${required}' to be registered`);
  }
  for (const b of [
    'browser_readability',
    'browser_set_proxy',
    'browser_rotate_proxy',
    'browser_detect_captcha',
    'browser_solve_captcha',
  ]) {
    assert.ok(names.includes(b), `expected browser tool '${b}' to be registered`);
  }
});
