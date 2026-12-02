/**
 * routes/settings.routes.js
 *
 * Settings read/write endpoints, extracted from server/index.js. configManager is
 * a module-level singleton; toolRegistry and terminalSession are instances
 * constructed inside server/index.js, so they are injected via the factory.
 */
import { Router } from 'express';
import { configManager, configStore } from '../config.js';

export function createSettingsRouter({ toolRegistry, terminalSession }) {
  const router = Router();

  const resolveManager = req => {
    if (req.scope?.dataDir) {
      return configStore.getForUser(req.scope.userId, req.scope.dataDir);
    }
    return configManager;
  };

  router.get('/', (req, res) => {
    const mgr = resolveManager(req);
    res.json(mgr.getRedactedSettings());
  });

  const handleSaveSettings = (req, res) => {
    try {
      const mgr = resolveManager(req);
      const updated = mgr.saveSettings(req.body || {});
      if (updated.currentWorkspace) {
        toolRegistry.setWorkspace(updated.currentWorkspace);
        terminalSession.resizeCwd(updated.currentWorkspace);
      }
      res.json(mgr.getRedactedSettings());
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  };

  router.post('/', handleSaveSettings);
  router.put('/', handleSaveSettings);

  return router;
}
