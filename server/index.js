import express from 'express';
import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import path from 'path';
import fs from 'fs';
import cors from 'cors';
import { spawn, exec } from 'child_process';
import util from 'util';
import { fileURLToPath } from 'url';

const execPromise = util.promisify(exec);

import { configManager } from './config.js';
import { repoUpdater } from './updater.js';
import { maskSecrets } from './lib/security.js';
import { costLedger } from './lib/costLedger.js';
import { ToolRegistry } from './tools/index.js';
import { AgentEngine } from './agentEngine.js';
import { TerminalSession } from './terminal.js';
import { checkpointManager } from './checkpoint.js';
import { browserController } from './browser/browserController.js';
import { generateRepoMap } from './repomap.js';
import { mcpManager } from './mcpManager.js';
import { skillsManager } from './skills/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));

// --- Health / liveness endpoint (excluded from rate limiting) ---
app.get('/healthz', (req, res) => {
  res.json({ ok: true, uptime: process.uptime(), version: '1.1.0', time: new Date().toISOString() });
});

// --- Simple per-IP REST rate limiter (token bucket) ---
const RATE_LIMIT_WINDOW_MS = 60000;
const RATE_LIMIT_MAX_HITS = 600; // 600 req/min per IP cap
const rateBuckets = new Map();
app.use((req, res, next) => {
  const ip = req.ip || req.connection?.remoteAddress || 'unknown';
  const now = Date.now();
  let b = rateBuckets.get(ip);
  if (!b || now - b.resetAt > RATE_LIMIT_WINDOW_MS) {
    b = { hits: 0, resetAt: now };
    rateBuckets.set(ip, b);
  }
  b.hits += 1;
  if (b.hits > RATE_LIMIT_MAX_HITS) {
    return res.status(429).json({ error: 'Too many requests. Please slow down.' });
  }
  next();
});

// Initial settings
const settings = configManager.getSettings();
const activeWorkspace = (settings.currentWorkspace && fs.existsSync(settings.currentWorkspace)) ? settings.currentWorkspace : ROOT_DIR;
const toolRegistry = new ToolRegistry(activeWorkspace);
skillsManager.setWorkspace(activeWorkspace);
const agentEngine = new AgentEngine(toolRegistry, configManager);
let terminalSession = new TerminalSession(activeWorkspace);

// Persistent checkpoints: undo history survives a restart.
checkpointManager.setPersistenceDir(path.join(ROOT_DIR, '.harness-data', 'checkpoints'));

// Start upstream repo auto-updater polling
if (settings.autoUpdateEnabled) {
  repoUpdater.startAutoPolling(settings.autoUpdateIntervalMinutes || 30);
}

// REST API Endpoints

// 1. Status & Overview
app.get('/api/status', async (req, res) => {
  try {
    const upstream = repoUpdater.cachedStatus || await repoUpdater.checkUpdates().catch(() => null);
    res.json({
      name: 'Windows Harness',
      version: '1.1.0',
      activeWorkspace: toolRegistry.workspaceRoot,
      activeProvider: configManager.getSettings().activeProvider,
      activeModel: configManager.getSettings().activeModel,
      permissionMode: configManager.getSettings().permissionMode,
      agentMode: configManager.getSettings().agentMode,
      upstream
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 2. Settings
app.get('/api/settings', (req, res) => {
  res.json(configManager.getSettings());
});

app.post('/api/settings', (req, res) => {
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

// 3. Workspaces
app.get('/api/workspaces', (req, res) => {
  const current = toolRegistry.workspaceRoot;
  const history = configManager.getSettings().workspaceHistory || [current];
  res.json({ current, history });
});

app.post('/api/workspaces', (req, res) => {
  const { path: newPath } = req.body;
  if (!newPath || !fs.existsSync(newPath)) {
    return res.status(400).json({ error: 'Folder does not exist' });
  }
  const resolved = path.resolve(newPath);
  toolRegistry.setWorkspace(resolved);
  terminalSession.resizeCwd(resolved);
  browserController.setWorkspace(resolved);

  const history = Array.from(new Set([resolved, ...(configManager.getSettings().workspaceHistory || [])]));
  configManager.saveSettings({ currentWorkspace: resolved, workspaceHistory: history.slice(0, 10) });

  res.json({ success: true, current: resolved, history });
});

app.post('/api/workspaces/create', (req, res) => {
  const { path: newPath, template } = req.body;
  if (!newPath) return res.status(400).json({ error: 'Folder path is required' });
  const resolved = path.resolve(newPath);
  try {
    if (!fs.existsSync(resolved)) {
      fs.mkdirSync(resolved, { recursive: true });
    }

    const projectName = path.basename(resolved);

    // Optional Starter Template Seeding
    if (template === 'html5' && !fs.existsSync(path.join(resolved, 'index.html'))) {
      fs.writeFileSync(path.join(resolved, 'index.html'), `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8">\n  <title>${projectName}</title>\n  <link rel="stylesheet" href="style.css">\n</head>\n<body>\n  <div id="app">\n    <h1>Hello from ${projectName}</h1>\n    <p>Built with Windows Harness AI Agent.</p>\n  </div>\n  <script src="app.js"></script>\n</body>\n</html>\n`);
      fs.writeFileSync(path.join(resolved, 'style.css'), `body {\n  font-family: system-ui, sans-serif;\n  background: #0f172a;\n  color: #f8fafc;\n  display: flex;\n  justify-content: center;\n  align-items: center;\n  height: 100vh;\n  margin: 0;\n}\n`);
      fs.writeFileSync(path.join(resolved, 'app.js'), `console.log('${projectName} loaded successfully!');\n`);
      fs.writeFileSync(path.join(resolved, 'README.md'), `# ${projectName}\n\nCreated with Windows Harness.\n`);
    } else if (template === 'nodejs' && !fs.existsSync(path.join(resolved, 'package.json'))) {
      fs.writeFileSync(path.join(resolved, 'package.json'), JSON.stringify({
        name: projectName.toLowerCase().replace(/[^a-z0-9_-]/g, '-'),
        version: "1.0.0",
        main: "index.js",
        scripts: { "start": "node index.js" }
      }, null, 2));
      fs.writeFileSync(path.join(resolved, 'index.js'), `console.log('Starting ${projectName}...');\n`);
      fs.writeFileSync(path.join(resolved, 'README.md'), `# ${projectName}\n\nNode.js application created with Windows Harness.\n`);
    } else if (template === 'python' && !fs.existsSync(path.join(resolved, 'main.py'))) {
      fs.writeFileSync(path.join(resolved, 'main.py'), `def main():\n    print("Hello from ${projectName}!")\n\nif __name__ == "__main__":\n    main()\n`);
      fs.writeFileSync(path.join(resolved, 'README.md'), `# ${projectName}\n\nPython project created with Windows Harness.\n`);
    } else if (!fs.existsSync(path.join(resolved, 'README.md'))) {
      fs.writeFileSync(path.join(resolved, 'README.md'), `# ${projectName}\n\nWorkspace created with Windows Harness.\n`);
    }

    toolRegistry.setWorkspace(resolved);
    terminalSession.resizeCwd(resolved);
    browserController.setWorkspace(resolved);

    const history = Array.from(new Set([resolved, ...(configManager.getSettings().workspaceHistory || [])]));
    configManager.saveSettings({ currentWorkspace: resolved, workspaceHistory: history.slice(0, 10) });

    res.json({ success: true, current: resolved, history, message: `Created project at ${resolved}` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Helper to query Windows logical drives
async function getWindowsDrives() {
  try {
    const { stdout } = await execPromise('powershell -NoProfile -Command "Get-CimInstance Win32_LogicalDisk | Select-Object -Property DeviceID, VolumeName | ConvertTo-Json"');
    const parsed = JSON.parse(stdout);
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    return arr.map(d => ({
      path: d.DeviceID + '\\',
      label: `${d.VolumeName || 'Local Disk'} (${d.DeviceID})`
    }));
  } catch (e) {
    return ['C:', 'D:', 'E:', 'F:']
      .filter(letter => fs.existsSync(letter + '\\'))
      .map(letter => ({ path: letter + '\\', label: `Disk (${letter})` }));
  }
}

// 3.1. File System Explorer Endpoints (For visual folder selection)
app.get('/api/fs/drives', async (req, res) => {
  try {
    const drives = await getWindowsDrives();
    res.json(drives);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/fs/dirs', async (req, res) => {
  try {
    let target = req.query.path ? path.resolve(req.query.path) : toolRegistry.workspaceRoot;
    if (!fs.existsSync(target)) {
      target = toolRegistry.workspaceRoot;
    }

    const drives = await getWindowsDrives();
    const parsed = path.parse(target);
    const isDriveRoot = target.toLowerCase() === parsed.root.toLowerCase() || target.endsWith(':\\') || target.endsWith(':\\');
    const parent = isDriveRoot ? null : path.dirname(target);

    const entries = fs.readdirSync(target, { withFileTypes: true });
    const dirs = [];
    const skip = new Set(['$recycle.bin', 'system volume information', 'recovery', 'perflogs', '.git', 'node_modules', '$winreagent']);

    for (const ent of entries) {
      if (ent.isDirectory() && !skip.has(ent.name.toLowerCase()) && !ent.name.startsWith('$')) {
        try {
          const fullPath = path.join(target, ent.name);
          dirs.push({
            name: ent.name,
            fullPath
          });
        } catch (e) {}
      }
    }

    dirs.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

    res.json({
      current: target,
      parent,
      isDriveRoot,
      drives,
      dirs
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/fs/mkdir', (req, res) => {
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

app.post('/api/fs/pick-folder', async (req, res) => {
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
      { timeout: 60000 }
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

// 3.2. GitHub Repository Integration Endpoints
app.post('/api/git/clone', async (req, res) => {
  const { url, destPath } = req.body;
  if (!url) return res.status(400).json({ error: 'GitHub repository URL is required' });

  const cleanUrl = url.trim();
  const repoName = cleanUrl.split('/').pop().replace(/\.git$/i, '') || 'github-project';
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
      maxBuffer: 20 * 1024 * 1024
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
      output: (stdout + '\n' + stderr).trim()
    });
  } catch (err) {
    res.status(500).json({ error: `Git clone failed: ${err.message}` });
  }
});

app.get('/api/git/info', async (req, res) => {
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
    } catch (e) {}

    try {
      const r = await execPromise('git remote get-url origin', { cwd: toolRegistry.workspaceRoot });
      remoteUrl = r.stdout.trim();
    } catch (e) {}

    try {
      const s = await execPromise('git status --short', { cwd: toolRegistry.workspaceRoot });
      status = s.stdout.trim();
    } catch (e) {}

    res.json({
      isGit: true,
      branch,
      remoteUrl,
      status: status || 'Clean'
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/git/pull', async (req, res) => {
  try {
    const { stdout, stderr } = await execPromise('git pull', {
      cwd: toolRegistry.workspaceRoot,
      timeout: 60000
    });
    res.json({ success: true, output: (stdout + '\n' + stderr).trim() });
  } catch (err) {
    res.status(500).json({ error: `Git pull failed: ${err.message}` });
  }
});

app.post('/api/git/push', async (req, res) => {
  try {
    const { stdout, stderr } = await execPromise('git push', {
      cwd: toolRegistry.workspaceRoot,
      timeout: 60000
    });
    res.json({ success: true, output: (stdout + '\n' + stderr).trim() });
  } catch (err) {
    res.status(500).json({ error: `Git push failed: ${err.message}` });
  }
});

// 4. File Explorer & Editor
app.get('/api/files', (req, res) => {
  try {
    const result = toolRegistry.executeTool('list_dir', {
      path: req.query.path || '.',
      recursive: req.query.recursive === 'true',
      maxDepth: 3
    });
    result.then(data => res.json(data)).catch(e => res.status(500).json({ error: e.message }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/file', async (req, res) => {
  const filePath = req.query.path;
  if (!filePath) return res.status(400).json({ error: 'Path is required' });
  try {
    const full = toolRegistry.resolvePath(filePath);
    if (!fs.existsSync(full)) return res.status(404).json({ error: 'File not found' });
    const content = fs.readFileSync(full, 'utf-8');
    res.json({ path: filePath, content });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Binary file streaming for chat images, media, and artifacts
app.get('/api/file/raw', async (req, res) => {
  let filePath = req.query.path;
  if (!filePath) return res.status(400).json({ error: 'Path is required' });
  try {
    // Strip file:// scheme if present
    if (filePath.startsWith('file:///')) filePath = filePath.replace('file:///', '');
    else if (filePath.startsWith('file://')) filePath = filePath.replace('file://', '');

    const full = toolRegistry.resolvePath(filePath);
    if (!fs.existsSync(full)) return res.status(404).json({ error: 'File not found' });
    const stat = fs.statSync(full);
    if (stat.isDirectory()) return res.status(400).json({ error: 'Path is a directory' });

    res.sendFile(path.resolve(full));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/file', async (req, res) => {
  const { path: filePath, content } = req.body;
  if (!filePath || content === undefined) {
    return res.status(400).json({ error: 'Path and content are required' });
  }
  try {
    const result = await toolRegistry.executeTool('write_file', { path: filePath, content });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 5. Git Diff
app.get('/api/diff', async (req, res) => {
  try {
    const result = await toolRegistry.executeTool('git_diff', {});
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 6. Upstream GitHub Repository Sync & Auto-Update
app.get('/api/upstream/status', async (req, res) => {
  try {
    const status = await repoUpdater.checkUpdates();
    res.json(status);
  } catch (err) {
    res.json({
      repoUrl: 'https://github.com/Sanuu7/AndroidHarness',
      hasUpdate: false,
      error: err.message,
      offline: true,
      lastChecked: new Date().toISOString()
    });
  }
});

app.post('/api/upstream/sync', async (req, res) => {
  try {
    const result = await repoUpdater.syncUpstream();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/upstream/diff', async (req, res) => {
  try {
    const diff = await repoUpdater.getDiff();
    res.json({ diff });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 7. Doctor Self-Test
app.get('/api/doctor', async (req, res) => {
  try {
    const result = await toolRegistry.executeTool('doctor', {});
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 8. Sessions & Chat History
const SESSIONS_FILE = path.join(ROOT_DIR, '.harness-data', 'sessions.json');

function loadAllSessions() {
  try {
    if (fs.existsSync(SESSIONS_FILE)) {
      const list = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf-8'));
      if (Array.isArray(list)) {
        // Sort by updatedAt descending
        return list.sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0));
      }
    }
  } catch (e) {}
  return [];
}

function saveAllSessions(sessions) {
  try {
    fs.writeFileSync(SESSIONS_FILE, JSON.stringify(sessions, null, 2), 'utf-8');
  } catch (e) {}
}

app.get('/api/sessions', (req, res) => {
  res.json(loadAllSessions());
});

app.get('/api/sessions/:id', (req, res) => {
  const sessions = loadAllSessions();
  const session = sessions.find(s => s.id === req.params.id);
  if (session) {
    res.json(session);
  } else {
    res.status(404).json({ error: 'Session not found' });
  }
});

app.post('/api/sessions', (req, res) => {
  const { id, title, workspace, messages } = req.body;
  let sessions = loadAllSessions();
  const existingIdx = id ? sessions.findIndex(s => s.id === id) : -1;
  const now = new Date().toISOString();
  const targetId = id || `session_${Date.now()}`;

  if (existingIdx >= 0) {
    sessions[existingIdx] = {
      ...sessions[existingIdx],
      id: targetId,
      title: title || sessions[existingIdx].title,
      workspace: workspace || sessions[existingIdx].workspace,
      messages: messages !== undefined ? messages : sessions[existingIdx].messages,
      updatedAt: now
    };
  } else {
    sessions.unshift({
      id: targetId,
      title: title || 'New Conversation',
      workspace: workspace || toolRegistry.workspaceRoot,
      messages: messages || [],
      createdAt: now,
      updatedAt: now
    });
  }

  saveAllSessions(sessions);
  res.json({ success: true, sessionId: targetId, sessions });
});

app.delete('/api/sessions/:id', (req, res) => {
  let sessions = loadAllSessions();
  sessions = sessions.filter(s => s.id !== req.params.id);
  saveAllSessions(sessions);
  res.json({ success: true, sessions });
});

app.delete('/api/sessions', (req, res) => {
  saveAllSessions([]);
  res.json({ success: true, sessions: [] });
});

const HISTORY_FILE = path.join(ROOT_DIR, '.harness-data', 'chat-history.json');

app.get('/api/history', (req, res) => {
  try {
    if (fs.existsSync(HISTORY_FILE)) {
      const data = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf-8'));
      return res.json(data);
    }
  } catch (e) {}
  res.json({ messages: [] });
});

app.post('/api/history', (req, res) => {
  try {
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(req.body, null, 2), 'utf-8');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/history', (req, res) => {
  try {
    if (fs.existsSync(HISTORY_FILE)) fs.unlinkSync(HISTORY_FILE);
    if (agentEngine && agentEngine.activeRun) {
      agentEngine.cancel();
    }
    res.json({ success: true, message: 'History cleared' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});




// 8.1. Checkpoint Undo
app.post('/api/history/undo', (req, res) => {
  try {
    const result = checkpointManager.rollbackLastTurn();
    if (!result.success) {
      return res.json({ success: false, message: result.message || 'No modifications to undo' });
    }

    // Also pop the last agent turn from chat-history.json if present
    let history = [];
    if (fs.existsSync(HISTORY_FILE)) {
      try {
        const data = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf-8'));
        history = data.messages || [];
        // Pop back to the last user message or remove the last assistant message
        while (history.length > 0 && history[history.length - 1].role !== 'user') {
          history.pop();
        }
        if (history.length > 0) {
          history.pop(); // remove user message too so turn is fully rolled back
        }
        fs.writeFileSync(HISTORY_FILE, JSON.stringify({ messages: history }, null, 2), 'utf-8');
      } catch (e) {}
    }

    res.json({
      success: true,
      turnId: result.turnId,
      timestamp: result.timestamp,
      reverted: result.reverted,
      remainingMessages: history.length
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 8.2. History Micro-Compaction
app.post('/api/history/compact', (req, res) => {
  try {
    if (!fs.existsSync(HISTORY_FILE)) {
      return res.json({ success: true, message: 'History is empty', compacted: 0 });
    }

    const data = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf-8'));
    const messages = data.messages || [];
    if (messages.length <= 4) {
      return res.json({ success: true, message: 'History is already compact', compacted: 0, messages });
    }

    let tokensSavedEst = 0;
    // Keep the last 4 messages intact, compact older tool responses
    const cutoff = messages.length - 4;
    for (let i = 0; i < cutoff; i++) {
      const msg = messages[i];
      if (msg.role === 'tool' && typeof msg.content === 'string' && msg.content.length > 300) {
        const origLen = msg.content.length;
        const preview = msg.content.slice(0, 160).replace(/\n/g, ' ');
        msg.content = `[Output compacted to save context: ${preview}... (${origLen} chars total)]`;
        tokensSavedEst += Math.round((origLen - msg.content.length) / 4);
      } else if (msg.role === 'assistant' && msg.thinking && msg.thinking.length > 200) {
        const origLen = msg.thinking.length;
        msg.thinking = msg.thinking.slice(0, 150) + '... [older reasoning compacted]';
        tokensSavedEst += Math.round((origLen - msg.thinking.length) / 4);
      }
    }

    fs.writeFileSync(HISTORY_FILE, JSON.stringify({ messages }, null, 2), 'utf-8');
    res.json({
      success: true,
      compactedCount: cutoff,
      tokensSavedEst,
      messages
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 8.3. Token & Cost Stats
app.get('/api/history/stats', (req, res) => {
  try {
    let messages = [];
    if (fs.existsSync(HISTORY_FILE)) {
      const data = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf-8'));
      messages = data.messages || [];
    }

    let charCount = 0;
    for (const msg of messages) {
      if (msg.content) charCount += (typeof msg.content === 'string' ? msg.content.length : JSON.stringify(msg.content).length);
      if (msg.thinking) charCount += msg.thinking.length;
      if (msg.toolCalls) charCount += JSON.stringify(msg.toolCalls).length;
    }

    const estimatedTokens = Math.round(charCount / 4);
    const maxTokens = 128000;
    const percentUsed = Math.min(100, Math.round((estimatedTokens / maxTokens) * 100));

    res.json({
      messageCount: messages.length,
      estimatedTokens,
      maxTokens,
      percentUsed,
      canUndo: checkpointManager.canUndo(),
      lastModifiedFiles: checkpointManager.getLastCheckpointFiles()
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 8.4. AGENTS.md Init & Stack Scanner
app.post('/api/agents/init', async (req, res) => {
  const wsRoot = toolRegistry.workspaceRoot;
  const agentsMdPath = path.join(wsRoot, 'AGENTS.md');

  try {
    const projectName = path.basename(wsRoot);
    let files = [];
    try {
      files = fs.readdirSync(wsRoot);
    } catch (e) {}

    let techStack = [];
    let runCommands = [];
    let testCommands = [];

    const hasPkg = fs.existsSync(path.join(wsRoot, 'package.json'));
    const hasPy = fs.existsSync(path.join(wsRoot, 'requirements.txt')) || fs.existsSync(path.join(wsRoot, 'pyproject.toml'));
    const hasCargo = fs.existsSync(path.join(wsRoot, 'Cargo.toml'));
    const hasGo = fs.existsSync(path.join(wsRoot, 'go.mod'));
    const hasCsProj = files.some(f => f.endsWith('.csproj') || f.endsWith('.sln'));

    if (hasPkg) {
      techStack.push('Node.js / JavaScript / TypeScript');
      try {
        const pkg = JSON.parse(fs.readFileSync(path.join(wsRoot, 'package.json'), 'utf-8'));
        if (pkg.scripts) {
          if (pkg.scripts.start) runCommands.push(`- Start: \`npm start\` or \`npm run start\``);
          if (pkg.scripts.dev) runCommands.push(`- Dev: \`npm run dev\``);
          if (pkg.scripts.build) runCommands.push(`- Build: \`npm run build\``);
          if (pkg.scripts.test) testCommands.push(`- Test: \`npm test\``);
          if (pkg.scripts.lint) testCommands.push(`- Lint: \`npm run lint\``);
        }
      } catch (e) {}
    }
    if (hasPy) {
      techStack.push('Python');
      runCommands.push('- Run: `python main.py`');
      testCommands.push('- Test: `pytest`');
    }
    if (hasCargo) {
      techStack.push('Rust');
      runCommands.push('- Build: `cargo build`');
      testCommands.push('- Test: `cargo test`');
    }
    if (hasGo) {
      techStack.push('Go');
      runCommands.push('- Run: `go run .`');
      testCommands.push('- Test: `go test ./...`');
    }
    if (hasCsProj) {
      techStack.push('C# / .NET');
      runCommands.push('- Build: `dotnet build`');
      testCommands.push('- Test: `dotnet test`');
    }
    if (techStack.length === 0) {
      techStack.push('General / Multi-language');
    }

    const content = `# AGENTS.md — Development Rules for ${projectName}

> This file provides project context, build commands, and architectural rules for Windows Harness AI Agent.

## 1. Project Overview
- **Project Name:** ${projectName}
- **Primary Environment:** Microsoft Windows (PowerShell)
- **Tech Stack:** ${techStack.join(', ')}

## 2. Common Commands
${runCommands.length > 0 ? runCommands.join('\n') : '- Build/Run: Check project documentation'}
${testCommands.length > 0 ? testCommands.join('\n') : '- Test: Add project tests'}

## 3. Code & Architecture Guidelines
- Always explore files using \`search_files\` or \`grep\` before making changes.
- Prefer \`edit_file\` for targeted updates; use \`write_file\` when creating new components.
- Run tests or builds via \`shell\` to verify changes before completing tasks.
- Keep components modular and maintainable.
- Respect existing code formatting and styling conventions.

## 4. Windows Development Specifics
- Shell commands run in \`powershell.exe\`. Use valid PowerShell syntax.
- Paths should use forward slashes or standard Windows relative paths.
`;

    checkpointManager.recordBeforeEdit(agentsMdPath);
    fs.writeFileSync(agentsMdPath, content, 'utf-8');
    checkpointManager.commitTurn();

    res.json({
      success: true,
      path: 'AGENTS.md',
      content,
      message: `Generated AGENTS.md for ${projectName}`
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 8.5. Aider-Inspired AST & Symbol-Level Repo Map Generator
app.get('/api/agents/repomap', (req, res) => {
  try {
    const wsRoot = toolRegistry.workspaceRoot;
    const depth = parseInt(req.query.depth) || 3;
    const targetSubpath = req.query.path || '.';
    const mapResult = generateRepoMap(wsRoot, { path: targetSubpath, maxDepth: depth });
    res.json(mapResult);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 8.6. Git Endpoints (Aider-Inspired Auto-Commit & Workspace Diffing)
app.get('/api/git/status', async (req, res) => {
  try {
    const wsRoot = toolRegistry.workspaceRoot;
    const { stdout } = await execPromise('git status --short --branch', { cwd: wsRoot });
    res.json({ status: stdout.trim() || '## clean' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/git/diff', async (req, res) => {
  try {
    const wsRoot = toolRegistry.workspaceRoot;
    const unstaged = await execPromise('git diff', { cwd: wsRoot }).catch(() => ({ stdout: '' }));
    const staged = await execPromise('git diff --cached', { cwd: wsRoot }).catch(() => ({ stdout: '' }));
    const combined = [
      staged.stdout ? `=== STAGED CHANGES ===\n${staged.stdout}` : '',
      unstaged.stdout ? `=== UNSTAGED CHANGES ===\n${unstaged.stdout}` : ''
    ].filter(Boolean).join('\n\n');
    res.json({ diff: combined.trim() || 'No changes detected in workspace.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/git/commit/auto', async (req, res) => {
  try {
    const wsRoot = toolRegistry.workspaceRoot;
    const statusRes = await execPromise('git status --short', { cwd: wsRoot });
    const statusLines = statusRes.stdout.trim().split('\n').filter(Boolean);

    if (statusLines.length === 0) {
      return res.json({ success: false, message: 'Working tree is clean. Nothing to commit.' });
    }

    // Extract changed file names to synthesize a high-quality conventional commit
    const changedFiles = statusLines.map(l => l.slice(3).trim());
    let scope = 'workspace';
    let type = 'feat';

    if (changedFiles.some(f => f.includes('server/agentEngine') || f.includes('persona') || f.includes('mode'))) {
      scope = 'agent';
      type = 'feat';
    } else if (changedFiles.some(f => f.includes('browser') || f.includes('puppeteer'))) {
      scope = 'browser';
      type = 'feat';
    } else if (changedFiles.some(f => f.includes('tools'))) {
      scope = 'tools';
      type = 'feat';
    } else if (changedFiles.some(f => f.includes('test') || f.includes('spec'))) {
      scope = 'test';
      type = 'test';
    } else if (changedFiles.some(f => f.endsWith('.md'))) {
      scope = 'docs';
      type = 'docs';
    } else if (changedFiles.some(f => f.includes('public/') || f.endsWith('.css') || f.endsWith('.html'))) {
      scope = 'ui';
      type = 'feat';
    }

    // Synthesize concise summary
    let summary = req.body?.message;
    if (!summary) {
      if (changedFiles.length === 1) {
        summary = `update ${path.basename(changedFiles[0])}`;
      } else {
        const primary = path.basename(changedFiles[0]);
        summary = `update ${primary} and ${changedFiles.length - 1} related files`;
      }
    }

    const commitMessage = `${type}(${scope}): ${summary}`;

    // Stage all changes
    await execPromise('git add -A', { cwd: wsRoot });
    const commitRes = await execPromise(`git commit -m "${commitMessage.replace(/"/g, '\\"')}"`, { cwd: wsRoot });

    res.json({
      success: true,
      commitMessage,
      output: commitRes.stdout.trim()
    });
  } catch (err) {
    res.status(500).json({ error: `Auto-commit failed: ${err.message}` });
  }
});

// 8.7. MCP (Model Context Protocol) Server Hub (Cline & OpenHands Compatible)
app.get('/api/mcp/servers', (req, res) => {
  try {
    const servers = mcpManager.getServers();
    res.json(servers);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/mcp/servers', (req, res) => {
  try {
    const created = mcpManager.addServer(req.body);
    res.json(created);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/mcp/servers/:id', (req, res) => {
  try {
    const updated = mcpManager.updateServer(req.params.id, req.body);
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/mcp/servers/:id/toggle', (req, res) => {
  try {
    const updated = mcpManager.toggleServer(req.params.id, req.body.enabled);
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/mcp/servers/:id', (req, res) => {
  try {
    const result = mcpManager.deleteServer(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Live MCP connection endpoints
app.post('/api/mcp/connect/:id', async (req, res) => {
  try {
    const result = await mcpManager.connectServer(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/mcp/disconnect/:id', async (req, res) => {
  try {
    const result = await mcpManager.disconnectServer(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/mcp/connect-all', async (req, res) => {
  try {
    const results = await mcpManager.connectEnabled();
    res.json({ results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/mcp/tools', async (req, res) => {
  try {
    const tools = await mcpManager.listAvailableTools();
    res.json({ tools });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/mcp/call', async (req, res) => {
  try {
    const { serverId, tool, args } = req.body || {};
    if (!serverId || !tool) {
      return res.status(400).json({ error: 'serverId and tool are required' });
    }
    const content = await mcpManager.callServerTool(serverId, tool, args || {});
    res.json({ success: true, content });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Token usage & cost ledger endpoints
app.get('/api/cost', (req, res) => {
  try {
    res.json(costLedger.status());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/cost/record', (req, res) => {
  try {
    const entry = costLedger.record(req.body || {});
    res.json({ success: true, entry });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/cost', (req, res) => {
  try {
    costLedger.reset();
    res.json({ success: true, message: 'Cost ledger cleared' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 8.8. Skills Library & Custom Skills Manager
app.get('/api/skills', (req, res) => {
  try {
    skillsManager.setWorkspace(toolRegistry.workspaceRoot);
    const skills = skillsManager.getAllSkills();
    res.json({ skills, count: skills.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/skills/:id', (req, res) => {
  try {
    skillsManager.setWorkspace(toolRegistry.workspaceRoot);
    const skill = skillsManager.getSkill(req.params.id);
    if (!skill) return res.status(404).json({ error: 'Skill not found' });
    res.json(skill);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/skills', (req, res) => {
  try {
    const created = skillsManager.createCustomSkill(req.body);
    res.json({ success: true, skill: created });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/skills/import', async (req, res) => {
  try {
    const imported = await skillsManager.importSkill(req.body);
    res.json({ success: true, skill: imported });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/skills/:id', (req, res) => {
  try {
    const result = skillsManager.deleteCustomSkill(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 8.9. Direct Tool Execution (Diagnostic, Testing, Linter & Security triggers)
app.post('/api/tools/execute', async (req, res) => {
  const toolName = req.body.tool || req.body.name;
  const args = req.body.args || {};
  if (!toolName) return res.status(400).json({ error: 'Tool name is required' });
  try {
    const result = await toolRegistry.executeTool(toolName, args, {
      fullAccess: configManager.getSettings().permissionMode === 'FULL_ACCESS'
    });
    res.json({ success: true, tool: toolName, result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Favicon route
app.get('/favicon.ico', (req, res) => {
  const icoPath = path.join(ROOT_DIR, 'public', 'favicon.ico');
  if (fs.existsSync(icoPath)) {
    res.sendFile(icoPath);
  } else {
    res.status(204).end();
  }
});

// 9. Dedicated Browser Endpoints (Ported from AndroidHarness repowiki/42)
app.get('/api/browser/state', (req, res) => {
  const latestPath = path.join(toolRegistry.workspaceRoot, '.harness', 'screenshots', 'latest.png');
  res.json({
    ...browserController.latestState,
    hasScreenshot: fs.existsSync(latestPath)
  });
});

app.get('/api/browser/preview', (req, res) => {
  if (browserController.lastFrameData) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Content-Type', 'image/jpeg');
    return res.send(Buffer.from(browserController.lastFrameData, 'base64'));
  }
  const latestPath = path.join(toolRegistry.workspaceRoot, '.harness', 'screenshots', 'latest.png');
  if (fs.existsSync(latestPath)) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Content-Type', 'image/png');
    return res.sendFile(latestPath);
  }
  // Return 1x1 transparent png placeholder if no screenshot captured yet
  const blankPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
  res.setHeader('Content-Type', 'image/png');
  res.send(blankPng);
});

app.get('/api/browser/logs', (req, res) => {
  res.json({ logs: browserController.consoleLogs });
});

app.post('/api/browser/navigate', async (req, res) => {
  try {
    const result = await browserController.navigate(req.body.url);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/click', async (req, res) => {
  try {
    const result = await browserController.click({ id: req.body.id, selector: req.body.selector });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/back', async (req, res) => {
  try {
    const result = await browserController.back();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/forward', async (req, res) => {
  try {
    const result = await browserController.forward();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/refresh', async (req, res) => {
  try {
    const result = await browserController.refresh();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/screenshot', async (req, res) => {
  try {
    const result = await browserController.screenshot();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/browser/mode', (req, res) => {
  res.json({ headless: browserController.isHeadless });
});

app.post('/api/browser/mode', async (req, res) => {
  try {
    const headless = req.body.headless !== false;
    const result = await browserController.setHeadlessMode(headless);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Interactive Browser Viewport Endpoints
app.post('/api/browser/click-coords', async (req, res) => {
  try {
    const { x, y, button, clickCount } = req.body;
    const result = await browserController.clickCoords({ x, y, button, clickCount });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/mouse', async (req, res) => {
  try {
    const result = await browserController.dispatchMouseEvent(req.body);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/key-event', async (req, res) => {
  try {
    const result = await browserController.dispatchKeyEvent(req.body);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/paste', async (req, res) => {
  try {
    const result = await browserController.pasteText(req.body);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/browser/selection', async (req, res) => {
  try {
    const result = await browserController.getSelection();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/screencast/start', async (req, res) => {
  try {
    const result = await browserController.startScreencast(req.body);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/screencast/stop', async (req, res) => {
  try {
    const result = await browserController.stopScreencast();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/browser/frame', (req, res) => {
  if (browserController.lastFrameData) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Content-Type', 'image/jpeg');
    return res.send(Buffer.from(browserController.lastFrameData, 'base64'));
  }
  res.redirect('/api/browser/preview');
});

app.post('/api/browser/type', async (req, res) => {
  try {
    const { text, pressEnter } = req.body;
    const result = await browserController.typeText({ text, pressEnter });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/scroll', async (req, res) => {
  try {
    const { direction, amount } = req.body;
    const result = await browserController.scroll({ direction, amount });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/select', async (req, res) => {
  try {
    const { id, selector, value } = req.body;
    const result = await browserController.selectOption({ id, selector, value });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/key', async (req, res) => {
  try {
    const { keys } = req.body;
    const result = await browserController.keyCombination({ keys });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/browser/text', async (req, res) => {
  try {
    const { selector, include_links, max_length } = req.query;
    const result = await browserController.getText({
      selector,
      include_links: include_links !== 'false',
      max_length: max_length ? Number(max_length) : 8000
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/browser/proxy', async (req, res) => {
  const target = req.query.url;
  if (!target || !target.startsWith('http')) return res.status(400).send('Invalid url');
  try {
    const fetchResp = await fetch(target, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
      }
    });
    let html = await fetchResp.text();
    const baseTag = `<base href="${target}">`;
    html = html.replace(/<head>/i, `<head>${baseTag}`);
    res.removeHeader('X-Frame-Options');
    res.removeHeader('Content-Security-Policy');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch (e) {
    res.status(500).send(`Proxy error: ${e.message}`);
  }
});

// 10. Live Model Catalog Fetcher (Upstream Port of HarnessProvider.parseKiloCatalog)
app.all('/api/providers/catalog', async (req, res) => {
  const providerId = req.query.provider || req.body?.provider || 'harness';
  const settings = configManager.getSettings();
  const provider = settings.providers[providerId] || settings.providers.harness;

  // Extract any real-time form inputs passed from client
  const inputApiKey = req.body?.apiKey !== undefined ? req.body.apiKey : req.query.apiKey;
  const inputBaseUrl = req.body?.baseUrl !== undefined ? req.body.baseUrl : req.query.baseUrl;
  const inputHeaders = req.body?.customHeaders !== undefined ? req.body.customHeaders : req.query.customHeaders;

  const effectiveApiKey = (inputApiKey !== undefined ? String(inputApiKey) : (provider?.apiKey || '')).trim();
  let effectiveBaseUrl = (inputBaseUrl !== undefined && String(inputBaseUrl).trim())
    ? String(inputBaseUrl).trim()
    : (provider?.baseUrl || '').trim();

  try {
    if (providerId === 'kilo' || providerId === 'harness') {
      const resp = await fetch('https://api.kilo.ai/api/gateway/models', {
        headers: {
          'User-Agent': 'WindowsHarness/1.0',
          'Authorization': 'Bearer harness-keyless'
        }
      });
      if (resp.ok) {
        const data = await resp.json();
        const rawList = data.data || [];
        // Upstream filter: isFree == true and supported_parameters contains 'tools'
        const freeModels = rawList.filter(m => {
          const isFree = m.isFree === true || m.id === 'kilo-auto/free' || (m.pricing && m.pricing.prompt === 0);
          const hasTools = Array.isArray(m.supported_parameters) ? m.supported_parameters.includes('tools') : true;
          return isFree && hasTools;
        }).map(m => ({
          id: m.id,
          name: m.name || m.id,
          contextLength: m.context_length || 128000,
          note: 'Kilo · ~200 req/hr per IP (Free Keyless)'
        }));

        const list = [
          { id: 'kilo-auto/free', name: 'Kilo Auto (Free Router)', note: 'Kilo · ~200 req/hr per IP' },
          ...freeModels.filter(m => m.id !== 'kilo-auto/free'),
          { id: 'openai-fast', name: 'Pollinations Fast', note: 'Pollinations · ~4 req/min per IP' }
        ];
        return res.json({ provider: providerId, models: list });
      }
    }

    if (providerId === 'openrouter') {
      const resp = await fetch('https://openrouter.ai/api/v1/models', {
        headers: { 'User-Agent': 'WindowsHarness/1.0' }
      });
      if (resp.ok) {
        const data = await resp.json();
        const rawList = data.data || [];
        const freeModels = rawList
          .filter(m => m.id.endsWith(':free') || (m.pricing && Number(m.pricing.prompt) === 0))
          .map(m => ({
            id: m.id,
            name: m.name || m.id,
            contextLength: m.context_length,
            note: 'OpenRouter Free Model'
          }));
        if (freeModels.length > 0) {
          return res.json({ provider: 'openrouter', models: freeModels });
        }
      }
    }

    if (providerId === 'ollama') {
      const resp = await fetch('http://localhost:11434/api/tags').catch(() => null);
      if (resp && resp.ok) {
        const data = await resp.json();
        const models = (data.models || []).map(m => ({
          id: m.name,
          name: m.name,
          note: 'Local Offline'
        }));
        return res.json({ provider: 'ollama', models });
      }
    }

    const isCustomProvider = providerId === 'custom' ||
      Boolean(provider?.isCustom) ||
      String(providerId).startsWith('custom') ||
      (!['harness', 'kilo', 'openrouter', 'pollinations', 'ollama', 'lmstudio', 'groq', 'deepseek', 'openai', 'anthropic', 'gemini'].includes(providerId) && provider?.type === 'OPENAI_COMPAT');

    if (isCustomProvider) {
      if (!effectiveBaseUrl) {
        effectiveBaseUrl = 'https://api.openai.com/v1';
      }

      const cleanBase = effectiveBaseUrl.replace(/\/+$/, '');
      const endpointsToTry = [];
      if (cleanBase.endsWith('/v1')) {
        endpointsToTry.push(`${cleanBase}/models`);
        endpointsToTry.push(`${cleanBase.slice(0, -3)}/models`);
      } else {
        endpointsToTry.push(`${cleanBase}/v1/models`);
        endpointsToTry.push(`${cleanBase}/models`);
      }

      const headers = {
        'User-Agent': 'WindowsHarness/1.0',
        'Accept': 'application/json'
      };
      if (effectiveApiKey) {
        headers['Authorization'] = effectiveApiKey.startsWith('Bearer ') ? effectiveApiKey : `Bearer ${effectiveApiKey}`;
      }

      const rawHeaders = inputHeaders !== undefined ? inputHeaders : provider?.customHeaders;
      if (rawHeaders) {
        let extra = rawHeaders;
        if (typeof extra === 'string') {
          try { extra = JSON.parse(extra); } catch (e) {}
        }
        if (typeof extra === 'object' && extra !== null) {
          Object.assign(headers, extra);
        }
      }

      let lastError = null;
      for (const endpoint of endpointsToTry) {
        try {
          const resp = await fetch(endpoint, { headers, signal: AbortSignal.timeout(8000) });
          if (!resp.ok) {
            const errText = await resp.text().catch(() => '');
            if (resp.status === 401 || resp.status === 403) {
              return res.json({
                provider: providerId,
                models: [],
                error: `Authentication failed (HTTP ${resp.status}): Invalid API Key or Unauthorized`
              });
            }
            lastError = `HTTP ${resp.status}: ${errText.slice(0, 100)}`;
            continue;
          }

          const data = await resp.json();
          const rawList = Array.isArray(data) ? data : (data.data || []);
          const models = rawList.map(m => {
            const id = typeof m === 'string' ? m : (m.id || m.name || '');
            const name = typeof m === 'string' ? m : (m.name || m.id || '');
            const note = m.owned_by ? `Owned by ${m.owned_by}` : 'Custom Endpoint';
            return { id, name, note };
          }).filter(m => m.id);

          if (models.length > 0) {
            models.sort((a, b) => a.id.localeCompare(b.id));
            return res.json({ provider: providerId, models, count: models.length });
          }
        } catch (e) {
          lastError = e.message;
        }
      }

      return res.json({
        provider: providerId,
        models: [],
        error: lastError || 'No models returned from endpoint'
      });
    }

    res.json({ provider: providerId, models: provider?.models || [] });
  } catch (err) {
    console.warn(`Catalog refresh fallback for ${providerId}:`, err.message);
    res.json({ provider: providerId, models: provider?.models || [], note: 'Using cached models' });
  }
});

// Serve Generated Interactive Artifacts
app.use('/api/artifacts', express.static(path.join(toolRegistry.workspaceRoot, '.harness', 'artifacts')));

// Serve Frontend Static Files
app.use(express.static(path.join(ROOT_DIR, 'public'), {
  etag: false,
  maxAge: 0,
  setHeaders: (res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  }
}));

// Fallback for unmatched API routes
app.use('/api/*', (req, res) => {
  console.log(`[HTTP 404] API route not found: ${req.method} ${req.originalUrl}`);
  res.status(404).json({ error: `Endpoint ${req.originalUrl} not found` });
});

// Create HTTP and WebSocket server
const server = http.createServer(app);

// Allowed origins for WebSocket connections (localhost / loopback only).
const ALLOWED_WS_ORIGINS = new Set([
  'http://localhost:38888',
  'http://127.0.0.1:38888',
  'http://localhost',
  'http://127.0.0.1'
]);
const wss = new WebSocketServer({
  server,
  verifyClient: (info, cb) => {
    const origin = info.origin || '';
    const host = info.req?.headers?.host || '';
    const isLoopback = /^(127\.0\.0\.1|localhost|::1)(:\d+)?$/.test(host);
    const originOk = origin === '' || ALLOWED_WS_ORIGINS.has(origin) || origin.includes('localhost') || origin.includes('127.0.0.1');
    cb(isLoopback && originOk);
  }
});

// Broadcast helper
function broadcast(type, payload) {
  const msg = JSON.stringify({ type, payload });
  wss.clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(msg);
    }
  });
}

// Forward repo update notifications
repoUpdater.on('update-available', (status) => {
  broadcast('upstream_update_available', status);
});

// Terminal output forwarding (with live secret masking)
terminalSession.on('data', (data) => {
  broadcast('term_output', { data: maskSecrets(data) });
});

// Dedicated browser state, screencast & logs forwarding
browserController.on('state_changed', (state) => {
  broadcast('browser_state_changed', state);
});
browserController.on('screencast_frame', (frame) => {
  broadcast('browser_frame', {
    data: frame.data,
    metadata: frame.metadata,
    timestamp: frame.timestamp
  });
});
browserController.on('console_log', (log) => {
  broadcast('browser_console_log', log);
});

// WebSocket message handling
wss.on('connection', (ws) => {
  ws.on('message', async (raw) => {
    try {
      const data = JSON.parse(raw);
      const { type, payload } = data;

      if (type === 'start_run') {
        // Wire engine events directly to websocket
        const onText = (e) => ws.send(JSON.stringify({ type: 'agent_text', payload: maskSecrets(e) }));
        const onThinking = (e) => ws.send(JSON.stringify({ type: 'agent_thinking', payload: maskSecrets(e) }));
        const onToolStart = (e) => ws.send(JSON.stringify({ type: 'agent_tool_start', payload: e }));
        const onToolFinish = (e) => ws.send(JSON.stringify({ type: 'agent_tool_finish', payload: e }));
        const onApproval = (e) => ws.send(JSON.stringify({ type: 'agent_approval_needed', payload: e }));
        const onQuestion = (e) => ws.send(JSON.stringify({ type: 'agent_question_needed', payload: e }));
        const onFinished = (e) => ws.send(JSON.stringify({ type: 'agent_run_finished', payload: e }));
        const onError = (e) => ws.send(JSON.stringify({ type: 'agent_error', payload: e }));

        agentEngine.on('text_delta', onText);
        agentEngine.on('thinking_delta', onThinking);
        agentEngine.on('tool_started', onToolStart);
        agentEngine.on('tool_finished', onToolFinish);
        agentEngine.on('approval_needed', onApproval);
        agentEngine.on('question_needed', onQuestion);
        agentEngine.on('run_finished', onFinished);
        agentEngine.on('error', onError);

        try {
          await agentEngine.run({
            sessionId: payload.sessionId || 'session_1',
            prompt: payload.prompt,
            history: payload.history || [],
            workspaceRoot: toolRegistry.workspaceRoot,
            permissionMode: payload.permissionMode,
            agentMode: payload.agentMode,
            providerConfig: payload.providerConfig,
            activeModel: payload.activeModel,
            onApprovalNeeded: true,
            onQuestionNeeded: true
          });
        } catch (e) {
          ws.send(JSON.stringify({ type: 'agent_error', payload: { message: e.message } }));
        } finally {
          agentEngine.off('text_delta', onText);
          agentEngine.off('thinking_delta', onThinking);
          agentEngine.off('tool_started', onToolStart);
          agentEngine.off('tool_finished', onToolFinish);
          agentEngine.off('approval_needed', onApproval);
          agentEngine.off('question_needed', onQuestion);
          agentEngine.off('run_finished', onFinished);
          agentEngine.off('error', onError);
        }
      } else if (type === 'cancel_run') {
        agentEngine.cancel();
      } else if (type === 'resolve_approval') {
        agentEngine.resolveApproval(payload.approved);
      } else if (type === 'resolve_question') {
        agentEngine.resolveQuestion(payload.answer);
      } else if (type === 'term_input') {
        terminalSession.write(payload.input);
      } else if (type === 'browser_start_screencast') {
        await browserController.startScreencast(payload || {});
        if (browserController.lastFrameData && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({
            type: 'browser_frame',
            payload: { data: browserController.lastFrameData, timestamp: Date.now() }
          }));
        }
      } else if (type === 'browser_stop_screencast') {
        await browserController.stopScreencast();
      } else if (type === 'browser_mouse_event') {
        const result = await browserController.dispatchMouseEvent(payload || {});
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'browser_mouse_ack', payload: result }));
        }
      } else if (type === 'browser_key_event') {
        const result = await browserController.dispatchKeyEvent(payload || {});
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'browser_key_ack', payload: result }));
        }
      } else if (type === 'browser_paste') {
        const result = await browserController.pasteText(payload || {});
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'browser_paste_ack', payload: result }));
        }
      }
    } catch (err) {
      console.error('WebSocket message handling error:', err);
    }
  });
});

const PORT = process.env.PORT || 38888;
server.listen(PORT, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${PORT}`;
  console.log(`====================================================`);
  console.log(`🚀 Windows Harness Server running at ${url}`);
  console.log(`📂 Active Workspace: ${toolRegistry.workspaceRoot}`);
  console.log(`🔄 Upstream Repo: https://github.com/Sanuu7/AndroidHarness`);
  console.log(`====================================================`);

  // If launched with --launch, open Microsoft Edge in App Mode
  if (process.argv.includes('--launch')) {
    launchEdgeApp(url);
  }
});

function launchEdgeApp(url) {
  const edgePaths = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ];
  let edgeExe = edgePaths.find(p => fs.existsSync(p));

  const profileDir = path.join(ROOT_DIR, '.harness-data', 'browser-profile');
  if (edgeExe) {
    console.log(`🌐 Launching Windows Harness App Window via Microsoft Edge...`);
    spawn(edgeExe, [
      `--app=${url}`,
      `--user-data-dir=${profileDir}`,
      '--window-size=1400,880'
    ], { detached: true, stdio: 'ignore' });
  } else {
    // Fallback: open default browser
    spawn('cmd.exe', ['/c', 'start', url], { detached: true, stdio: 'ignore' });
  }
}

// Process safety: Prevent unexpected crashes from background timers or network failures
process.on('uncaughtException', (err) => {
  console.error('Unhandled Exception caught by server process:', err);
});

process.on('unhandledRejection', (reason) => {
  console.warn('Unhandled Promise Rejection caught by server process:', reason);
});

// --- Graceful shutdown ---
let shuttingDown = false;
async function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\nReceived ${signal}. Shutting down gracefully...`);
  const closeTasks = [];
  // Stop accepting new WS connections
  closeTasks.push(new Promise((resolve) => {
    try { wss.close(() => resolve()); } catch (e) { resolve(); }
  }));
  // Close the HTTP server
  closeTasks.push(new Promise((resolve) => {
    try { server.close(() => resolve()); } catch (e) { resolve(); }
  }));
  // Close terminal session
  closeTasks.push(new Promise((resolve) => {
    try { terminalSession.destroy(); } catch (e) {}
    resolve();
  }));
  // Close the browser (if any)
  closeTasks.push(new Promise((resolve) => {
    (async () => {
      try { await browserController.close?.(); } catch (e) {}
      resolve();
    })();
  }));
  // Stop upstream polling
  try { repoUpdater.stopAutoPolling?.(); } catch (e) {}
  // Close live MCP clients
  closeTasks.push(new Promise((resolve) => {
    (async () => {
      try { await mcpManager.closeAll(); } catch (e) {}
      resolve();
    })();
  }));
  await Promise.all(closeTasks);
  // Hard-exit after a short grace period in case anything is stuck
  setTimeout(() => process.exit(0), 1500);
}
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

