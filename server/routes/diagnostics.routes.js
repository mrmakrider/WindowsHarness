/**
 * routes/diagnostics.routes.js
 *
 * Doctor self-test and capability/diagnostics endpoints, extracted from
 * server/index.js. activityTracker, costLedger and skillsManager are module-level
 * singletons imported directly; toolRegistry and loadAllSessions are constructed
 * inside server/index.js and are injected.
 */
import { Router } from 'express';
import { exec } from 'child_process';
import util from 'util';
import { activityTracker } from '../lib/activity.js';
import { costLedger } from '../lib/costLedger.js';
import { skillsManager } from '../skills/index.js';
import { StorageScanner } from '../lib/storageScanner.js';

const execPromise = util.promisify(exec);

export function createDiagnosticsRouter({ toolRegistry, loadAllSessions }) {
  const router = Router();
  const scanners = new Map();
  const inFlightScans = new Map();

  const getScanner = req => {
    const workspaceRoot = toolRegistry.workspaceRoot || process.cwd();
    const dataDir = req.scope?.dataDir || undefined;
    const key = `${workspaceRoot}::${dataDir || ''}`;
    if (!scanners.has(key)) {
      scanners.set(key, new StorageScanner({ workspaceRoot, dataDir }));
    }
    return { key, scanner: scanners.get(key) };
  };

  router.get('/doctor', async (req, res) => {
    try {
      const result = await toolRegistry.executeTool('doctor', {});
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/diagnostics/overview', async (req, res) => {
    const safe = async fn => {
      try {
        return { ok: true, value: await fn() };
      } catch (e) {
        return { ok: false, value: null, error: e.message };
      }
    };

    const [systemInfo, git, cost, activity] = await Promise.all([
      safe(() => toolRegistry.executeTool('system_info', {})),
      safe(() => toolRegistry.executeTool('git_status', {})),
      safe(() => costLedger.status()),
      safe(() => activityTracker.getStats()),
    ]);

    let skills = { ok: false, count: 0, names: [] };
    try {
      const list = skillsManager.listSkills ? skillsManager.listSkills() : [];
      const arr = Array.isArray(list) ? list : Object.values(list || {});
      skills = {
        ok: true,
        count: arr.length,
        names: arr.map(s => (typeof s === 'string' ? s : s?.id || s?.name || '')).slice(0, 40),
      };
    } catch (e) {
      skills.error = e.message;
    }

    let gitInfo = git.ok ? git.value : { error: git.error };
    let gitBranch = '';
    let gitClean = null;
    try {
      const b = await execPromise('git branch --show-current', {
        cwd: toolRegistry.workspaceRoot,
        timeout: 5000,
      });
      gitBranch = (b.stdout || '').trim();
    } catch {}
    try {
      const s = await execPromise('git status --porcelain', {
        cwd: toolRegistry.workspaceRoot,
        timeout: 5000,
      });
      gitClean = (s.stdout || '').trim().length === 0;
    } catch {}
    if (gitInfo && typeof gitInfo === 'object') {
      gitInfo.branch = gitBranch;
      gitInfo.clean = gitClean;
    }

    const tools = toolRegistry
      .getToolSchemas()
      .map(t => ({ name: t.name, readOnly: !!t.readOnly }))
      .sort((a, b) => a.name.localeCompare(b.name));

    res.json({
      generatedAt: new Date().toISOString(),
      workspace: toolRegistry.workspaceRoot,
      nodeVersion: process.version,
      systemInfo: systemInfo.ok ? systemInfo.value : { error: systemInfo.error },
      git: gitInfo,
      tools: { count: tools.length, list: tools },
      skills,
      cost: cost.ok ? cost.value : { error: cost.error },
      activity,
      sessionsCount: (() => {
        try {
          return req.scope?.dataDir ? loadAllSessions(req.scope.dataDir).length : 0;
        } catch {
          return 0;
        }
      })(),
    });
  });

  router.get('/diagnostics/activity', (req, res) => {
    const limit = parseInt(req.query.limit, 10) || 50;
    res.json({ events: activityTracker.getActivity(limit), stats: activityTracker.getStats() });
  });

  router.get('/storage/inventory', async (req, res) => {
    try {
      const refresh = req.query.refresh === 'true';
      const { key, scanner } = getScanner(req);
      let scanPromise = inFlightScans.get(key);
      if (!scanPromise || refresh) {
        scanPromise = scanner.getInventory({ refresh }).finally(() => {
          if (inFlightScans.get(key) === scanPromise) {
            inFlightScans.delete(key);
          }
        });
        inFlightScans.set(key, scanPromise);
      }
      const inventory = await scanPromise;
      res.json(inventory);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/storage/clean', async (req, res) => {
    try {
      const candidateIds = Array.isArray(req.body?.candidateIds) ? req.body.candidateIds : [];
      if (candidateIds.length === 0) {
        return res.status(400).json({ error: 'candidateIds array is required' });
      }
      const { scanner } = getScanner(req);
      const result = await scanner.cleanCandidates(candidateIds);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}
