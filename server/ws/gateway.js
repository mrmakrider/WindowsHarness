/* eslint-disable no-console */
/**
 * gateway.js — WebSocket connection handling, forwarding, and frame routing.
 *
 * Extracted from server/index.js as part of the Neon P0-1 decomposition.
 *
 * Responsibilities:
 *   - Configure the WebSocketServer's connection handler (agent runs, terminal
 *     input, browser control).
 *   - Register global broadcast forwarders (upstream updates, terminal output,
 *     browser state/screencast/console) so all connected clients receive them.
 *   - Route inbound frames to the relevant subsystem via protocol.parseInbound
 *     and RunSessionRegistry.
 */
import path from 'path';
import { WebSocket } from 'ws';
import { RunSessionRegistry } from './sessionRegistry.js';
import { parseInbound, sendFrame } from './protocol.js';
import { guardClientToServerMessage } from '../lib/protocolGuard.js';
import { getCookie, getUserByToken, AUTH_COOKIE } from '../lib/auth.js';
import { getBrowserController, onBrowserControllerCreated } from '../browser/browserController.js';
import { configStore } from '../config.js';

/**
 * Attach the WebSocket connection handler and forwarders to a server.
 *
 * @param {object} opts
 * @param {import('ws').WebSocketServer} opts.wss
 * @param {object} opts.agentEngine AgentEngine instance
 * @param {object} opts.terminalSession TerminalSession instance
 * @param {object} opts.browserController browser controller
 * @param {object} opts.toolRegistry ToolRegistry instance
 * @param {object} opts.repoUpdater upstream updater (for update notifications)
 * @param {(payload: object) => object} [opts.maskSecrets] secret masker
 * @param {string} [opts.rootDir] install root directory for auth resolution
 */
export function attachWebSocketGateway(opts) {
  const { wss, agentEngine, terminalSession, toolRegistry, repoUpdater, maskSecrets = p => p, rootDir } = opts;

  const registry = new RunSessionRegistry(agentEngine, maskSecrets);

  const broadcast = (type, payload) => {
    const msg = JSON.stringify({ type, payload });
    wss.clients.forEach(client => {
      if (client.readyState === WebSocket.OPEN) client.send(msg);
    });
  };

  // User-scoped forwarders: isolate terminal & browser outputs to the originating account.
  terminalSession.on('data', data => {
    const payload = { data: maskSecrets(data) };
    const msg = JSON.stringify({ type: 'term_output', payload });
    const targetUserId = terminalSession._activeUserId;
    wss.clients.forEach(client => {
      if (client.readyState === WebSocket.OPEN) {
        if (!targetUserId || !client.user || client.user.id === targetUserId) {
          client.send(msg);
        }
      }
    });
  });

  onBrowserControllerCreated((ctrl, key) => {
    ctrl.on('state_changed', state => {
      const msg = JSON.stringify({ type: 'browser_state_changed', payload: state });
      wss.clients.forEach(client => {
        if (client.readyState === WebSocket.OPEN) {
          if (key === 'default') {
            if (!client.user || !client.user.dataDir) {
              client.send(msg);
            }
          } else if (client.user && client.user.dataDir && path.resolve(client.user.dataDir) === key) {
            client.send(msg);
          }
        }
      });
    });

    ctrl.on('screencast_frame', frame => {
      const msg = JSON.stringify({
        type: 'browser_frame',
        payload: {
          data: frame.data,
          metadata: frame.metadata,
          timestamp: frame.timestamp,
        },
      });
      wss.clients.forEach(client => {
        if (client.readyState === WebSocket.OPEN) {
          if (key === 'default') {
            if (!client.user || !client.user.dataDir) {
              client.send(msg);
            }
          } else if (client.user && client.user.dataDir && path.resolve(client.user.dataDir) === key) {
            client.send(msg);
          }
        }
      });
    });

    ctrl.on('console_log', log => {
      const msg = JSON.stringify({ type: 'browser_console_log', payload: log });
      wss.clients.forEach(client => {
        if (client.readyState === WebSocket.OPEN) {
          if (key === 'default') {
            if (!client.user || !client.user.dataDir) {
              client.send(msg);
            }
          } else if (client.user && client.user.dataDir && path.resolve(client.user.dataDir) === key) {
            client.send(msg);
          }
        }
      });
    });
  });

  // Global system forwarder
  repoUpdater.on('update-available', status => broadcast('upstream_update_available', status));

  wss.on('connection', (ws, req) => {
    let user = null;
    if (rootDir && req) {
      const token = getCookie(req, AUTH_COOKIE);
      if (token) {
        user = getUserByToken(rootDir, token);
      }
    }
    ws.user = user;

    ws.on('message', async raw => {
      try {
        const { type, payload } = parseInbound(raw);

        // Optional dev-mode contract check (HARNESS_PROTOCOL_VALIDATION=1).
        // Non-blocking: logs a warning on violated, already-frozen types.
        guardClientToServerMessage({ type, payload });

        if (type === 'start_run') {
          const runSessionId = payload.sessionId || `session_${Date.now()}`;
          const userId = ws.user?.username || 'guest';
          const userDataDir = ws.user?.dataDir || null;
          const userCfg = configStore.getForUser(userId, userDataDir);
          const userSettings = userCfg.getSettings();

          // Resolve provider configuration scoped to this user
          const providerId =
            payload.activeProvider || payload.providerConfig?.id || userSettings.activeProvider || 'harness';
          let providerConfig = payload.providerConfig;
          if (!providerConfig) {
            try {
              providerConfig = userCfg.getProviderConfig(providerId);
            } catch {
              providerConfig = userCfg.getActiveProviderConfig();
            }
          }
          const activeModel = payload.activeModel || userSettings.activeModel || providerConfig.defaultModel;
          const workspaceRoot = payload.workspaceRoot || userSettings.currentWorkspace || toolRegistry.workspaceRoot;

          const { cleanup } = registry.start(runSessionId, frame => sendFrame(ws, frame.type, frame.payload), userId);

          const isGoalRun = Boolean(payload.goalConfig) || /^\/goal\b/i.test(String(payload.prompt || '').trim());
          const runParams = {
            sessionId: runSessionId,
            userId,
            userDataDir,
            prompt: payload.prompt,
            history: payload.history || [],
            workspaceRoot,
            permissionMode: payload.permissionMode || userSettings.permissionMode,
            agentMode: payload.agentMode || userSettings.agentMode,
            providerConfig,
            activeModel,
            conversationType: payload.conversationType || userSettings.conversationType || 'auto',
            mediaOptions: payload.mediaOptions || null,
            attachments: Array.isArray(payload.attachments) ? payload.attachments : [],
            goalConfig: payload.goalConfig || null,
            existingGoalState: payload.existingGoalState || null,
            onApprovalNeeded: true,
            onQuestionNeeded: true,
          };

          const runner = isGoalRun ? agentEngine.runGoal(runParams) : agentEngine.run(runParams);
          runner
            .catch(e => {
              sendFrame(ws, 'agent_error', { sessionId: runSessionId, userId, message: e.message });
            })
            .finally(cleanup);
        } else if (type === 'reattach_run') {
          const targetSid = payload?.sessionId;
          const rebound = registry.rebind(
            targetSid,
            frame => sendFrame(ws, frame.type, frame.payload),
            ws.user?.username,
          );
          if (!rebound && targetSid && !agentEngine.activeRuns.has(targetSid)) {
            sendFrame(ws, 'run_not_active', { sessionId: targetSid });
          }
        } else if (type === 'inject_message' || type === 'steer_run') {
          const text = payload?.text || payload?.prompt || '';
          const targetSessionId = payload?.sessionId;
          const ok = agentEngine.injectUserMessage(text, targetSessionId, ws.user?.username);
          sendFrame(ws, 'message_injected_ack', {
            success: ok,
            text,
            sessionId: targetSessionId,
          });
        } else if (type === 'cancel_run') {
          const targetSid =
            typeof payload?.sessionId === 'string' && payload.sessionId.trim() ? payload.sessionId.trim() : null;
          agentEngine.cancel(targetSid, ws.user?.username);
        } else if (type === 'resolve_approval') {
          agentEngine.resolveApproval(payload.approved, payload?.sessionId, ws.user?.username);
        } else if (type === 'resolve_question') {
          agentEngine.resolveQuestion(payload.answer, payload?.sessionId, ws.user?.username);
        } else if (type === 'term_input') {
          terminalSession._activeUserId = ws.user?.id || null;
          terminalSession.write(payload.input);
        } else if (type === 'term_resize') {
          if (typeof terminalSession.resize === 'function' && payload) {
            terminalSession.resize(payload.cols, payload.rows);
          }
        } else if (type === 'browser_start_screencast') {
          const wsBrowser = getBrowserController(ws.user?.dataDir, toolRegistry?.workspaceRoot);
          await wsBrowser.startScreencast(payload || {});
          if (wsBrowser.lastFrameData) {
            sendFrame(ws, 'browser_frame', {
              data: wsBrowser.lastFrameData,
              timestamp: Date.now(),
            });
          }
        } else if (type === 'browser_stop_screencast') {
          const wsBrowser = getBrowserController(ws.user?.dataDir, toolRegistry?.workspaceRoot);
          await wsBrowser.stopScreencast();
        } else if (type === 'browser_mouse_event') {
          const wsBrowser = getBrowserController(ws.user?.dataDir, toolRegistry?.workspaceRoot);
          sendFrame(ws, 'browser_mouse_ack', await wsBrowser.dispatchMouseEvent(payload || {}));
        } else if (type === 'browser_mouse_move') {
          const wsBrowser = getBrowserController(ws.user?.dataDir, toolRegistry?.workspaceRoot);
          sendFrame(ws, 'browser_mouse_move_ack', await wsBrowser.humanMouseMove(payload || {}));
        } else if (type === 'browser_drag') {
          const wsBrowser = getBrowserController(ws.user?.dataDir, toolRegistry?.workspaceRoot);
          sendFrame(ws, 'browser_drag_ack', await wsBrowser.drag(payload || {}));
        } else if (type === 'browser_wait_popup') {
          const wsBrowser = getBrowserController(ws.user?.dataDir, toolRegistry?.workspaceRoot);
          sendFrame(ws, 'browser_wait_popup_ack', await wsBrowser.waitForNewTab(payload || {}));
        } else if (type === 'browser_oauth_approve') {
          const wsBrowser = getBrowserController(ws.user?.dataDir, toolRegistry?.workspaceRoot);
          sendFrame(ws, 'browser_oauth_approve_ack', await wsBrowser.approveOAuth(payload || {}));
        } else if (type === 'browser_key_event') {
          const wsBrowser = getBrowserController(ws.user?.dataDir, toolRegistry?.workspaceRoot);
          sendFrame(ws, 'browser_key_ack', await wsBrowser.dispatchKeyEvent(payload || {}));
        } else if (type === 'browser_paste') {
          const wsBrowser = getBrowserController(ws.user?.dataDir, toolRegistry?.workspaceRoot);
          sendFrame(ws, 'browser_paste_ack', await wsBrowser.pasteText(payload || {}));
        } else if (type === 'browser_set_viewport') {
          const wsBrowser = getBrowserController(ws.user?.dataDir, toolRegistry?.workspaceRoot);
          sendFrame(ws, 'browser_viewport_ack', await wsBrowser.setViewport(payload || {}));
        }
      } catch (err) {
        console.error('WebSocket message handling error:', err);
      }
    });
  });

  return { registry, broadcast };
}
