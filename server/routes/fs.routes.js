/**
 * routes/fs.routes.js
 *
 * File System Explorer endpoints (for visual folder selection), extracted from
 * server/index.js. Depends on the toolRegistry instance (constructed inside
 * server/index.js) via injection, and carries the small Windows-drives helper
 * that previously lived inline. Behavior is identical to the inline handlers.
 */
import { Router } from 'express';
import path from 'path';
import fs from 'fs';
import { exec } from 'child_process';
import util from 'util';

const execPromise = util.promisify(exec);

// Helper to query Windows logical drives.
async function getWindowsDrives() {
  try {
    const { stdout } = await execPromise(
      'powershell -NoProfile -Command "Get-CimInstance Win32_LogicalDisk | Select-Object -Property DeviceID, VolumeName | ConvertTo-Json"',
    );
    const parsed = JSON.parse(stdout);
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    return arr.map(d => ({
      path: d.DeviceID + '\\',
      label: `${d.VolumeName || 'Local Disk'} (${d.DeviceID})`,
    }));
  } catch {
    return ['C:', 'D:', 'E:', 'F:']
      .filter(letter => fs.existsSync(letter + '\\'))
      .map(letter => ({ path: letter + '\\', label: `Disk (${letter})` }));
  }
}

export function createFsRouter({ toolRegistry: registry }) {
  const router = Router();

  router.get('/drives', async (req, res) => {
    try {
      const drives = await getWindowsDrives();
      res.json(drives);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/dirs', async (req, res) => {
    try {
      let target = req.query.path ? path.resolve(req.query.path) : registry.workspaceRoot;
      if (!fs.existsSync(target)) {
        target = registry.workspaceRoot;
      }

      const drives = await getWindowsDrives();
      const parsed = path.parse(target);
      const isDriveRoot = target.toLowerCase() === parsed.root.toLowerCase() || target.endsWith(':\\');
      const parent = isDriveRoot ? null : path.dirname(target);

      const entries = fs.readdirSync(target, { withFileTypes: true });
      const dirs = [];
      const skip = new Set([
        '$recycle.bin',
        'system volume information',
        'recovery',
        'perflogs',
        '.git',
        'node_modules',
        '$winreagent',
      ]);

      for (const ent of entries) {
        if (ent.isDirectory() && !skip.has(ent.name.toLowerCase()) && !ent.name.startsWith('$')) {
          try {
            const fullPath = path.join(target, ent.name);
            dirs.push({ name: ent.name, fullPath });
          } catch {}
        }
      }

      dirs.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

      res.json({ current: target, parent, isDriveRoot, drives, dirs });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/mkdir', (req, res) => {
    const { parentPath, folderName } = req.body;
    if (!parentPath || !folderName) {
      return res.status(400).json({ error: 'parentPath and folderName are required' });
    }
    const cleanName = folderName.replace(/[<>:"/\\|?*]/g, '').trim();
    if (!cleanName) return res.status(400).json({ error: 'Invalid folder name' });
    const fullPath = path.join(path.resolve(parentPath), cleanName);
    try {
      if (!fs.existsSync(fullPath)) {
        fs.mkdirSync(fullPath, { recursive: true });
      }
      res.json({ success: true, path: fullPath });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/pick-folder', async (req, res) => {
    try {
      const psScript = `
        Add-Type -AssemblyName System.Windows.Forms
        $f = New-Object System.Windows.Forms.FolderBrowserDialog
        $f.Description = 'Select Project Folder for Windows Harness'
        $f.ShowNewFolderButton = $true
        if ($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
          Write-Output $f.SelectedPath
        }
      `;
      const { stdout } = await execPromise(
        `powershell.exe -STA -NoProfile -Command "${psScript.replace(/\n\s*/g, ' ')}"`,
        { timeout: 60000 },
      );
      const selected = stdout.trim();
      if (selected && fs.existsSync(selected)) {
        res.json({ success: true, path: selected });
      } else {
        res.json({ success: false, cancelled: true });
      }
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}
