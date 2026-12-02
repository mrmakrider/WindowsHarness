/**
 * routes/workspaces.routes.js
 *
 * Workspaces endpoints, extracted from server/index.js. toolRegistry and
 * terminalSession are instances constructed inside server/index.js and are
 * injected; browserController and configManager are module-level singletons and
 * are imported directly.
 */
import { Router } from 'express';
import path from 'path';
import fs from 'fs';
import { browserController } from '../browser/browserController.js';
import { configManager, configStore } from '../config.js';

export function createWorkspacesRouter({ toolRegistry, terminalSession }) {
  const router = Router();

  const resolveManager = req => {
    if (req.scope?.dataDir) {
      return configStore.getForUser(req.scope.userId, req.scope.dataDir);
    }
    return configManager;
  };

  router.get('/', (req, res) => {
    const mgr = resolveManager(req);
    const current = mgr.getSettings().currentWorkspace || toolRegistry.workspaceRoot;
    const history = mgr.getSettings().workspaceHistory || [current];
    res.json({ current, history });
  });

  router.post('/', (req, res) => {
    const { path: newPath } = req.body;
    if (!newPath || !fs.existsSync(newPath)) {
      return res.status(400).json({ error: 'Folder does not exist' });
    }
    const resolved = path.resolve(newPath);
    toolRegistry.setWorkspace(resolved);
    terminalSession.resizeCwd(resolved);
    browserController.setWorkspace(resolved);

    const mgr = resolveManager(req);
    const history = Array.from(new Set([resolved, ...(mgr.getSettings().workspaceHistory || [])]));
    mgr.saveSettings({ currentWorkspace: resolved, workspaceHistory: history.slice(0, 10) });

    res.json({ success: true, current: resolved, history });
  });

  router.post('/create', (req, res) => {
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
        fs.writeFileSync(
          path.join(resolved, 'index.html'),
          `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8">\n  <title>${projectName}</title>\n  <link rel="stylesheet" href="style.css">\n</head>\n<body>\n  <div id="app">\n    <h1>Hello from ${projectName}</h1>\n    <p>Built with Windows Harness AI Agent.</p>\n  </div>\n  <script src="app.js"></script>\n</body>\n</html>\n`,
        );
        fs.writeFileSync(
          path.join(resolved, 'style.css'),
          `body {\n  font-family: system-ui, sans-serif;\n  background: #0f172a;\n  color: #f8fafc;\n  display: flex;\n  justify-content: center;\n  align-items: center;\n  height: 100vh;\n  margin: 0;\n}\n`,
        );
        fs.writeFileSync(path.join(resolved, 'app.js'), `console.log('${projectName} loaded successfully!');\n`);
        fs.writeFileSync(path.join(resolved, 'README.md'), `# ${projectName}\n\nCreated with Windows Harness.\n`);
      } else if (template === 'nodejs' && !fs.existsSync(path.join(resolved, 'package.json'))) {
        fs.writeFileSync(
          path.join(resolved, 'package.json'),
          JSON.stringify(
            {
              name: projectName.toLowerCase().replace(/[^a-z0-9_-]/g, '-'),
              version: '1.0.0',
              main: 'index.js',
              scripts: { start: 'node index.js' },
            },
            null,
            2,
          ),
        );
        fs.writeFileSync(path.join(resolved, 'index.js'), `console.log('Starting ${projectName}...');\n`);
        fs.writeFileSync(
          path.join(resolved, 'README.md'),
          `# ${projectName}\n\nNode.js application created with Windows Harness.\n`,
        );
      } else if (template === 'python' && !fs.existsSync(path.join(resolved, 'main.py'))) {
        fs.writeFileSync(
          path.join(resolved, 'main.py'),
          `def main():\n    print("Hello from ${projectName}!")\n\nif __name__ == "__main__":\n    main()\n`,
        );
        fs.writeFileSync(
          path.join(resolved, 'README.md'),
          `# ${projectName}\n\nPython project created with Windows Harness.\n`,
        );
      } else if (!fs.existsSync(path.join(resolved, 'README.md'))) {
        fs.writeFileSync(
          path.join(resolved, 'README.md'),
          `# ${projectName}\n\nWorkspace created with Windows Harness.\n`,
        );
      }

      toolRegistry.setWorkspace(resolved);
      terminalSession.resizeCwd(resolved);
      browserController.setWorkspace(resolved);

      const mgr = resolveManager(req);
      const history = Array.from(new Set([resolved, ...(mgr.getSettings().workspaceHistory || [])]));
      mgr.saveSettings({ currentWorkspace: resolved, workspaceHistory: history.slice(0, 10) });

      res.json({ success: true, current: resolved, history, message: `Created project at ${resolved}` });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}
