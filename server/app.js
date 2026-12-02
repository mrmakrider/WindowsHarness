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
import { getCookie, getUserByToken, setCsrfCookie, AUTH_COOKIE } from './lib/auth.js';
import { csrfProtection } from './middleware/csrf.js';
import { cspMiddleware } from './security/csp.js';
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
export function resolveUiDir(rootDir, uiMode) {
  const classicDir = path.join(rootDir, 'public');
  const distDir = path.join(rootDir, 'dist', 'ui');
  const distReady =
    fs.existsSync(path.join(distDir, 'index.html')) && fs.existsSync(path.join(distDir, 'js', 'cockpit.js'));

  const requested =
    uiMode ||
    (process.env.HARNESS_UI_CLASSIC === '1' ? 'classic' : process.env.HARNESS_UI_DIST === '1' ? 'dist' : 'auto');
  if (requested === 'classic') return classicDir;
  if (requested === 'dist') return distDir;
  return distReady ? distDir : classicDir;
}

export function createApp(deps) {
  const {
    rootDir,
    uiMode,
    userDataDir,
    activeWorkspace,
    toolRegistry,
    terminalSession,
    automationsScheduler,
    agentEngine,
  } = deps;

  const app = express();
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || origin === 'null' || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin)) {
          return callback(null, true);
        }
        return callback(null, false);
      },
      credentials: true,
    }),
  );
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

  // Chat & user configuration storage is scoped to the authenticated account.
  app.use((req, res, next) => {
    if (req.auth && req.auth.user) {
      req.scope = { dataDir: req.auth.user.dataDir, userId: req.auth.user.username, isOwner: true };
      if (!getCookie(req, 'XSRF-TOKEN') && res.cookie) {
        setCsrfCookie(res);
      }
    } else {
      req.scope = null;
    }
    next();
  });

  // Gate all /api routes behind login (except /api/auth/*), then enforce CSRF
  // double-submit validation on state-changing API requests.
  const requireAuth = (req, res, next) => {
    if (!req.scope) return res.status(401).json({ error: 'login_required' });
    next();
  };
  app.use('/api', (req, res, next) => {
    const u = req.originalUrl || req.url || '';
    if (u === '/api/auth' || u.startsWith('/api/auth/') || u.startsWith('/api/auth?')) {
      return next();
    }
    return requireAuth(req, res, next);
  });
  app.use('/api', csrfProtection());

  // Content-Security-Policy (Phase 4 · P4.1). Enforced strict mode by default;
  // inline handlers migrated to data-action delegation; unsafe-eval kept for CodeMirror/Mermaid.
  app.use(cspMiddleware({ mode: process.env.HARNESS_CSP_MODE || 'enforce' }));

  // Health / liveness endpoint (excluded from rate limiting).
  app.get('/healthz', (req, res) => {
    res.json({ ok: true, uptime: process.uptime(), version: '1.1.0', time: new Date().toISOString() });
  });

  // Simple per-IP REST rate limiter (token bucket).
  // Deliberately scoped to API/chatbridge routes: static asset serving
  // (CSS/JS partials, vendor bundles) is cheap and must never be throttled —
  // applying the limiter there causes 429s on page loads under heavy local use
  // (e.g. the browser-automation panel or E2E test suites). Rate limiting is
  // meant to protect programmatic endpoints, not read-only file serving.
  const RATE_LIMIT_WINDOW_MS = 60000;
  const RATE_LIMIT_MAX_HITS = 600; // 600 req/min per IP cap
  const rateBuckets = new Map();
  const isRateLimitedPath = pathname => pathname.startsWith('/api') || pathname.startsWith('/chatbridge');
  app.use((req, res, next) => {
    if (!isRateLimitedPath(req.path)) return next();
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
  app.use(createSessionsRouter({ toolRegistry, agentEngine, loadAllSessions, saveAllSessions, historyFile }));
  app.use('/api', createAgentsRouter({ toolRegistry }));
  app.use('/api/mcp', mcpRouter);

  const { costRouter, skillsRouter, toolsRouter } = createToolsRouters({ toolRegistry });
  app.use('/api/cost', costRouter);
  app.use('/api/skills', skillsRouter);
  app.use('/api/tools', toolsRouter);

  // Serve frontend static files (dist/ui/ when built unless HARNESS_UI_CLASSIC=1).
  const uiDir = resolveUiDir(rootDir, uiMode);
  app.locals.uiDir = uiDir;

  app.get('/favicon.ico', (req, res) => {
    const distIco = path.join(uiDir, 'favicon.ico');
    const fallbackIco = path.join(rootDir, 'public', 'favicon.ico');
    const icoPath = fs.existsSync(distIco) ? distIco : fallbackIco;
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

  app.use(
    express.static(uiDir, {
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
