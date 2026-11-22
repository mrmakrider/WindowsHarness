/* eslint-disable no-console */
import express from 'express';
import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import path from 'path';
import fs from 'fs';
import cors from 'cors';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { isLoopbackHost, isAllowedWsOrigin } from './ws/originPolicy.js';


import { configManager, REDACTED_SECRET } from './config.js';
import { repoUpdater } from './updater.js';
import { maskSecrets } from './lib/security.js';
import { activityTracker } from './lib/activity.js';
// filterSessions/paginateSessions/bulkDeleteSessions are used by routes/sessions.routes.js.
import { AutomationsScheduler } from './lib/automations.js';
import { ToolRegistry } from './tools/index.js';
import { AgentEngine } from './agentEngine.js';
import { TerminalSession } from './terminal.js';
import { checkpointManager } from './checkpoint.js';
// Backup / Restore routes are extracted to routes/backup.routes.js.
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
import { browserController } from './browser/browserController.js';
import { mcpManager } from './mcpManager.js';
import { skillsManager } from './skills/index.js';
import { getUserDataDir } from './lib/userIdentity.js';
import { getUserByToken, getCookie, AUTH_COOKIE } from './lib/auth.js';
import { chatbridgeRouter } from '../chatbridge/src/harness-router.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

// Per-OS-user namespace so multiple accounts on one machine never share chat
// state. All persistent per-session data lives under this directory.
const USER_DATA_DIR = getUserDataDir(ROOT_DIR);
try {
  fs.mkdirSync(USER_DATA_DIR, { recursive: true });
} catch {
  /* ignore */
}

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));

// Auth: resolve the logged-in account from the HTTP-only session cookie.
app.use((req, res, next) => {
  req.auth = null;
  const token = getCookie(req, AUTH_COOKIE);
  if (token) {
    const acc = getUserByToken(ROOT_DIR, token);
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

// Permissive Content-Security-Policy supporting local developer tools, agent viewports, and eval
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
const activeWorkspace =
  settings.currentWorkspace && fs.existsSync(settings.currentWorkspace) ? settings.currentWorkspace : ROOT_DIR;
const toolRegistry = new ToolRegistry(activeWorkspace);
skillsManager.setWorkspace(activeWorkspace);
const agentEngine = new AgentEngine(toolRegistry, configManager);
let terminalSession = new TerminalSession(activeWorkspace);

// Apply persisted browser headless preference (default headless). Visible /
// non-headless mode is required to pass AWS WAF bot challenges on sites like
// DeepSeek; without it those sites fail to load chunks.
browserController.isHeadless = settings.browserHeadless !== false;

// Use a persistent browser profile so logins (cookies / localStorage) survive
// server restarts and headless↔visible toggles. Without this, every browser
// relaunch starts from a clean slate and the user has to re-authenticate.
browserController.setProfileDir(path.join(USER_DATA_DIR, 'browser-profile'));

// --- ChatBridge (hosted-LLM continuity layer) — mounted for the internal browser ---
app.use('/chatbridge', chatbridgeRouter({
  dataDir: USER_DATA_DIR,
  workspace: activeWorkspace,
}));

// Activity observability: record agent tool runs as they happen.
agentEngine.on('tool_started', e => {
  activityTracker.record({ source: 'agent', tool: e.tool || e.name || 'run', ok: true });
});
agentEngine.on('tool_finished', e => {
  activityTracker.record({
    source: 'agent',
    tool: e.tool || e.name || 'run',
    ok: !e.error,
    error: e.error || null,
  });
});

// Automation scheduler: mirror of Manus "Automations" (schedule/event-triggered runs).
const automationsScheduler = new AutomationsScheduler(path.join(USER_DATA_DIR, 'automations.json'));
automationsScheduler.setHandler(async item => {
  const sessionId = item.sessionId || `session_auto_${Date.now()}`;
  await agentEngine.run({
    sessionId,
    prompt: item.prompt,
    history: [],
    workspaceRoot: toolRegistry.workspaceRoot,
    permissionMode: configManager.getSettings().permissionMode,
  });
});
automationsScheduler.start();

// Persistent checkpoints: undo history survives a restart.
checkpointManager.setPersistenceDir(path.join(USER_DATA_DIR, 'checkpoints'));

// Start upstream repo auto-updater polling
if (settings.autoUpdateEnabled) {
  repoUpdater.startAutoPolling(settings.autoUpdateIntervalMinutes || 30);
}

// REST API Endpoints

// 1. Status & Overview (extracted to routes/system.routes.js)
app.use('/api', createSystemRouter({ toolRegistry, rootDir: ROOT_DIR }));

app.use('/api/auth', createAuthRouter({ rootDir: ROOT_DIR }));

// 2. Settings (extracted to routes/settings.routes.js)
app.use('/api/settings', createSettingsRouter({ toolRegistry, terminalSession }));

// Media endpoints (extracted incrementally to routes/media.routes.js)
app.use('/api', createMediaRouter({ toolRegistry }));

// 3. Workspaces (extracted to routes/workspaces.routes.js)
app.use('/api/workspaces', createWorkspacesRouter({ toolRegistry, terminalSession }));

// 3.1. File System Explorer Endpoints (extracted to routes/fs.routes.js)
app.use('/api/fs', createFsRouter({ toolRegistry }));

// 3.2. GitHub Repository Integration Endpoints (extracted to routes/git.routes.js)
app.use('/api/git', createGitRouter({ toolRegistry, terminalSession }));

// 4. File Explorer & Editor (extracted to routes/files.routes.js)
app.use('/api', createFilesRouter({ toolRegistry }));

// 6. Upstream GitHub Repository Sync & Auto-Update (extracted to routes/upstream.routes.js)
app.use('/api/upstream', createUpstreamRouter());

// 7. Doctor Self-Test + diagnostics (extracted to routes/diagnostics.routes.js)
app.use('/api', createDiagnosticsRouter({ toolRegistry, loadAllSessions }));

app.use('/api/automations', createAutomationsRouter({ automationsScheduler }));

// 7d. Backup / Restore (extracted to routes/backup.routes.js)
app.use('/api/backup', backupRouter);

// 8. Sessions & Chat History
const sessionsFile = (dataDir) => path.join(dataDir, 'sessions.json');
const historyFile = (dataDir) => path.join(dataDir, 'chat-history.json');

function loadAllSessions(dataDir) {
  try {
    const f = sessionsFile(dataDir);
    if (fs.existsSync(f)) {
      const list = JSON.parse(fs.readFileSync(f, 'utf-8'));
      if (Array.isArray(list)) {
        // Sort by updatedAt descending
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

// 8. Sessions & Chat History (extracted to routes/sessions.routes.js)
app.use(createSessionsRouter({
  toolRegistry,
  agentEngine,
  loadAllSessions,
  saveAllSessions,
  historyFile,
}));

// 8.4. Agents & Aider-style git endpoints (extracted to routes/agents.routes.js)
app.use('/api', createAgentsRouter({ toolRegistry }));

// 8.7. MCP Server Hub (extracted to routes/mcp.routes.js)
app.use('/api/mcp', mcpRouter);

// Token usage & cost ledger + Skills + Direct Tool Execution (extracted to routes/tools.routes.js)
const { costRouter, skillsRouter, toolsRouter } = createToolsRouters({ toolRegistry });
app.use('/api/cost', costRouter);
app.use('/api/skills', skillsRouter);
app.use('/api/tools', toolsRouter);

// Favicon route
app.get('/favicon.ico', (req, res) => {
  const icoPath = path.join(ROOT_DIR, 'public', 'favicon.ico');
  if (fs.existsSync(icoPath)) {
    res.sendFile(icoPath);
  } else {
    res.status(204).end();
  }
});

// 9. Dedicated Browser Endpoints (extracted to routes/browser.routes.js)
app.use('/api/browser', createBrowserRouter({ toolRegistry }));

// AI utilities (extracted to routes/ai-utils.routes.js)
app.use('/api', aiUtilsRouter);

// Serve Generated Interactive Artifacts
app.use('/api/artifacts', (req, res, next) => {
  express.static(path.join(toolRegistry.workspaceRoot, '.harness', 'artifacts'))(req, res, next);
});

// Serve Generated Images & Screenshots statically
app.use('/generated-images', (req, res, next) => {
  express.static(path.join(toolRegistry.workspaceRoot, 'generated-images'))(req, res, next);
});
app.use('/.harness/screenshots', (req, res, next) => {
  express.static(path.join(toolRegistry.workspaceRoot, '.harness', 'screenshots'))(req, res, next);
});

// Serve Frontend Static Files
app.use(
  express.static(path.join(ROOT_DIR, 'public'), {
    etag: false,
    maxAge: 0,
    setHeaders: res => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    },
  }),
);

// Fallback for unmatched API routes
app.use('/api/*', (req, res) => {
  console.log(`[HTTP 404] API route not found: ${req.method} ${req.originalUrl}`);
  res.status(404).json({ error: `Endpoint ${req.originalUrl} not found` });
});

// Create HTTP and WebSocket server
const server = http.createServer(app);

// Allowed origins for WebSocket connections (loopback only). The Origin header
// is parsed as a URL and validated against a real loopback hostname. This is
// stricter than naive substring matching, which would accept spoofed origins
// such as "http://localhost.evil.com" or "http://bank.com.127.0.0.1".
const wss = new WebSocketServer({
  server,
  verifyClient: (info, cb) => {
    const host = info.req?.headers?.host || '';
    const origin = info.origin || '';
    cb(isLoopbackHost(host) && isAllowedWsOrigin(origin));
  },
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
repoUpdater.on('update-available', status => {
  broadcast('upstream_update_available', status);
});

// Terminal output forwarding (with live secret masking)
terminalSession.on('data', data => {
  broadcast('term_output', { data: maskSecrets(data) });
});

// Dedicated browser state, screencast & logs forwarding
browserController.on('state_changed', state => {
  broadcast('browser_state_changed', state);
});
browserController.on('screencast_frame', frame => {
  broadcast('browser_frame', {
    data: frame.data,
    metadata: frame.metadata,
    timestamp: frame.timestamp,
  });
});
browserController.on('console_log', log => {
  broadcast('browser_console_log', log);
});

// WebSocket message handling
wss.on('connection', ws => {
  ws.on('message', async raw => {
    try {
      const data = JSON.parse(raw);
      const { type, payload } = data;

      if (type === 'start_run') {
        const runSessionId = payload.sessionId || `session_${Date.now()}`;

        // Wire engine events directly to websocket, strictly filtered by runSessionId
        const onText = e => {
          if ((!e.sessionId || e.sessionId === runSessionId) && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'agent_text', payload: maskSecrets(e) }));
          }
        };
        const onThinking = e => {
          if ((!e.sessionId || e.sessionId === runSessionId) && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'agent_thinking', payload: maskSecrets(e) }));
          }
        };
        const onToolStart = e => {
          if ((!e.sessionId || e.sessionId === runSessionId) && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'agent_tool_start', payload: e }));
          }
        };
        const onToolFinish = e => {
          if ((!e.sessionId || e.sessionId === runSessionId) && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'agent_tool_finish', payload: e }));
          }
        };
        const onApproval = e => {
          if ((!e.sessionId || e.sessionId === runSessionId) && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'agent_approval_needed', payload: e }));
          }
        };
        const onQuestion = e => {
          if ((!e.sessionId || e.sessionId === runSessionId) && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'agent_question_needed', payload: e }));
          }
        };
        const onFinished = e => {
          if ((!e.sessionId || e.sessionId === runSessionId) && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'agent_run_finished', payload: e }));
          }
        };
        const onCancelled = e => {
          if ((!e.sessionId || e.sessionId === runSessionId) && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'cancelled', payload: e }));
          }
        };
        const onError = e => {
          if ((!e.sessionId || e.sessionId === runSessionId) && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'agent_error', payload: e }));
          }
        };
        const onInjected = e => {
          if ((!e.sessionId || e.sessionId === runSessionId) && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'message_injected', payload: e }));
          }
        };
        const onCompacted = e => {
          if ((!e.sessionId || e.sessionId === runSessionId) && ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'context_compacted',
                payload: {
                  sessionId: runSessionId,
                  epochCount: e.compaction?.newEpochs ?? 0,
                  newFacts: e.compaction?.newFacts ?? 0,
                  utilization: e.utilization,
                },
              }),
            );
          }
        };

        agentEngine.on('text_delta', onText);
        agentEngine.on('thinking_delta', onThinking);
        agentEngine.on('tool_started', onToolStart);
        agentEngine.on('tool_finished', onToolFinish);
        agentEngine.on('approval_needed', onApproval);
        agentEngine.on('question_needed', onQuestion);
        agentEngine.on('run_finished', onFinished);
        agentEngine.on('cancelled', onCancelled);
        agentEngine.on('error', onError);
        agentEngine.on('message_injected', onInjected);
        agentEngine.on('context_compacted', onCompacted);

        const cleanup = () => {
          agentEngine.off('text_delta', onText);
          agentEngine.off('thinking_delta', onThinking);
          agentEngine.off('tool_started', onToolStart);
          agentEngine.off('tool_finished', onToolFinish);
          agentEngine.off('approval_needed', onApproval);
          agentEngine.off('question_needed', onQuestion);
          agentEngine.off('run_finished', onFinished);
          agentEngine.off('cancelled', onCancelled);
          agentEngine.off('error', onError);
          agentEngine.off('message_injected', onInjected);
          agentEngine.off('context_compacted', onCompacted);
        };

        // Run non-blocking so other sessions can execute in parallel without waiting
        agentEngine
          .run({
            sessionId: runSessionId,
            prompt: payload.prompt,
            history: payload.history || [],
            workspaceRoot: toolRegistry.workspaceRoot,
            permissionMode: payload.permissionMode,
            agentMode: payload.agentMode,
            providerConfig: payload.providerConfig,
            activeModel: payload.activeModel,
            onApprovalNeeded: true,
            onQuestionNeeded: true,
          })
          .catch(e => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(
                JSON.stringify({ type: 'agent_error', payload: { sessionId: runSessionId, message: e.message } }),
              );
            }
          })
          .finally(cleanup);
      } else if (type === 'inject_message' || type === 'steer_run') {
        const text = payload?.text || payload?.prompt || '';
        const targetSessionId = payload?.sessionId;
        const ok = agentEngine.injectUserMessage(text, targetSessionId);
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'message_injected_ack',
              payload: { success: ok, text, sessionId: targetSessionId },
            }),
          );
        }
      } else if (type === 'cancel_run') {
        const targetSid =
          typeof payload?.sessionId === 'string' && payload.sessionId.trim()
            ? payload.sessionId.trim()
            : null;
        agentEngine.cancel(targetSid);
      } else if (type === 'resolve_approval') {
        agentEngine.resolveApproval(payload.approved, payload?.sessionId);
      } else if (type === 'resolve_question') {
        agentEngine.resolveQuestion(payload.answer, payload?.sessionId);
      } else if (type === 'term_input') {
        terminalSession.write(payload.input);
      } else if (type === 'browser_start_screencast') {
        await browserController.startScreencast(payload || {});
        if (browserController.lastFrameData && ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'browser_frame',
              payload: { data: browserController.lastFrameData, timestamp: Date.now() },
            }),
          );
        }
      } else if (type === 'browser_stop_screencast') {
        await browserController.stopScreencast();
      } else if (type === 'browser_mouse_event') {
        const result = await browserController.dispatchMouseEvent(payload || {});
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'browser_mouse_ack', payload: result }));
        }
      } else if (type === 'browser_mouse_move') {
        const result = await browserController.humanMouseMove(payload || {});
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'browser_mouse_move_ack', payload: result }));
        }
      } else if (type === 'browser_drag') {
        const result = await browserController.drag(payload || {});
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'browser_drag_ack', payload: result }));
        }
      } else if (type === 'browser_wait_popup') {
        const result = await browserController.waitForNewTab(payload || {});
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'browser_wait_popup_ack', payload: result }));
        }
      } else if (type === 'browser_oauth_approve') {
        const result = await browserController.approveOAuth(payload || {});
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'browser_oauth_approve_ack', payload: result }));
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
      } else if (type === 'browser_set_viewport') {
        const result = await browserController.setViewport(payload || {});
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'browser_viewport_ack', payload: result }));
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

  // Auto-start local helper tools (Secret Box + Workflow Console)
  if (process.env.DISABLE_LOCAL_TOOLS !== '1') {
    try {
      startLocalTools(toolRegistry.workspaceRoot);
    } catch (err) {
      console.error('local tools autostart error:', err.message);
    }
  }

  // If launched with --launch, open Microsoft Edge in App Mode
  if (process.argv.includes('--launch')) {
    launchEdgeApp(url);
  }
});

function startLocalTools(wsRoot) {
  try {
    const script = path.join(wsRoot, 'scripts', 'start-tools.mjs');
    if (!fs.existsSync(script)) return;
    const child = spawn(process.execPath, [script], { cwd: wsRoot, detached: true, stdio: 'ignore' });
    child.unref();
    console.log('🛠 Local tools autostart triggered (Secret Box + Workflow Console)');
  } catch (err) {
    console.error('local tools autostart failed:', err.message);
  }
}

function launchEdgeApp(url) {
  const edgePaths = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  let edgeExe = edgePaths.find(p => fs.existsSync(p));

  const profileDir = path.join(ROOT_DIR, '.harness-data', 'browser-profile');
  if (edgeExe) {
    console.log(`🌐 Launching Windows Harness App Window via Microsoft Edge...`);
    spawn(edgeExe, [`--app=${url}`, `--user-data-dir=${profileDir}`, '--window-size=1400,880'], {
      detached: true,
      stdio: 'ignore',
    });
  } else {
    // Fallback: open default browser
    spawn('cmd.exe', ['/c', 'start', url], { detached: true, stdio: 'ignore' });
  }
}

// Process safety: Prevent unexpected crashes from background timers or network failures
process.on('uncaughtException', err => {
  console.error('Unhandled Exception caught by server process:', err);
});

process.on('unhandledRejection', reason => {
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
  closeTasks.push(
    new Promise(resolve => {
      try {
        wss.close(() => resolve());
      } catch {
        resolve();
      }
    }),
  );
  // Close the HTTP server
  closeTasks.push(
    new Promise(resolve => {
      try {
        server.close(() => resolve());
      } catch {
        resolve();
      }
    }),
  );
  // Close terminal session
  closeTasks.push(
    new Promise(resolve => {
      try {
        terminalSession.destroy();
      } catch {}
      resolve();
    }),
  );
  // Close the browser (if any)
  closeTasks.push(
    new Promise(resolve => {
      (async () => {
        try {
          await browserController.close?.();
        } catch {}
        resolve();
      })();
    }),
  );
  // Stop upstream polling
  try {
    repoUpdater.stopAutoPolling?.();
  } catch {}
  // Close live MCP clients
  closeTasks.push(
    new Promise(resolve => {
      (async () => {
        try {
          await mcpManager.closeAll();
        } catch {}
        resolve();
      })();
    }),
  );
  await Promise.all(closeTasks);
  // Hard-exit after a short grace period in case anything is stuck
  setTimeout(() => process.exit(0), 1500);
}
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
