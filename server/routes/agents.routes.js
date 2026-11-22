/**
 * routes/agents.routes.js
 *
 * Agent tooling + Aider-style git endpoints, extracted from server/index.js:
 *   /api/agents/init         - generate AGENTS.md from workspace stack
 *   /api/agents/repomap      - AST/symbol repo map
 *   /api/git/status          - git status --short --branch
 *   /api/git/diff            - staged + unstaged diff
 *   /api/git/commit/auto     - conventional auto-commit
 *
 * Depends on the toolRegistry instance (injected) and the checkpointManager /
 * generateRepoMap singletons (imported). Behavior is identical to the inline
 * handlers.
 */
import { Router } from 'express';
import path from 'path';
import fs from 'fs';
import { exec } from 'child_process';
import util from 'util';
import { checkpointManager } from '../checkpoint.js';
import { generateRepoMap } from '../repomap.js';

const execPromise = util.promisify(exec);

export function createAgentsRouter({ toolRegistry: registry }) {
  const router = Router();

  // 8.4. AGENTS.md Init & Stack Scanner
  router.post('/agents/init', async (req, res) => {
    const wsRoot = registry.workspaceRoot;
    const agentsMdPath = path.join(wsRoot, 'AGENTS.md');

    try {
      const projectName = path.basename(wsRoot);
      let files = [];
      try {
        files = fs.readdirSync(wsRoot);
      } catch {}

      let techStack = [];
      let runCommands = [];
      let testCommands = [];

      const hasPkg = fs.existsSync(path.join(wsRoot, 'package.json'));
      const hasPy =
        fs.existsSync(path.join(wsRoot, 'requirements.txt')) || fs.existsSync(path.join(wsRoot, 'pyproject.toml'));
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
        } catch {}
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

      const content = `# AGENTS.md — Development Rules for ${projectName}\n\n> This file provides project context, build commands, and architectural rules for Windows Harness AI Agent.\n\n## 1. Project Overview\n- **Project Name:** ${projectName}\n- **Primary Environment:** Microsoft Windows (PowerShell)\n- **Tech Stack:** ${techStack.join(', ')}\n\n## 2. Common Commands\n${runCommands.length > 0 ? runCommands.join('\n') : '- Build/Run: Check project documentation'}\n${testCommands.length > 0 ? testCommands.join('\n') : '- Test: Add project tests'}\n\n## 3. Code & Architecture Guidelines\n- Always explore files using \`search_files\` or \`grep\` before making changes.\n- Prefer \`edit_file\` for targeted updates; use \`write_file\` when creating new components.\n- Run tests or builds via \`shell\` to verify changes before completing tasks.\n- Keep components modular and maintainable.\n- Respect existing code formatting and styling conventions.\n\n## 4. Windows Development Specifics\n- Shell commands run in \`powershell.exe\`. Use valid PowerShell syntax.\n- Paths should use forward slashes or standard Windows relative paths.\n`;

      checkpointManager.recordBeforeEdit(agentsMdPath);
      fs.writeFileSync(agentsMdPath, content, 'utf-8');
      checkpointManager.commitTurn();

      res.json({
        success: true,
        path: 'AGENTS.md',
        content,
        message: `Generated AGENTS.md for ${projectName}`,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // 8.5. Aider-Inspired AST & Symbol-Level Repo Map Generator
  router.get('/agents/repomap', (req, res) => {
    try {
      const wsRoot = registry.workspaceRoot;
      const depth = parseInt(req.query.depth) || 3;
      const targetSubpath = req.query.path || '.';
      const mapResult = generateRepoMap(wsRoot, { path: targetSubpath, maxDepth: depth });
      res.json(mapResult);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // 8.6. Git Endpoints (Aider-Inspired Auto-Commit & Workspace Diffing)
  router.get('/git/status', async (req, res) => {
    try {
      const wsRoot = registry.workspaceRoot;
      const { stdout } = await execPromise('git status --short --branch', { cwd: wsRoot });
      res.json({ status: stdout.trim() || '## clean' });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/git/diff', async (req, res) => {
    try {
      const wsRoot = registry.workspaceRoot;
      const unstaged = await execPromise('git diff', { cwd: wsRoot }).catch(() => ({ stdout: '' }));
      const staged = await execPromise('git diff --cached', { cwd: wsRoot }).catch(() => ({ stdout: '' }));
      const combined = [
        staged.stdout ? `=== STAGED CHANGES ===\n${staged.stdout}` : '',
        unstaged.stdout ? `=== UNSTAGED CHANGES ===\n${unstaged.stdout}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');
      res.json({ diff: combined.trim() || 'No changes detected in workspace.' });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/git/commit/auto', async (req, res) => {
    try {
      const wsRoot = registry.workspaceRoot;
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
        output: commitRes.stdout.trim(),
      });
    } catch (err) {
      res.status(500).json({ error: `Auto-commit failed: ${err.message}` });
    }
  });

  return router;
}
