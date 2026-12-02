/**
 * routes/system.routes.js
 *
 * Status & identity endpoints, extracted from server/index.js. repoUpdater,
 * configManager and getIdentity are module-level singletons imported directly;
 * toolRegistry and rootDir (ROOT_DIR) are constructed inside server/index.js and
 * are injected.
 */
import { Router } from 'express';
import { repoUpdater } from '../updater.js';
import { configManager, configStore } from '../config.js';
import { getIdentity } from '../lib/userIdentity.js';

export function createSystemRouter({ toolRegistry, rootDir }) {
  const router = Router();

  router.get('/status', async (req, res) => {
    try {
      const mgr = req.scope ? configStore.getForUser(req.scope.userId, req.scope.dataDir) : configManager;
      const upstream = repoUpdater.cachedStatus || (await repoUpdater.checkUpdates().catch(() => null));
      res.json({
        name: 'Windows Harness',
        version: '1.1.0',
        activeWorkspace: toolRegistry.workspaceRoot,
        activeProvider: mgr.getSettings().activeProvider,
        activeModel: mgr.getSettings().activeModel,
        permissionMode: mgr.getSettings().permissionMode,
        agentMode: mgr.getSettings().agentMode,
        upstream,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/identity', (req, res) => {
    const base = getIdentity(rootDir);
    const user = req.auth?.user
      ? { id: req.auth.user.id, username: req.auth.user.username, dataDir: req.auth.user.dataDir }
      : null;
    res.json({
      ...base,
      user,
      isAuthenticated: !!user,
      userId: user ? user.username : 'guest',
      dataDir: user ? user.dataDir : base.dataDir,
    });
  });

  return router;
}
