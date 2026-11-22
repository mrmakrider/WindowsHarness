/**
 * routes/git.routes.js
 *
 * GitHub / git repository endpoints, extracted from server/index.js.
 *
 * The handlers depend on two singletons that are *constructed inside* server/index.js
 * (toolRegistry, terminalSession), so they are injected via the factory rather than
 * imported. configManager is a module-level singleton and is imported directly.
 */
import { Router } from 'express';
import path from 'path';
import fs from 'fs';
import { exec } from 'child_process';
import util from 'util';
import { configManager } from '../config.js';

const execPromise = util.promisify(exec);

export function createGitRouter({ toolRegistry, terminalSession }) {
  const router = Router();

  router.post('/clone', async (req, res) => {
    const { url, destPath } = req.body;
    if (!url) return res.status(400).json({ error: 'GitHub repository URL is required' });

    const cleanUrl = url.trim();
    const repoName =
      cleanUrl
        .split('/')
        .pop()
        .replace(/\.git$/i, '') || 'github-project';
    let targetDir = destPath ? path.resolve(destPath) : path.join(path.dirname(toolRegistry.workspaceRoot), repoName);

    if (fs.existsSync(targetDir) && fs.readdirSync(targetDir).length > 0) {
      if (!destPath) {
        targetDir = `${targetDir}-${Date.now()}`;
      } else {
        return res.status(400).json({ error: `Destination directory is not empty: ${targetDir}` });
      }
    }

    try {
      const { stdout, stderr } = await execPromise(`git clone "${cleanUrl}" "${targetDir}"`, {
        timeout: 180000,
        maxBuffer: 20 * 1024 * 1024,
      });

      toolRegistry.setWorkspace(targetDir);
      terminalSession.resizeCwd(targetDir);

      const history = Array.from(new Set([targetDir, ...(configManager.getSettings().workspaceHistory || [])]));
      configManager.saveSettings({ currentWorkspace: targetDir, workspaceHistory: history.slice(0, 10) });

      res.json({
        success: true,
        current: targetDir,
        history,
        message: `Cloned ${cleanUrl} into ${targetDir}`,
        output: (stdout + '\n' + stderr).trim(),
      });
    } catch (err) {
      res.status(500).json({ error: `Git clone failed: ${err.message}` });
    }
  });

  router.get('/info', async (req, res) => {
    try {
      const isGit = fs.existsSync(path.join(toolRegistry.workspaceRoot, '.git'));
      if (!isGit) {
        return res.json({ isGit: false });
      }

      let branch = 'unknown';
      let remoteUrl = '';
      let status = '';

      try {
        const b = await execPromise('git rev-parse --abbrev-ref HEAD', { cwd: toolRegistry.workspaceRoot });
        branch = b.stdout.trim();
      } catch {}

      try {
        const r = await execPromise('git remote get-url origin', { cwd: toolRegistry.workspaceRoot });
        remoteUrl = r.stdout.trim();
      } catch {}

      try {
        const s = await execPromise('git status --short', { cwd: toolRegistry.workspaceRoot });
        status = s.stdout.trim();
      } catch {}

      res.json({
        isGit: true,
        branch,
        remoteUrl,
        status: status || 'Clean',
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/pull', async (req, res) => {
    try {
      const { stdout, stderr } = await execPromise('git pull', {
        cwd: toolRegistry.workspaceRoot,
        timeout: 60000,
      });
      res.json({ success: true, output: (stdout + '\n' + stderr).trim() });
    } catch (err) {
      res.status(500).json({ error: `Git pull failed: ${err.message}` });
    }
  });

  router.post('/push', async (req, res) => {
    try {
      const { stdout, stderr } = await execPromise('git push', {
        cwd: toolRegistry.workspaceRoot,
        timeout: 60000,
      });
      res.json({ success: true, output: (stdout + '\n' + stderr).trim() });
    } catch (err) {
      res.status(500).json({ error: `Git push failed: ${err.message}` });
    }
  });

  return router;
}
