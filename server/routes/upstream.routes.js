/**
 * routes/upstream.routes.js
 *
 * Upstream GitHub repository sync & auto-update endpoints, extracted from
 * server/index.js. repoUpdater is a module-level singleton and is imported
 * directly.
 */
import { Router } from 'express';
import { repoUpdater } from '../updater.js';

export function createUpstreamRouter() {
  const router = Router();

  router.get('/status', async (req, res) => {
    try {
      const status = await repoUpdater.checkUpdates();
      res.json(status);
    } catch (err) {
      res.json({
        repoUrl: 'https://github.com/Sanuu7/AndroidHarness',
        hasUpdate: false,
        error: err.message,
        offline: true,
        lastChecked: new Date().toISOString(),
      });
    }
  });

  router.post('/preview', async (req, res) => {
    try {
      const result = await repoUpdater.previewSync();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/sync', async (req, res) => {
    try {
      const result = await repoUpdater.syncUpstream({
        dryRun: !!req.body?.dryRun,
        force: !!req.body?.force,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/diff', async (req, res) => {
    try {
      const diff = await repoUpdater.getDiff();
      res.json({ diff });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}
