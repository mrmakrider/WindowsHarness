import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

import {
  PluginAdapter,
  sanitizeName,
  convertMcpText,
  convertMcpServer,
  isNativePlugin,
} from '../server/lib/pluginAdapter.js';

test('PluginAdapter: sanitizeName cleans and bounds identifiers', () => {
  assert.equal(sanitizeName('My Awesome Plugin!'), 'my-awesome-plugin');
  assert.equal(sanitizeName('@org/awesome-plugin'), 'awesome-plugin');
  assert.equal(sanitizeName('---leading-trailing---'), 'leading-trailing');
  assert.equal(sanitizeName('', 'fallback-plugin'), 'fallback-plugin');
  assert.ok(sanitizeName('a'.repeat(100)).length <= 64);
});

test('PluginAdapter: convertMcpText and convertMcpServer rewrite variables and execution runners', () => {
  assert.equal(convertMcpText('${API_KEY}'), '{env:API_KEY}');
  assert.equal(convertMcpText('$GITHUB_TOKEN'), '{env:GITHUB_TOKEN}');
  assert.equal(convertMcpText('${CLAUDE_PLUGIN_ROOT}/bin/server.js'), '{plugin:root}/bin/server.js');
  assert.equal(convertMcpText('${extensionPath}/dist/index.js'), '{plugin:root}/dist/index.js');

  // bunx rewrite
  const bunxSrv = convertMcpServer({ command: 'bunx', args: ['@modelcontextprotocol/server-postgres'] });
  assert.equal(bunxSrv.command, 'npx');
  assert.deepEqual(bunxSrv.args, ['-y', '@modelcontextprotocol/server-postgres']);

  // pnpm dlx rewrite
  const pnpmSrv = convertMcpServer({ command: 'pnpm', args: ['dlx', 'server-git'] });
  assert.equal(pnpmSrv.command, 'npx');
  assert.deepEqual(pnpmSrv.args, ['-y', 'server-git']);

  // url normalization
  const urlSrv = convertMcpServer({ url: 'http://localhost:3000/sse', transport: 'sse' });
  assert.equal(urlSrv.type, 'sse');
  assert.equal(urlSrv.url, 'http://localhost:3000/sse');
});

test('PluginAdapter.adapt: adapts Claude Code plugin layout into canonical plugin.json', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-claude-test-'));
  try {
    const claudeDir = path.join(tmpDir, '.claude-plugin');
    fs.mkdirSync(claudeDir, { recursive: true });

    fs.writeFileSync(
      path.join(claudeDir, 'plugin.json'),
      JSON.stringify({
        name: 'claude-sample-tool',
        version: '1.2.3',
        description: 'Claude Code sample plugin with commands and mcp',
        author: 'Claude Dev',
        mcpServers: {
          gitServer: {
            command: 'bunx @modelcontextprotocol/server-git',
            env: { GITHUB_TOKEN: '${GITHUB_TOKEN}' },
          },
        },
      }),
    );

    // Create a command
    const cmdDir = path.join(tmpDir, 'commands');
    fs.mkdirSync(cmdDir, { recursive: true });
    fs.writeFileSync(
      path.join(cmdDir, 'review.md'),
      `---
description: "Review pull request diff"
argument-hint: "<pr-number>"
---
Please review pull request $ARGUMENTS and report issues.`,
    );

    const result = PluginAdapter.adapt(tmpDir);
    assert.equal(result.format, 'Claude Code plugin');
    assert.equal(result.manifest.name, 'claude-sample-tool');
    assert.equal(result.manifest.version, '1.2.3');

    // Check that command became a generated skill
    assert.ok(result.manifest.skills.length > 0);
    const generatedCmdSkill = path.join(tmpDir, '.harness', 'commands', 'review', 'SKILL.md');
    assert.ok(fs.existsSync(generatedCmdSkill));
    const skillContent = fs.readFileSync(generatedCmdSkill, 'utf-8');
    assert.ok(skillContent.includes('This skill is the /review command'));
    assert.ok(skillContent.includes('Please review pull request $ARGUMENTS'));

    // Check MCP server conversion
    assert.ok(result.manifest.mcp['git-server'] || result.manifest.mcp['gitserver']);
    const srv = result.manifest.mcp['git-server'] || result.manifest.mcp['gitserver'];
    assert.equal(srv.command, 'npx');
    assert.equal(srv.args[0], '-y');
    assert.equal(srv.env.GITHUB_TOKEN, '{env:GITHUB_TOKEN}');

    // Canonical plugin.json written
    assert.ok(fs.existsSync(path.join(tmpDir, 'plugin.json')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('PluginAdapter.adapt: adapts Gemini CLI extension', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-gemini-test-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'gemini-extension.json'),
      JSON.stringify({
        name: 'gemini-helper',
        version: '2.0.0',
        description: 'Gemini CLI extension',
        contextFileName: ['GEMINI.md'],
        mcpServers: {
          localServer: {
            command: 'node',
            args: ['server.js'],
          },
        },
      }),
    );
    fs.writeFileSync(path.join(tmpDir, 'GEMINI.md'), '# Gemini instructions\nAlways check tests.');

    const result = PluginAdapter.adapt(tmpDir);
    assert.equal(result.format, 'Gemini CLI extension');
    assert.equal(result.manifest.name, 'gemini-helper');
    assert.deepEqual(result.manifest.instructions, ['GEMINI.md']);
    assert.ok(result.manifest.mcp['localserver'] || result.manifest.mcp['local-server']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('PluginAdapter.adapt: adapts npm MCP package', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-npm-mcp-test-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'package.json'),
      JSON.stringify({
        name: '@modelcontextprotocol/server-filesystem',
        version: '1.0.5',
        description: 'MCP filesystem server',
        bin: { 'mcp-fs': 'dist/index.js' },
        dependencies: {
          '@modelcontextprotocol/sdk': '^1.0.0',
        },
      }),
    );

    const result = PluginAdapter.adapt(tmpDir);
    assert.equal(result.format, 'npm MCP server');
    const srvKey = Object.keys(result.manifest.mcp)[0];
    assert.ok(srvKey);
    const srv = result.manifest.mcp[srvKey];
    assert.equal(srv.command, 'npx');
    assert.deepEqual(srv.args, ['-y', '@modelcontextprotocol/server-filesystem@1.0.5']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('PluginAdapter.adapt: unwraps single-directory archive envelopes', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-envelope-test-'));
  try {
    const envelope = path.join(tmpDir, 'my-repo-main');
    fs.mkdirSync(envelope, { recursive: true });
    fs.writeFileSync(
      path.join(envelope, 'plugin.json'),
      JSON.stringify({
        name: 'native-test',
        version: '1.0.0',
        skills: ['skills'],
      }),
    );
    const skillsDir = path.join(envelope, 'skills', 'my-skill');
    fs.mkdirSync(skillsDir, { recursive: true });
    fs.writeFileSync(path.join(skillsDir, 'SKILL.md'), '---\nname: my-skill\ndescription: "Skill"\n---\nHello');

    const result = PluginAdapter.adapt(tmpDir);
    assert.equal(result.root, envelope);
    assert.equal(result.manifest.name, 'native-test');
    assert.equal(isNativePlugin(result.manifest), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
