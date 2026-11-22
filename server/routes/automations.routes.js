/**
 * routes/automations.routes.js
 *
 * Automation scheduling endpoints (Manus "Automations" mirror), extracted from
 * server/index.js. The handler depends on the automationsScheduler instance
 * constructed inside server/index.js, so it is injected via the factory.
 */
import { Router } from 'express';

export function createAutomationsRouter({ automationsScheduler }) {
  const router = Router();

  router.get('/', (req, res) => {
    res.json(automationsScheduler.list());
  });

  router.post('/', (req, res) => {
    try {
      const item = automationsScheduler.add(req.body || {});
      res.status(201).json(item);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.delete('/:id', (req, res) => {
    res.json({ deleted: automationsScheduler.remove(req.params.id) });
  });

  return router;
}
