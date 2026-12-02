import test from 'node:test';
import assert from 'node:assert/strict';
import {
  routeSkills,
  orchestrateSkills,
  buildSkillInjection,
  buildSkillOrchestratorDirective,
} from '../server/agent/skillOrchestrator.js';
import { SkillsManager } from '../server/skills/index.js';

// Minimal skill fixtures mirroring the real shape returned by SkillsManager.
const fixtures = [
  {
    id: 'tdd-workflow',
    name: 'Test-Driven Development (TDD)',
    category: 'Testing & Quality',
    description: 'Enforces rigorous test-first development: detect test suite, write failing tests, implement minimal code, and verify all tests pass.',
    tags: ['tdd', 'tests', 'jest', 'pytest', 'unit-tests', 'verification'],
    promptTemplate: 'Step 1: write failing tests. Step 2: implement. Step 3: verify.',
    source: 'builtin',
    enabled: true,
  },
  {
    id: 'security-audit',
    name: 'Deep Security & Vulnerability Audit',
    category: 'Security',
    description: 'Audits dependencies for CVEs, scans source code for hardcoded secrets and API keys, and detects injection or privilege escalation risks.',
    tags: ['security', 'cve', 'audit', 'secrets', 'injection'],
    promptTemplate: 'Step 1: secret_scan. Step 2: npm audit. Step 3: remediate.',
    source: 'builtin',
    enabled: true,
  },
  {
    id: 'web-researcher',
    name: 'Deep Web Research & Doc Synthesizer',
    category: 'Research',
    description: 'Performs multi-turn web searches and produces a structured technical briefing.',
    tags: ['research', 'web', 'search', 'synthesis'],
    promptTemplate: 'Search, synthesize, brief.',
    source: 'builtin',
    enabled: true,
  },
  {
    id: 'api-craft',
    name: 'API Designer & Contract Tester',
    category: 'Backend',
    description: 'Designs modern RESTful and GraphQL APIs with OpenAPI 3.1 specifications and automated contract testing.',
    tags: ['api', 'rest', 'openapi', 'contract'],
    promptTemplate: 'Design, validate, contract-test.',
    source: 'builtin',
    enabled: true,
  },
];

function toEnabled(skills) {
  return skills.filter((s) => s.enabled !== false);
}

test('routeSkills: returns no routes for unrelated prompt (below threshold)', () => {
  const routes = routeSkills({ prompt: 'What is the weather in Paris today?', skills: fixtures });
  assert.equal(routes.length, 0);
});

test('routeSkills: routes a TDD request to the tdd-workflow skill', () => {
  const routes = routeSkills({ prompt: 'Please help me write unit tests using TDD before implementing the feature', skills: fixtures });
  assert.ok(routes.length >= 1, 'expected at least one route');
  assert.equal(routes[0].skill.id, 'tdd-workflow');
  assert.ok(routes[0].score >= 2);
});

test('routeSkills: routes a security request to security-audit', () => {
  const routes = routeSkills({ prompt: 'Audit this codebase for security vulnerabilities and leaked API keys', skills: fixtures });
  assert.ok(routes.length >= 1);
  assert.equal(routes[0].skill.id, 'security-audit');
});

test('routeSkills: routes a web research request to web-researcher', () => {
  const routes = routeSkills({ prompt: 'Do deep research on the web and synthesize a briefing', skills: fixtures });
  assert.equal(routes[0].skill.id, 'web-researcher');
});

test('routeSkills: respects maxRoutes cap', () => {
  const routes = routeSkills({ prompt: 'write tests, audit security, research web, and design api', skills: fixtures, maxRoutes: 2 });
  assert.ok(routes.length <= 2);
});

test('routeSkills: respects custom minScore', () => {
  const routes = routeSkills({ prompt: 'tests', skills: fixtures, minScore: 10 });
  assert.equal(routes.length, 0);
});

test('orchestrateSkills: returns injection messages containing the skill methodology', () => {
  const { routes, injections } = orchestrateSkills({ prompt: 'Write unit tests with TDD' });
  // Uses the real SkillsManager; tdd should match.
  assert.ok(routes.length >= 1);
  assert.ok(injections.length >= 1);
  assert.equal(injections[0].role, 'user');
  assert.ok(injections[0].content.includes('tdd-workflow') || injections[0].content.includes('Test-Driven'));
  assert.ok(injections[0].content.toLowerCase().includes('skill orchestrator'));
});

test('buildSkillInjection: embeds skill id and methodology', () => {
  const injection = buildSkillInjection({ skill: fixtures[0] });
  assert.ok(injection.includes('tdd-workflow'));
  assert.ok(injection.includes('write failing tests'));
});

test('buildSkillOrchestratorDirective: includes routing rules and loaded count', () => {
  const directive = buildSkillOrchestratorDirective(toEnabled(fixtures));
  assert.ok(directive.includes('SKILL ORCHESTRATOR'));
  assert.ok(directive.includes('ROUTING RULES'));
  assert.ok(directive.includes('tdd-workflow'));
  assert.ok(directive.includes('security-audit'));
  assert.ok(directive.includes('4 specialized skills'));
});

test('buildSkillOrchestratorDirective: works with the real SkillsManager', () => {
  const sm = new SkillsManager();
  sm.disabledSkills.clear();
  const directive = buildSkillOrchestratorDirective(sm.getEnabledSkills());
  assert.ok(directive.includes('SKILL ORCHESTRATOR'));
  assert.ok(directive.includes('ROUTING RULES'));
});
