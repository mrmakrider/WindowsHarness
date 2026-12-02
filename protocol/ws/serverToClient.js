// protocol/ws/serverToClient.js — Schemas for events the server emits to the
// web client over the WebSocket control channel. Payloads that carry opaque
// engine data (tool output, browser DOM, approval/UI state) are validated for
// presence of their packet envelope while leaving nested details passthrough.

import { z } from 'zod';

const sessionId = z.string().min(1).optional();

const lenientPayload = z.object({}).catchall(z.unknown());

// ── agent events ─────────────────────────────────────────────────────────────
export const agentTextSchema = z.object({
  type: z.literal('agent_text'),
  payload: z.object({ delta: z.string(), sessionId }).catchall(z.unknown()),
});

export const agentThinkingSchema = z.object({
  type: z.literal('agent_thinking'),
  payload: z.object({ delta: z.string(), sessionId }).catchall(z.unknown()),
});

export const agentToolStartSchema = z.object({
  type: z.literal('agent_tool_start'),
  payload: z
    .object({
      call: z.object({ id: z.string(), name: z.string(), input: z.unknown() }),
      sessionId,
    })
    .catchall(z.unknown()),
});

export const agentToolFinishSchema = z.object({
  type: z.literal('agent_tool_finish'),
  payload: z.object({ callId: z.string(), result: z.unknown(), sessionId }).catchall(z.unknown()),
});

export const agentRunFinishedSchema = z.object({
  type: z.literal('agent_run_finished'),
  payload: z.object({ messages: z.array(z.unknown()), sessionId }).catchall(z.unknown()),
});

export const agentErrorSchema = z.object({
  type: z.literal('agent_error'),
  payload: z.object({ message: z.string(), sessionId }).catchall(z.unknown()),
});

export const cancelledSchema = z.object({
  type: z.literal('cancelled'),
  payload: lenientPayload,
});

export const agentApprovalNeededSchema = z.object({
  type: z.literal('agent_approval_needed'),
  payload: lenientPayload,
});

export const agentQuestionNeededSchema = z.object({
  type: z.literal('agent_question_needed'),
  payload: lenientPayload,
});

export const agentQuestionAutoContinuedSchema = z.object({
  type: z.literal('agent_question_auto_continued'),
  payload: lenientPayload,
});

export const messageInjectedSchema = z.object({
  type: z.literal('message_injected'),
  payload: lenientPayload,
});

export const contextCompactedSchema = z.object({
  type: z.literal('context_compacted'),
  payload: z
    .object({
      epochCount: z.number().optional(),
      newFacts: z.number().optional(),
      utilization: z.record(z.string(), z.unknown()).optional(),
    })
    .catchall(z.unknown()),
});

export const contextUsageSchema = z.object({
  type: z.literal('context_usage'),
  payload: lenientPayload,
});

export const contextNoticeSchema = z.object({
  type: z.literal('context_notice'),
  payload: lenientPayload,
});

export const goalProgressSchema = z.object({
  type: z.literal('goal_progress'),
  payload: lenientPayload,
});

export const turnStatsSchema = z.object({
  type: z.literal('turn_stats'),
  payload: lenientPayload,
});

// ── browser events ───────────────────────────────────────────────────────────
export const browserFrameSchema = z.object({
  type: z.literal('browser_frame'),
  payload: z.object({ sessionId }).catchall(z.unknown()),
});

export const browserStateChangedSchema = z.object({
  type: z.literal('browser_state_changed'),
  payload: lenientPayload,
});

export const browserConsoleLogSchema = z.object({
  type: z.literal('browser_console_log'),
  payload: lenientPayload,
});

export const browserViewportAckSchema = z.object({
  type: z.literal('browser_viewport_ack'),
  payload: z.object({ width: z.number().int(), height: z.number().int() }).catchall(z.unknown()),
});

export const browserTabLifecycleSchema = z.object({
  type: z.enum(['browser_tab_switched', 'browser_tab_opened', 'browser_tab_closed']),
  payload: lenientPayload,
});

// ── terminal / system ────────────────────────────────────────────────────────
export const termOutputSchema = z.object({
  type: z.literal('term_output'),
  payload: z.object({ data: z.string() }).catchall(z.unknown()),
});

export const upstreamUpdateAvailableSchema = z.object({
  type: z.literal('upstream_update_available'),
  payload: lenientPayload,
});

// ── discriminated union ──────────────────────────────────────────────────────
export const ServerToClientEvent = z.discriminatedUnion('type', [
  agentTextSchema,
  agentThinkingSchema,
  agentToolStartSchema,
  agentToolFinishSchema,
  agentRunFinishedSchema,
  agentErrorSchema,
  cancelledSchema,
  agentApprovalNeededSchema,
  agentQuestionNeededSchema,
  agentQuestionAutoContinuedSchema,
  messageInjectedSchema,
  contextCompactedSchema,
  contextUsageSchema,
  contextNoticeSchema,
  goalProgressSchema,
  turnStatsSchema,
  browserFrameSchema,
  browserStateChangedSchema,
  browserConsoleLogSchema,
  browserViewportAckSchema,
  browserTabLifecycleSchema,
  termOutputSchema,
  upstreamUpdateAvailableSchema,
]);

/** Parse a server->client event, throwing on invalid shape. */
export function parseServerToClientEvent(raw) {
  const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  return ServerToClientEvent.parse(parsed);
}
