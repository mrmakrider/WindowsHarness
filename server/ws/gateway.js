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
import { WebSocket } from 'ws';
import { RunSessionRegistry } from './sessionRegistry.js';
import { parseInbound, sendFrame } from './protocol.js';
import { guardClientToServerMessage } from '../lib/protocolGuard.js';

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
 */
export function attachWebSocketGateway(opts) {
  const {
    wss,
    agentEngine,
    terminalSession,
    browserController,
    toolRegistry,
    repoUpdater,
    maskSecrets = p => p,
  } = opts;

  const registry = new RunSessionRegistry(agentEngine, maskSecrets);

  const broadcast = (type, payload) => {
    const msg = JSON.stringify({ type, payload });
    wss.clients.forEach(client => {
      if (client.readyState === WebSocket.OPEN) client.send(msg);
    });
  };

  // Global forwarders (registered once, not per-connection).
  repoUpdater.on('update-available', status => broadcast('upstream_update_available', status));
  terminalSession.on('data', data => broadcast('term_output', { data: maskSecrets(data) }));
  browserController.on('state_changed', state => broadcast('browser_state_changed', state));
  browserController.on('screencast_frame', frame =>
    broadcast('browser_frame', {
      data: frame.data,
      metadata: frame.metadata,
      timestamp: frame.timestamp,
    }),
  );
  browserController.on('console_log', log => broadcast('browser_console_log', log));

  wss.on('connection', ws => {
    ws.on('message', async raw => {
      try {
        const { type, payload } = parseInbound(raw);

        // Optional dev-mode contract check (HARNESS_PROTOCOL_VALIDATION=1).
        // Non-blocking: logs a warning on violated, already-frozen types.
        guardClientToServerMessage({ type, payload });

        if (type === 'start_run') {
          const runSessionId = payload.sessionId || `session_${Date.now()}`;
          const { cleanup } = registry.start(runSessionId, frame => sendFrame(ws, frame.type, frame.payload));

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
              sendFrame(ws, 'agent_error', { sessionId: runSessionId, message: e.message });
            })
            .finally(cleanup);
        } else if (type === 'inject_message' || type === 'steer_run') {
          const text = payload?.text || payload?.prompt || '';
          const targetSessionId = payload?.sessionId;
          const ok = agentEngine.injectUserMessage(text, targetSessionId);
          sendFrame(ws, 'message_injected_ack', {
            success: ok,
            text,
            sessionId: targetSessionId,
          });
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
          if (browserController.lastFrameData) {
            sendFrame(ws, 'browser_frame', {
              data: browserController.lastFrameData,
              timestamp: Date.now(),
            });
          }
        } else if (type === 'browser_stop_screencast') {
          await browserController.stopScreencast();
        } else if (type === 'browser_mouse_event') {
          sendFrame(ws, 'browser_mouse_ack', await browserController.dispatchMouseEvent(payload || {}));
        } else if (type === 'browser_mouse_move') {
          sendFrame(ws, 'browser_mouse_move_ack', await browserController.humanMouseMove(payload || {}));
        } else if (type === 'browser_drag') {
          sendFrame(ws, 'browser_drag_ack', await browserController.drag(payload || {}));
        } else if (type === 'browser_wait_popup') {
          sendFrame(ws, 'browser_wait_popup_ack', await browserController.waitForNewTab(payload || {}));
        } else if (type === 'browser_oauth_approve') {
          sendFrame(ws, 'browser_oauth_approve_ack', await browserController.approveOAuth(payload || {}));
        } else if (type === 'browser_key_event') {
          sendFrame(ws, 'browser_key_ack', await browserController.dispatchKeyEvent(payload || {}));
        } else if (type === 'browser_paste') {
          sendFrame(ws, 'browser_paste_ack', await browserController.pasteText(payload || {}));
        } else if (type === 'browser_set_viewport') {
          sendFrame(ws, 'browser_viewport_ack', await browserController.setViewport(payload || {}));
        }
      } catch (err) {
        console.error('WebSocket message handling error:', err);
      }
    });
  });

  return { registry, broadcast };
}
