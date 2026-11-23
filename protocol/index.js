// protocol/index.js — Barrel re-export for the shared wire-protocol contract.
//
// This package is the single source of truth (Phase 0.5 freeze) for:
//   - WebSocket control messages (client->server and server->client)
//   - Binary frame framing for high-bandwidth streams
//   - REST DTOs for the /api/* surface
//
// Both server/ and public/src/ import types + validators from here. In dev
// mode the validators can be attached to live payloads to catch drift early.

export { PROTOCOL_VERSION, PROTOCOL_VERSION_HEADER } from './version.js';

export {
  CHANNEL_BROWSER_FRAME,
  CHANNEL_TERMINAL_BYTES,
  HEADER_BYTES,
  buildBinaryFrame,
  parseBinaryFrame,
  isKnownChannel,
} from './binary/frames.js';

export {
  ClientToServerMessage,
  parseClientToServerMessage,
  startRunSchema,
  injectMessageSchema,
  cancelRunSchema,
  resolveApprovalSchema,
  resolveQuestionSchema,
  termInputSchema,
  termRestartSchema,
  browserMouseEventSchema,
  browserKeyEventSchema,
  browserPasteSchema,
  browserStopScreencastSchema,
  browserSetViewportSchema,
} from './ws/clientToServer.js';

export {
  ServerToClientEvent,
  parseServerToClientEvent,
  agentTextSchema,
  agentThinkingSchema,
  agentToolStartSchema,
  agentToolFinishSchema,
  agentRunFinishedSchema,
  agentErrorSchema,
  cancelledSchema,
  agentApprovalNeededSchema,
  agentQuestionNeededSchema,
  contextCompactedSchema,
  contextUsageSchema,
  browserFrameSchema,
  browserStateChangedSchema,
  browserViewportAckSchema,
  browserTabLifecycleSchema,
  termOutputSchema,
  upstreamUpdateAvailableSchema,
} from './ws/serverToClient.js';

export {
  identityDto,
  apiSettingsDto,
  sessionDto,
  historyEntryDto,
  costEntryDto,
  skillDto,
} from './rest/dto.js';
