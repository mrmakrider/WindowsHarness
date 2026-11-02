import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ToolRegistry } from '../server/tools/index.js';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execSync } from 'child_process';

function makeGitRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-git-'));
  execSync('git init -b main', { cwd: dir, stdio: 'ignore' });
  execSync('git config user.email test@example.com && git config user.name Test', { cwd: dir, stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, 'file.txt'), 'hello\n');
  execSync('git add -A && git commit -m init', { cwd: dir, stdio: 'ignore' });
  return dir;
}

function cleanup(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

test('git_branch list returns current main branch', async () => {
  const dir = makeGitRepo();
  try {
    const reg = new ToolRegistry(dir);
    const res = await reg.executeTool('git_branch', { action: 'list' });
    assert.ok(!res.error, `unexpected error: ${res.error}`);
    assert.match(res.output, /main/);
  } finally {
    cleanup(dir);
  }
});

test('git_branch create then delete round-trips', async () => {
  const dir = makeGitRepo();
  try {
    const reg = new ToolRegistry(dir);
    const create = await reg.executeTool('git_branch', { action: 'create', name: 'feature/test' });
    assert.equal(create.error, undefined);
    const list = await reg.executeTool('git_branch', { action: 'list' });
    assert.match(list.output, /feature\/test/);
    const del = await reg.executeTool('git_branch', { action: 'delete', name: 'feature/test' });
    assert.equal(del.error, undefined);
  } finally {
    cleanup(dir);
  }
});

test('git_branch create requires a name', async () => {
  const dir = makeGitRepo();
  try {
    const reg = new ToolRegistry(dir);
    const res = await reg.executeTool('git_branch', { action: 'create' });
    assert.match(String(res.error), /name is required/);
  } finally {
    cleanup(dir);
  }
});

test('git_checkout creates and switches to a new branch', async () => {
  const dir = makeGitRepo();
  try {
    const reg = new ToolRegistry(dir);
    const res = await reg.executeTool('git_checkout', { branch: 'dev-work', create: true });
    assert.equal(res.error, undefined);
    const status = await reg.executeTool('git_status', {});
    assert.match(status.output, /dev-work/);
  } finally {
    cleanup(dir);
  }
});

test('git_reset soft preserves working changes', async () => {
  const dir = makeGitRepo();
  try {
    fs.writeFileSync(path.join(dir, 'file.txt'), 'hello world\n');
    const reg = new ToolRegistry(dir);
    const res = await reg.executeTool('git_reset', { mode: 'soft' });
    assert.equal(res.error, undefined);
    assert.equal(fs.readFileSync(path.join(dir, 'file.txt'), 'utf-8'), 'hello world\n');
  } finally {
    cleanup(dir);
  }
});

test('git_stash save/list/pop round-trip', async () => {
  const dir = makeGitRepo();
  try {
    fs.writeFileSync(path.join(dir, 'file.txt'), 'stashed change\n');
    const reg = new ToolRegistry(dir);
    const save = await reg.executeTool('git_stash', { action: 'save', message: 'wip' });
    assert.equal(save.error, undefined);
    const list = await reg.executeTool('git_stash', { action: 'list' });
    assert.match(list.output, /wip/);
    const pop = await reg.executeTool('git_stash', { action: 'pop' });
    assert.equal(pop.error, undefined);
    assert.ok(fs.readFileSync(path.join(dir, 'file.txt'), 'utf-8').includes('stashed change'));
  } finally {
    cleanup(dir);
  }
});

test('new git tools are present in CODE-mode schemas', () => {
  const dir = makeGitRepo();
  try {
    const reg = new ToolRegistry(dir);
    const schemas = reg.getToolSchemas('CODE');
    const names = schemas.map(s => s.name);
    for (const required of ['git_branch', 'git_checkout', 'git_reset', 'git_stash']) {
      assert.ok(names.includes(required), `expected tool '${required}' to be registered`);
    }
    const reset = schemas.find(s => s.name === 'git_reset');
    assert.equal(reset.isRisky, true);
  } finally {
    cleanup(dir);
  }
});
