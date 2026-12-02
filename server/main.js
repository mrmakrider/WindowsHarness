/* eslint-disable no-console */
/**
 * main.js — Process entrypoint: dependency bootstrap, HTTP/WS server bind, lifecycle.
 *
 * Extracted from server/index.js as part of the Neon P0-1 decomposition.
 *
 * This module is deliberately thin: it constructs the runtime singletons,
 * builds the Express app (server/app.js), attaches the WebSocket gateway
 * (server/ws/gateway.js), binds the HTTP/WS servers, and owns signal handling
 * + graceful shutdown. No route/handler logic lives here.
 */
import http from 'http';
import path from 'path';
import fs from 'fs';
import { spawn } from 'child_process';
import { WebSocketServer } from 'ws';
import { fileURLToPath } from 'url';
import { isLoopbackHost, isAllowedWsOrigin } from './ws/originPolicy.js';
import { configManager } from './config.js';
import { repoUpdater } from './updater.js';
import { maskSecrets } from './lib/security.js';
import { activityTracker } from './lib/activity.js';
import { AutomationsScheduler } from './lib/automations.js';
import { ToolRegistry } from './tools/index.js';
import { AgentEngine } from './agentEngine.js';
import { TerminalSession } from './terminal.js';
import { checkpointManager } from './checkpoint.js';
import { browserController, closeAllBrowserControllers } from './browser/browserController.js';
import { mcpManager } from './mcpManager.js';
import { skillsManager } from './skills/index.js';
import { getUserDataDir } from './lib/userIdentity.js';
import { createApp } from './app.js';
import { attachWebSocketGateway } from './ws/gateway.js';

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

// Initial settings + workspace.
const settings = configManager.getSettings();
const activeWorkspace =
  settings.currentWorkspace && fs.existsSync(settings.currentWorkspace) ? settings.currentWorkspace : ROOT_DIR;
const toolRegistry = new ToolRegistry(activeWorkspace);
skillsManager.setWorkspace(activeWorkspace);
const agentEngine = new AgentEngine(toolRegistry, configManager);
const terminalSession = new TerminalSession(activeWorkspace);

// Apply persisted browser headless preference (default headless). Visible /
// non-headless mode is required to pass AWS WAF bot challenges on sites like
// DeepSeek; without it those sites fail to load chunks.
browserController.isHeadless = settings.browserHeadless !== false;

// Use a persistent browser profile so logins (cookies / localStorage) survive
// server restarts and headless↔visible toggles.
browserController.userDataDir = USER_DATA_DIR;
browserController.setProfileDir(path.join(USER_DATA_DIR, 'browser-profile'));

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

// Automation scheduler: mirror of Manus "Automations"
// (schedule/event-triggered runs).
const automationsScheduler = new AutomationsScheduler(path.join(USER_DATA_DIR, 'automations.json'));
toolRegistry.automationsScheduler = automationsScheduler;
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

// Start upstream repo auto-updater polling.
if (settings.autoUpdateEnabled) {
  repoUpdater.startAutoPolling(settings.autoUpdateIntervalMinutes || 30);
}

// Build the Express app (middleware + route mounting only).
const app = createApp({
  rootDir: ROOT_DIR,
  userDataDir: USER_DATA_DIR,
  activeWorkspace,
  toolRegistry,
  terminalSession,
  automationsScheduler,
  agentEngine,
});

// Create HTTP + WebSocket servers.
const server = http.createServer(app);

// Allowed origins for WebSocket connections (loopback only).
const wss = new WebSocketServer({
  server,
  verifyClient: (info, cb) => {
    const host = info.req?.headers?.host || '';
    const origin = info.origin || '';
    cb(isLoopbackHost(host) && isAllowedWsOrigin(origin));
  },
});

// Attach the WS gateway (connection handler + forwarders).
attachWebSocketGateway({
  wss,
  agentEngine,
  terminalSession,
  browserController,
  toolRegistry,
  repoUpdater,
  maskSecrets,
  rootDir: ROOT_DIR,
});

const PORT = process.env.PORT || 38888;
server.listen(PORT, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${PORT}`;
  console.log('====================================================');
  console.log(`🚀 Windows Harness Server running at ${url}`);
  console.log(`📂 Active Workspace: ${toolRegistry.workspaceRoot}`);
  console.log(`🖥️  UI Mode: ${path.basename(app.locals.uiDir)} (${app.locals.uiDir})`);
  console.log('🔄 Upstream Repo: https://github.com/Sanuu7/AndroidHarness');
  console.log('====================================================');

  // Auto-start local helper tools (Secret Box + Workflow Console).
  if (process.env.DISABLE_LOCAL_TOOLS !== '1') {
    try {
      startLocalTools(toolRegistry.workspaceRoot);
    } catch (err) {
      console.error('local tools autostart error:', err.message);
    }
  }

  // If launched with --launch, open Microsoft Edge in App Mode.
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
  const edgeExe = edgePaths.find(p => fs.existsSync(p));

  const profileDir = path.join(ROOT_DIR, '.harness-data', 'browser-profile');
  if (edgeExe) {
    console.log('🌐 Launching Windows Harness App Window via Microsoft Edge...');
    spawn(edgeExe, [`--app=${url}`, `--user-data-dir=${profileDir}`, '--window-size=1400,880'], {
      detached: true,
      stdio: 'ignore',
    });
  } else {
    spawn('cmd.exe', ['/c', 'start', url], { detached: true, stdio: 'ignore' });
  }
}

// Process safety: prevent unexpected crashes from background timers or network failures.
process.on('uncaughtException', err => {
  console.error('Unhandled Exception caught by server process:', err);
});
process.on('unhandledRejection', reason => {
  console.warn('Unhandled Promise Rejection caught by server process:', reason);
});

// Graceful shutdown.
let shuttingDown = false;
async function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\nReceived ${signal}. Shutting down gracefully...`);
  const closeTasks = [];

  closeTasks.push(
    new Promise(resolve => {
      try {
        wss.close(() => resolve());
      } catch {
        resolve();
      }
    }),
  );
  closeTasks.push(
    new Promise(resolve => {
      try {
        server.close(() => resolve());
      } catch {
        resolve();
      }
    }),
  );
  closeTasks.push(
    new Promise(resolve => {
      try {
        terminalSession.destroy();
      } catch {}
      resolve();
    }),
  );
  closeTasks.push(
    new Promise(resolve => {
      (async () => {
        try {
          await closeAllBrowserControllers();
        } catch {}
        resolve();
      })();
    }),
  );

  try {
    repoUpdater.stopAutoPolling?.();
  } catch {}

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
  setTimeout(() => process.exit(0), 1500);
}
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
