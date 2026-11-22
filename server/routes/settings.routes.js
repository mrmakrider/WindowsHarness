/**
 * routes/settings.routes.js
 *
 * Settings read/write endpoints, extracted from server/index.js. configManager is
 * a module-level singleton; toolRegistry and terminalSession are instances
 * constructed inside server/index.js, so they are injected via the factory.
 */
import { Router } from 'express';
import { configManager } from '../config.js';

export function createSettingsRouter({ toolRegistry, terminalSession }) {
  const router = Router();

  router.get('/', (req, res) => {
    res.json(configManager.getSettings());
  });

  router.post('/', (req, res) => {
    try {
      const updated = configManager.saveSettings(req.body);
      if (updated.currentWorkspace) {
        toolRegistry.setWorkspace(updated.currentWorkspace);
        terminalSession.resizeCwd(updated.currentWorkspace);
      }
      res.json(updated);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}
