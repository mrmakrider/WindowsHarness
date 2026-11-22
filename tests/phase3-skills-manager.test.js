import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { SkillsManager } from '../server/skills/index.js';
import { ToolRegistry } from '../server/tools/index.js';
import { AgentEngine } from '../server/agentEngine.js';
import { ConfigManager } from '../server/config.js';

test('Phase 3 - SkillsManager: disabled skills state & config persistence', () => {
  const fakeConfig = {
    settings: { disabledSkills: ['security-audit'] },
    get(key) {
      return this.settings[key];
    },
    set(key, val) {
      this.settings[key] = val;
    },
  };

  const sm = new SkillsManager();
  sm.bindConfig(fakeConfig);

  assert.equal(sm.isSkillEnabled('security-audit'), false);
  assert.equal(sm.isSkillEnabled('tdd-workflow'), true);

  // Toggle
  const nowEnabled = sm.toggleSkill('security-audit');
  assert.equal(nowEnabled, true);
  assert.equal(sm.isSkillEnabled('security-audit'), true);
  assert.ok(!fakeConfig.settings.disabledSkills.includes('security-audit'));

  // Disable again
  sm.setSkillEnabled('tdd-workflow', false);
  assert.equal(sm.isSkillEnabled('tdd-workflow'), false);
  assert.ok(fakeConfig.settings.disabledSkills.includes('tdd-workflow'));

  const enabled = sm.getEnabledSkills();
  assert.ok(!enabled.some(s => s.id === 'tdd-workflow'));
  assert.ok(enabled.some(s => s.id === 'security-audit'));
});

test('Phase 3 - SkillsManager: viewSkill, path traversal guards & support files', () => {
  const sm = new SkillsManager();
  sm.disabledSkills.clear();

  // 1. View built-in skill
  const tdd = sm.viewSkill('tdd-workflow');
  assert.equal(tdd.id, 'tdd-workflow');
  assert.equal(tdd.source, 'bundled');
  assert.ok(tdd.content.includes('# Test-Driven Development (TDD)'));

  // 2. Traversal in name rejected
  assert.throws(() => sm.viewSkill('../secret'), /Invalid skill name/);
  assert.throws(() => sm.viewSkill('folder/name'), /Invalid skill name/);

  // 3. Disabled skill rejects view
  sm.setSkillEnabled('tdd-workflow', false);
  assert.throws(() => sm.viewSkill('tdd-workflow'), /currently disabled in Settings/);
  sm.setSkillEnabled('tdd-workflow', true);

  // 4. Create temporary skill with support directory
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-skill-test-'));
  try {
    const skillDir = path.join(tmpDir, '.harness', 'skills', 'custom-demo');
    const refDir = path.join(skillDir, 'references');
    fs.mkdirSync(refDir, { recursive: true });

    const skillMd = `---
name: custom-demo
description: Demo skill with support files
category: testing
---

# Custom Demo

Follow instructions.
`;
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), skillMd, 'utf-8');
    fs.writeFileSync(path.join(refDir, 'guide.md'), '# Support Guide\nDetails here.', 'utf-8');

    sm.setWorkspace(tmpDir);
    const viewed = sm.viewSkill('custom-demo');
    assert.equal(viewed.id, 'custom-demo');
    assert.equal(viewed.source, 'this workspace');
    assert.ok(viewed.linkedFiles.includes('references/guide.md'));

    // View supporting file
    const supportView = sm.viewSkill('custom-demo', 'references/guide.md');
    assert.equal(supportView.filePath, 'references/guide.md');
    assert.ok(supportView.content.includes('# Support Guide'));

    // Traversal in file_path rejected
    assert.throws(() => sm.viewSkill('custom-demo', '../outside.txt'), /Invalid file_path traversal/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 3 - SkillsManager: saveUserSkill and patchUserSkill with Copy on Edit', () => {
  const tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-save-test-'));
  const sm = new SkillsManager(tmpWorkspace);
  sm.disabledSkills.clear();

  try {
    // 1. Enforces 20,000 char limit
    const hugeContent = '---\nname: huge\ndescription: huge\n---\n' + 'A'.repeat(21000);
    assert.throws(() => sm.saveUserSkill(hugeContent), /exceeds maximum limit of 20,000/);

    // 2. Enforces valid name identifier
    const badName = '---\nname: INVALID NAME WITH SPACES!\ndescription: test\n---\n# Body\n';
    assert.throws(() => sm.saveUserSkill(badName), /Invalid skill identifier/);

    // 3. Save workspace skill
    const validContent = `---
name: my-custom-ci
description: Automated CI pipeline runner
category: devops
---

# My Custom CI

Run lint and tests before committing.
`;
    const saved = sm.saveUserSkill(validContent, 'workspace');
    assert.equal(saved.id, 'my-custom-ci');
    assert.equal(saved.origin, 'WORKSPACE');
    assert.ok(fs.existsSync(saved.filePath));

    // 4. Patch user/workspace skill
    const patchMsg = sm.patchUserSkill('my-custom-ci', 'before committing', 'prior to push');
    assert.ok(patchMsg.includes("Patched skill 'my-custom-ci' successfully"));

    const patchedView = sm.viewSkill('my-custom-ci');
    assert.ok(patchedView.content.includes('prior to push'));

    // 5. Copy on Edit when patching a built-in skill
    const copyPatchMsg = sm.patchUserSkill('git-power', 'conventional commit specs', 'strict angular specs');
    assert.ok(copyPatchMsg.includes('successfully'));

    // Verify git-power has now been copied into custom user skills
    const patchedGit = sm.getSkill('git-power');
    assert.equal(patchedGit.source, 'custom');
    assert.ok(patchedGit.rawMarkdown.includes('strict angular specs'));

    // 6. Delete custom skill
    const delRes = sm.deleteCustomSkill('my-custom-ci');
    assert.equal(delRes.success, true);
    assert.equal(sm.getSkill('my-custom-ci'), null);

    // Cannot delete built-in skill
    const smClean = new SkillsManager();
    assert.throws(() => smClean.deleteCustomSkill('tdd-workflow'), /Cannot delete built-in skill/);
  } finally {
    fs.rmSync(tmpWorkspace, { recursive: true, force: true });
    // Cleanup any patched user skill
    try {
      sm.deleteCustomSkill('git-power');
    } catch (e) {}
  }
});

test('Phase 3 - ToolRegistry: executes skill_view, skills_list, and skill_manage', async () => {
  const tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-tool-skills-'));
  const registry = new ToolRegistry(tmpWorkspace);

  try {
    // 1. skills_list
    const listRes = await registry.executeTool('skills_list', { category: 'testing' });
    assert.equal(listRes.success, true);
    assert.ok(listRes.content.includes('tdd-workflow (bundled):'));

    // 2. skill_view
    const viewRes = await registry.executeTool('skill_view', { name: 'tdd-workflow' });
    assert.equal(viewRes.success, true);
    assert.ok(viewRes.content.includes('# Test-Driven Development (TDD)  (bundled)'));

    // 3. skill_manage: create
    const skillMd = `---
name: docker-expert
description: Docker container management
category: devops
---

# Docker Expert
Deploy and optimize containers.
`;
    const createRes = await registry.executeTool('skill_manage', { action: 'create', content: skillMd });
    assert.equal(createRes.success, true);
    assert.ok(createRes.message.includes("Created user skill 'docker-expert'"));

    // 4. skill_manage: patch
    const patchRes = await registry.executeTool('skill_manage', {
      action: 'patch',
      name: 'docker-expert',
      old_string: 'Deploy and optimize',
      new_string: 'Build, deploy, and scale',
    });
    assert.equal(patchRes.success, true);
    assert.ok(patchRes.message.includes('successfully'));

    // Verify patch
    const viewPatched = await registry.executeTool('skill_view', { name: 'docker-expert' });
    assert.ok(viewPatched.content.includes('Build, deploy, and scale'));

    // 5. skill_manage: delete
    const delRes = await registry.executeTool('skill_manage', { action: 'delete', name: 'docker-expert' });
    assert.equal(delRes.success, true);
    assert.ok(delRes.message.includes("Deleted user skill 'docker-expert'"));
  } finally {
    fs.rmSync(tmpWorkspace, { recursive: true, force: true });
  }
});

test('Phase 3 - AgentEngine: active skills prompt filters out disabled skills', () => {
  const tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-engine-skills-'));
  const registry = new ToolRegistry(tmpWorkspace);
  const cfg = new ConfigManager();
  const engine = new AgentEngine(registry, cfg);

  // Disable tdd-workflow
  cfg.set('disabledSkills', ['tdd-workflow']);
  const sysPrompt = engine.generateSystemPrompt(tmpWorkspace, 'CODE', 'FULL_AUTO');

  assert.ok(sysPrompt.includes('=== ACTIVE SKILLS LIBRARY ==='));
  // Security audit is enabled so it should appear
  assert.ok(sysPrompt.includes('security-audit'));
  // TDD workflow is disabled so it should NOT appear
  assert.ok(!sysPrompt.includes('id: "tdd-workflow"'));

  // Enable tdd-workflow
  cfg.set('disabledSkills', []);
  const sysPrompt2 = engine.generateSystemPrompt(tmpWorkspace, 'CODE', 'FULL_AUTO');
  assert.ok(sysPrompt2.includes('id: "tdd-workflow"'));

  fs.rmSync(tmpWorkspace, { recursive: true, force: true });
});
