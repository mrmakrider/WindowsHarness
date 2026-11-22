/**
 * routes/backup.routes.js
 *
 * Backup / Restore endpoints (chat export/import + encrypted-settings backup),
 * extracted from server/index.js so the Express app factory stays lean. Uses
 * the shared backup library plus configManager; request scope (dataDir) arrives
 * via req.scope, which the auth/middleware chain sets before this router.
 */
import { Router } from 'express';
import { configManager } from '../config.js';
import {
  exportChats,
  importChats,
  exportSettingsEncrypted,
  importSettingsEncrypted,
} from '../lib/backup.js';

const router = Router();

router.get('/chat', (req, res) => {
  try {
    const payload = exportChats(req.scope.dataDir);
    res.json(payload);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/chat', (req, res) => {
  try {
    const result = importChats(req.scope.dataDir, req.body, {
      mode: req.body?.mode === 'merge' ? 'merge' : 'replace',
    });
    if (!result.ok) return res.status(400).json(result);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/settings', async (req, res) => {
  try {
    const full = configManager.getSettings();
    const result = await exportSettingsEncrypted(full);
    if (!result.ok) return res.status(503).json(result);
    res.json({
      ok: true,
      payload: result.payload,
      version: result.version,
      schema: result.schema,
      kind: result.kind,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/settings', async (req, res) => {
  try {
    const { payload } = req.body || {};
    if (typeof payload !== 'string' || !payload) {
      return res.status(400).json({ ok: false, error: 'payload (base64 DPAPI blob) is required' });
    }
    const result = await importSettingsEncrypted(payload);
    if (!result.ok) return res.status(400).json(result);
    configManager.saveSettings(result.settings);
    res.json({ ok: true, restored: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
