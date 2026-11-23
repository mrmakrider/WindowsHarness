import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildSystemPrompt } from '../server/agent/systemPromptBuilder.js';

function stubConfigManager(overrides = {}) {
  return {
    getSettings: () => ({ allowSubagents: true, ...overrides }),
    get: () => null,
  };
}

test('buildSystemPrompt returns a full prompt with mode + sandbox markers', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-spb-'));
  const prompt = buildSystemPrompt({
    workspaceRoot: dir,
    agentMode: 'CODE',
    permissionMode: 'SANDBOXED',
    configManager: stubConfigManager(),
  });
  assert.equal(typeof prompt, 'string');
  assert.ok(prompt.length > 500);
  assert.ok(prompt.includes('MANDATORY RESPONSE FORMAT INSTRUCTIONS'));
  assert.ok(prompt.includes('SANDBOX MODE'));
  assert.ok(!prompt.includes('FULL ACCESS MODE'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('buildSystemPrompt reflects ARCHITECT persona and full access', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-spb-'));
  const prompt = buildSystemPrompt({
    workspaceRoot: dir,
    agentMode: 'PLAN', // normalizes to ARCHITECT
    permissionMode: 'FULL_ACCESS',
    configManager: stubConfigManager(),
  });
  assert.ok(prompt.includes('ARCHITECT'));
  assert.ok(prompt.includes('FULL ACCESS MODE'));
  assert.ok(!prompt.includes('SANDBOX MODE'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('buildSystemPrompt injects AGENTS.md rules when present', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-spb-'));
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), 'CUSTOM PROJECT RULE 42');
  const prompt = buildSystemPrompt({
    workspaceRoot: dir,
    agentMode: 'CODE',
    permissionMode: 'SANDBOXED',
    configManager: stubConfigManager(),
  });
  assert.ok(prompt.includes('CUSTOM PROJECT RULE 42'));
  fs.rmSync(dir, { recursive: true, force: true });
});
