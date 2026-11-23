/* eslint-disable no-console */
/**
 * app.js — Pure Express app factory (middleware + route mounting, no listen()).
 *
 * Extracted from server/index.js as part of the Neon P0-1 decomposition.
 *
 * This module is responsible for building the Express application: global
 * middleware (CORS, JSON parsing, auth scoping, CSP, rate limiting), mounting
 * every extracted route module, static file serving, and the JSON-404
 * fallback. It deliberately does NOT call listen() or create HTTP/WebSocket
 * servers — that is the job of server/main.js. This separation lets tests boot
 * the app in-memory (via an ephemeral port or supertest) without binding real
 * sockets or starting the automation scheduler.
 */
import express from 'express';
import path from 'path';
import fs from 'fs';
import cors from 'cors';
import { getCookie, getUserByToken, AUTH_COOKIE } from './lib/auth.js';
import { chatbridgeRouter } from '../chatbridge/src/harness-router.js';
import backupRouter from './routes/backup.routes.js';
import { createGitRouter } from './routes/git.routes.js';
import { createAutomationsRouter } from './routes/automations.routes.js';
import { createWorkspacesRouter } from './routes/workspaces.routes.js';
import { createBrowserRouter } from './routes/browser.routes.js';
import { createAuthRouter } from './routes/auth.routes.js';
import { createUpstreamRouter } from './routes/upstream.routes.js';
import { createSystemRouter } from './routes/system.routes.js';
import { createDiagnosticsRouter } from './routes/diagnostics.routes.js';
import { createSessionsRouter } from './routes/sessions.routes.js';
import { createFsRouter } from './routes/fs.routes.js';
import { createToolsRouters } from './routes/tools.routes.js';
import { createSettingsRouter } from './routes/settings.routes.js';
import { createFilesRouter } from './routes/files.routes.js';
import { createAgentsRouter } from './routes/agents.routes.js';
import aiUtilsRouter from './routes/ai-utils.routes.js';
import { createMediaRouter } from './routes/media.routes.js';
import mcpRouter from './routes/mcp.routes.js';

const sessionsFile = dataDir => path.join(dataDir, 'sessions.json');
const historyFile = dataDir => path.join(dataDir, 'chat-history.json');

function loadAllSessions(dataDir) {
  try {
    const f = sessionsFile(dataDir);
    if (fs.existsSync(f)) {
      const list = JSON.parse(fs.readFileSync(f, 'utf-8'));
      if (Array.isArray(list)) {
        return list.sort(
          (a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0),
        );
      }
    }
  } catch {}
  return [];
}

function saveAllSessions(dataDir, sessions) {
  try {
    fs.writeFileSync(sessionsFile(dataDir), JSON.stringify(sessions, null, 2), 'utf-8');
  } catch {}
}

/**
 * Build the Express application.
 *
 * @param {object} deps
 * @param {string} deps.rootDir repository root (serves public/, favicon)
 * @param {string} deps.userDataDir per-OS-user data directory
 * @param {string} deps.activeWorkspace resolved workspace root
 * @param {object} deps.toolRegistry ToolRegistry instance
 * @param {object} deps.terminalSession TerminalSession instance
 * @param {object} deps.automationsScheduler AutomationsScheduler instance
 * @param {object} deps.agentEngine AgentEngine instance
 * @returns {import('express').Express}
 */
export function createApp(deps) {
  const {
    rootDir,
    userDataDir,
    activeWorkspace,
    toolRegistry,
    terminalSession,
    automationsScheduler,
    agentEngine,
  } = deps;

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '50mb' }));

  // Auth: resolve the logged-in account from the HTTP-only session cookie.
  app.use((req, res, next) => {
    req.auth = null;
    const token = getCookie(req, AUTH_COOKIE);
    if (token) {
      const acc = getUserByToken(rootDir, token);
      if (acc) req.auth = { user: acc, token };
    }
    next();
  });

  // Chat storage is scoped to the authenticated account.
  app.use((req, res, next) => {
    if (req.auth && req.auth.user) {
      req.scope = { dataDir: req.auth.user.dataDir, userId: req.auth.user.username, isOwner: true };
    } else {
      req.scope = null;
    }
    next();
  });

  // Gate all chat/history endpoints behind login.
  const requireAuth = (req, res, next) => {
    if (!req.scope) return res.status(401).json({ error: 'login_required' });
    next();
  };
  app.use('/api/sessions', requireAuth);
  app.use('/api/history', requireAuth);

  // Permissive Content-Security-Policy supporting local developer tools, agent viewports, and eval.
  app.use((req, res, next) => {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: ws: wss: http: https:; " +
        "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: https://cdn.jsdelivr.net https:; " +
        "script-src-elem 'self' 'unsafe-inline' 'unsafe-eval' blob: https://cdn.jsdelivr.net https:; " +
        "worker-src 'self' blob:; " +
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https:; " +
        "font-src 'self' https://fonts.gstatic.com data: https:; " +
        "img-src 'self' data: blob: http: https:; " +
        "connect-src 'self' ws: wss: http: https:; " +
        "frame-src 'self' * blob: data:;",
    );
    next();
  });

  // Health / liveness endpoint (excluded from rate limiting).
  app.get('/healthz', (req, res) => {
    res.json({ ok: true, uptime: process.uptime(), version: '1.1.0', time: new Date().toISOString() });
  });

  // Simple per-IP REST rate limiter (token bucket).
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

  // ChatBridge (hosted-LLM continuity layer) — mounted for the internal browser.
  app.use('/chatbridge', chatbridgeRouter({ dataDir: userDataDir, workspace: activeWorkspace }));

  // REST API endpoints (extracted into routes/*).
  app.use('/api', createSystemRouter({ toolRegistry, rootDir }));
  app.use('/api/auth', createAuthRouter({ rootDir }));
  app.use('/api/settings', createSettingsRouter({ toolRegistry, terminalSession }));
  app.use('/api', createMediaRouter({ toolRegistry }));
  app.use('/api/workspaces', createWorkspacesRouter({ toolRegistry, terminalSession }));
  app.use('/api/fs', createFsRouter({ toolRegistry }));
  app.use('/api/git', createGitRouter({ toolRegistry, terminalSession }));
  app.use('/api', createFilesRouter({ toolRegistry }));
  app.use('/api/upstream', createUpstreamRouter());
  app.use('/api', createDiagnosticsRouter({ toolRegistry, loadAllSessions }));
  app.use('/api/automations', createAutomationsRouter({ automationsScheduler }));
  app.use('/api/backup', backupRouter);
  app.use(
    createSessionsRouter({ toolRegistry, agentEngine, loadAllSessions, saveAllSessions, historyFile }),
  );
  app.use('/api', createAgentsRouter({ toolRegistry }));
  app.use('/api/mcp', mcpRouter);

  const { costRouter, skillsRouter, toolsRouter } = createToolsRouters({ toolRegistry });
  app.use('/api/cost', costRouter);
  app.use('/api/skills', skillsRouter);
  app.use('/api/tools', toolsRouter);

  app.get('/favicon.ico', (req, res) => {
    const icoPath = path.join(rootDir, 'public', 'favicon.ico');
    if (fs.existsSync(icoPath)) res.sendFile(icoPath);
    else res.status(204).end();
  });

  app.use('/api/browser', createBrowserRouter({ toolRegistry }));
  app.use('/api', aiUtilsRouter);

  // Serve generated interactive artifacts.
  app.use('/api/artifacts', (req, res, next) => {
    express.static(path.join(toolRegistry.workspaceRoot, '.harness', 'artifacts'))(req, res, next);
  });

  // Serve generated images & screenshots statically.
  app.use('/generated-images', (req, res, next) => {
    express.static(path.join(toolRegistry.workspaceRoot, 'generated-images'))(req, res, next);
  });
  app.use('/.harness/screenshots', (req, res, next) => {
    express.static(path.join(toolRegistry.workspaceRoot, '.harness', 'screenshots'))(req, res, next);
  });

  // Serve frontend static files.
  app.use(
    express.static(path.join(rootDir, 'public'), {
      etag: false,
      maxAge: 0,
      setHeaders: res => {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      },
    }),
  );

  // Serve the shared protocol/ package (repo root) so the ESM migration
  // modules (public/src/**) can resolve `protocol/index.js` in the browser.
  app.use(
    '/protocol',
    express.static(path.join(rootDir, 'protocol'), {
      etag: false,
      maxAge: 0,
      setHeaders: res => {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      },
    }),
  );

  // Fallback for unmatched API routes.
  app.use('/api/*', (req, res) => {
    console.log(`[HTTP 404] API route not found: ${req.method} ${req.originalUrl}`);
    res.status(404).json({ error: `Endpoint ${req.originalUrl} not found` });
  });

  return app;
}
