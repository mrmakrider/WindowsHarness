/**
 * routes/files.routes.js
 *
 * File Explorer & Editor endpoints, extracted from server/index.js:
 *   /api/files            - list directory tree
 *   /api/media/library     - list generated media (images/videos/audio)
 *   /api/file  (GET)      - read text file
 *   /api/file/raw (GET)   - stream binary file
 *   /api/file  (POST)     - write file
 *   /api/diff             - git diff
 *   /api/file-history      - list snapshots
 *   /api/file-history/restore - restore a snapshot
 *
 * Depends on the toolRegistry instance (injected) and the fileHistory
 * singleton (imported). Behavior is identical to the inline handlers.
 */
import { Router } from 'express';
import path from 'path';
import fs from 'fs';
import { fileHistory } from '../lib/fileHistory.js';

export function createFilesRouter({ toolRegistry: registry }) {
  const router = Router();

  router.get('/files', (req, res) => {
    try {
      const result = registry.executeTool('list_dir', {
        path: req.query.path || '.',
        recursive: req.query.recursive === 'true',
        maxDepth: 3,
      });
      result.then(data => res.json(data)).catch(e => res.status(500).json({ error: e.message }));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Media Library — list all generated media on disk (images/videos/audio)
  router.get('/media/library', (req, res) => {
    const MEDIA_EXT = {
      image: ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg'],
      video: ['.mp4', '.webm', '.mov', '.mkv'],
      audio: ['.mp3', '.wav', '.ogg', '.m4a', '.aac'],
    };
    const classifyProvider = name => {
      const n = String(name).toLowerCase();
      if (n.includes('mai') || n.includes('microsoft')) return 'MAI';
      if (n.includes('flux')) return 'FLUX';
      if (n.includes('dall') || n.includes('openai')) return 'OpenAI';
      if (n.includes('agnes')) return 'Agnes';
      if (n.includes('imagen') || n.includes('gemini')) return 'Gemini';
      if (n.includes('sdxl')) return 'SDXL';
      if (n.includes('veo')) return 'Veo';
      if (n.includes('fal') || n.includes('ltx')) return 'fal.ai';
      return 'Other';
    };
    const root = path.join(registry.workspaceRoot, 'generated-images');
    const items = [];
    const walk = dir => {
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          walk(full);
          continue;
        }
        const ext = path.extname(e.name).toLowerCase();
        let type = null;
        for (const [t, exts] of Object.entries(MEDIA_EXT)) {
          if (exts.includes(ext)) {
            type = t;
            break;
          }
        }
        if (!type) continue;
        let st;
        try {
          st = fs.statSync(full);
        } catch {
          continue;
        }
        const rel = path.relative(root, full).replace(/\\/g, '/');
        items.push({
          name: e.name,
          path: rel,
          url: '/generated-images/' + encodeURIComponent(rel),
          type,
          ext,
          size: st.size,
          mtime: st.mtimeMs,
          provider: classifyProvider(e.name),
        });
      }
    };
    walk(root);
    items.sort((a, b) => b.mtime - a.mtime);
    res.json({ ok: true, root, count: items.length, items });
  });

  // Delete a generated media asset from generated-images/
  router.delete('/media/:name', async (req, res) => {
    try {
      const root = path.resolve(registry.workspaceRoot, 'generated-images');
      const rawRel = decodeURIComponent(req.params.name || req.query.path || '');
      if (!rawRel) return res.status(400).json({ error: 'Media item name is required' });
      const resolved = path.resolve(root, rawRel);
      if (resolved !== root && !resolved.startsWith(root + path.sep)) {
        return res.status(403).json({ error: 'Access denied' });
      }
      if (!fs.existsSync(resolved)) {
        return res.status(404).json({ error: 'Media file not found' });
      }
      await fs.promises.unlink(resolved);
      res.json({ ok: true, removed: rawRel });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/file', async (req, res) => {
    const filePath = req.query.path;
    if (!filePath) return res.status(400).json({ error: 'Path is required' });
    try {
      const full = registry.resolvePath(filePath);
      if (!fs.existsSync(full)) return res.status(404).json({ error: 'File not found' });
      const content = fs.readFileSync(full, 'utf-8');
      res.json({ path: filePath, content });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Binary file streaming for chat images, media, and artifacts
  router.get('/file/raw', async (req, res) => {
    let filePath = req.query.path;
    if (!filePath) return res.status(400).json({ error: 'Path is required' });
    try {
      // Strip file:// scheme if present
      filePath = filePath.replace(/^file:\/\/?/i, '');
      if (/^\/([a-zA-Z]:[\\\/])/.test(filePath)) {
        filePath = filePath.substring(1);
      }
      try {
        filePath = decodeURIComponent(filePath);
      } catch {}

      const full = registry.resolvePath(filePath);
      if (!fs.existsSync(full)) return res.status(404).json({ error: 'File not found' });
      const stat = fs.statSync(full);
      if (stat.isDirectory()) return res.status(400).json({ error: 'Path is a directory' });

      res.sendFile(path.resolve(full));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/file', async (req, res) => {
    const { path: filePath, content } = req.body;
    if (!filePath || content === undefined) {
      return res.status(400).json({ error: 'Path and content are required' });
    }
    try {
      const result = await registry.executeTool('write_file', { path: filePath, content });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // 5. Git Diff
  router.get('/diff', async (req, res) => {
    try {
      const result = await registry.executeTool('git_diff', {});
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/file-history', async (req, res) => {
    try {
      const rel = req.query.path;
      if (!rel) return res.status(400).json({ error: 'path query param is required' });
      const abs = path.resolve(registry.workspaceRoot, rel);
      const list = await fileHistory.list(abs);
      res.json({ path: rel, snapshots: list });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/file-history/restore', async (req, res) => {
    try {
      const { path: rel, sha, ts } = req.body || {};
      if (!rel) return res.status(400).json({ error: 'path is required' });
      const abs = path.resolve(registry.workspaceRoot, rel);
      const result = await fileHistory.restore(abs, { sha, ts });
      if (!result.success) return res.status(409).json(result);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}
