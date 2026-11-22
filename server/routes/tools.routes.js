/**
 * routes/tools.routes.js
 *
 * Token-usage/cost ledger, Skills Library, and direct tool-execution endpoints,
 * extracted from server/index.js. All dependencies are module-level singletons
 * (costLedger, skillsManager, activityTracker, configManager) except toolRegistry,
 * which is an instance constructed inside server/index.js and is injected.
 */
import { Router } from 'express';
import { configManager } from '../config.js';
import { costLedger } from '../lib/costLedger.js';
import { activityTracker } from '../lib/activity.js';
import { skillsManager } from '../skills/index.js';

export function createToolsRouters({ toolRegistry }) {
  const costRouter = Router();
  const skillsRouter = Router();
  const toolsRouter = Router();

  // ── Token usage & cost ledger ────────────────────────────────────────────
  costRouter.get('/', (req, res) => {
    try {
      res.json(costLedger.status());
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  costRouter.post('/record', (req, res) => {
    try {
      const entry = costLedger.record(req.body || {});
      res.json({ success: true, entry });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  costRouter.delete('/', (req, res) => {
    try {
      costLedger.reset();
      res.json({ success: true, message: 'Cost ledger cleared' });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── Skills Library & Custom Skills Manager ───────────────────────────────
  skillsRouter.get('/', (req, res) => {
    try {
      skillsManager.setWorkspace(toolRegistry.workspaceRoot);
      const skills = skillsManager.getAllSkills();
      res.json({ skills, count: skills.length });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  skillsRouter.get('/:id', (req, res) => {
    try {
      skillsManager.setWorkspace(toolRegistry.workspaceRoot);
      const skill = skillsManager.getSkill(req.params.id);
      if (!skill) return res.status(404).json({ error: 'Skill not found' });
      res.json(skill);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  skillsRouter.post('/', (req, res) => {
    try {
      const created = skillsManager.createCustomSkill(req.body);
      res.json({ success: true, skill: created });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  skillsRouter.post('/import', async (req, res) => {
    try {
      const imported = await skillsManager.importSkill(req.body);
      res.json({ success: true, skill: imported });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  skillsRouter.delete('/:id', (req, res) => {
    try {
      const result = skillsManager.deleteCustomSkill(req.params.id);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // ── Direct Tool Execution ────────────────────────────────────────────────
  toolsRouter.post('/execute', async (req, res) => {
    const toolName = req.body.tool || req.body.name;
    const args = req.body.args || {};
    if (!toolName) return res.status(400).json({ error: 'Tool name is required' });
    const started = Date.now();
    try {
      const result = await toolRegistry.executeTool(toolName, args, {
        fullAccess: configManager.getSettings().permissionMode === 'FULL_ACCESS',
      });
      activityTracker.record({
        source: 'api',
        tool: toolName,
        argsSummary: Object.keys(args)
          .slice(0, 5)
          .join(', '),
        durationMs: Date.now() - started,
        ok: true,
      });
      res.json({ success: true, tool: toolName, result });
    } catch (err) {
      activityTracker.record({
        source: 'api',
        tool: toolName,
        durationMs: Date.now() - started,
        ok: false,
        error: err.message,
      });
      res.status(500).json({ error: err.message });
    }
  });

  return { costRouter, skillsRouter, toolsRouter };
}
