/**
 * skillOrchestrator.js — Persistent Skill Orchestrator.
 *
 * The orchestrator has two halves:
 *   1. DIRECTIVE: a small, always-present system-prompt block that instructs the
 *      model to proactively route itself to a skill whenever a user request
 *      matches a skill's domain (this is the "always loaded" half).
 *   2. ROUTING ENGINE: a per-turn, code-level scorer that inspects the user's
 *      message against enabled skills. When a match clears the confidence
 *      threshold, it injects that skill's full methodology directly into the
 *      conversation context so the agent uses it automatically — without
 *      relying on the model deciding to call skill_view/skill_execute.
 */
import { skillsManager } from '../skills/index.js';

const MIN_SCORE_DEFAULT = 1;
const MAX_ROUTES = 2;

/**
 * Normalize text into a set of lowercase "term" tokens.
 * Multi-word phrases are kept when they appear verbatim in the prompt.
 */
function normalizeTerms(text) {
  if (!text || typeof text !== 'string') return new Set();
  const lower = text.toLowerCase();
  const terms = lower.match(/[a-z0-9][a-z0-9_-]*/g) || [];
  return new Set(terms);
}

/**
 * Score how strongly a user prompt matches a skill.
 * Weights: exact tag hit = strong; name/category token = medium; description
 * tokens (longer than 4 chars) = weak. The index is built once per call.
 */
function scoreSkill(skill, promptTerms, skillIndex) {
  let score = 0;
  const reasons = [];

  // Tags are the strongest signal (each skill declares domain tags).
  const tags = Array.isArray(skill.tags) ? skill.tags : [];
  for (const tag of tags) {
    const t = String(tag).toLowerCase().trim();
    if (!t) continue;
    if (promptTerms.has(t)) {
      score += 2;
      reasons.push(`tag:${t}`);
    }
    // Allow tag to match a multi-word substring (e.g. "tdd" inside "tdd-workflow")
    if (t.includes('-')) {
      const base = t.split('-')[0];
      if (promptTerms.has(base)) {
        score += 2;
        reasons.push(`tagbase:${base}`);
      }
    }
  }

  // Name / category tokens.
  const nameTerms = skillIndex.nameTerms || new Set();
  for (const term of nameTerms) {
    if (promptTerms.has(term)) {
      score += 1.5;
      reasons.push(`name:${term}`);
    }
  }
  const categoryTerms = skillIndex.categoryTerms || new Set();
  for (const term of categoryTerms) {
    if (promptTerms.has(term)) {
      score += 1;
      reasons.push(`category:${term}`);
    }
  }

  // Description tokens (substring containment rather than exact token).
  const descriptionLower = (skill.description || '').toLowerCase();
  for (const term of promptTerms) {
    if (term.length >= 5 && descriptionLower.includes(term)) {
      score += 1;
      reasons.push(`desc:${term}`);
    }
  }

  return { score, reasons };
}

/**
 * Build the per-call index for a skill (term sets reused across prompt scoring).
 */
function buildSkillIndex(skill) {
  const nameTokens = normalizeTerms(skill.name);
  const categoryTokens = normalizeTerms(skill.category);
  return { nameTerms: nameTokens, categoryTerms: categoryTokens };
}

/**
 * Route a user prompt to the best matching enabled skills.
 * Returns matches sorted by score (desc), each with the skill + injection text.
 */
export function routeSkills({
  prompt,
  minScore = MIN_SCORE_DEFAULT,
  maxRoutes = MAX_ROUTES,
  skills = null,
} = {}) {
  const promptTerms = normalizeTerms(prompt);
  const enabled = skills || skillsManager.getEnabledSkills();

  const scored = [];
  for (const skill of enabled) {
    const index = buildSkillIndex(skill);
    const { score, reasons } = scoreSkill(skill, promptTerms, index);
    if (score >= minScore) {
      scored.push({ skill, score, reasons });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, maxRoutes);
}

/**
 * Build the injection block for a routed skill. Prepending this to the
 * conversation gives the model the full methodology inline, so it uses the
 * skill automatically.
 */
export function buildSkillInjection({ skill, payload }) {
  const header = `[Skill Orchestrator] The active request matches the "${skill.name}" skill (id: "${skill.id}"). Apply this methodology now:`;
  const body = skill.promptTemplate || payload || skill.description || '';
  const footer =
    '\nContinue executing the task using the skill methodology above. You may also call skill_view/skill_execute for supporting files.';
  return `${header}\n\n${body.trim()}\n${footer}`;
}

/**
 * Orchestrate: return the final injection messages (if any) for the current
 * prompt. This is the function wired into the agent loop.
 */
export function orchestrateSkills({ prompt, maxRoutes = MAX_ROUTES } = {}) {
  const routes = routeSkills({ prompt, maxRoutes });
  if (routes.length === 0) return { routes: [], injections: [] };
  const injections = routes.map(({ skill }) => ({
    role: 'user',
    content: buildSkillInjection({ skill }),
  }));
  return { routes, injections };
}

/**
 * Build the always-present directive block for the system prompt.
 * Shows how many skills are loaded and instructs proactive routing.
 */
export function buildSkillOrchestratorDirective(skills = null) {
  const enabled = skills || skillsManager.getEnabledSkills();
  const count = enabled.length;
  const names = enabled
    .slice(0, 12)
    .map((s) => s.id)
    .join(', ');
  return [
    '=== SKILL ORCHESTRATOR (always active) ===',
    `You are guided by a persistent skill orchestrator. ${count} specialized skills are loaded for this session.`,
    'ROUTING RULES:',
    '1. At the START of a task, read the user request and determine whether any loaded skill domain applies (e.g. testing/TDD, security audit, performance profiling, refactoring, research, Windows automation, API design, git workflow).',
    '2. If a skill applies, call skill_view(name="<skill>") first to load its full methodology, then execute it. The orchestrator may already have injected the methodology — if so, simply apply it.',
    '3. Never proceed with a task that clearly matches a skill without consulting that skill first.',
    '4. If multiple skills apply, use them in the most logical order.',
    `Loaded skills (ids): ${names}`,
    'To inspect any skill in full, use skill_view(name="..."); to run its procedure, use skill_execute(skillId="...").',
    '',
  ].join('\n');
}
