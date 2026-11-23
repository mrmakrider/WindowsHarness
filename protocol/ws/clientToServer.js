// protocol/ws/clientToServer.js — Schemas for messages the web client sends
// to the server over the WebSocket control channel.

import { z } from 'zod';

const sessionId = z.string().min(1);

// ── start_run ────────────────────────────────────────────────────────────────
export const startRunSchema = z.object({
  type: z.literal('start_run'),
  payload: z
    .object({
      sessionId,
      prompt: z.string().min(1),
      conversationType: z.string().optional(),
      mediaOptions: z
        .object({
          imageGen: z.string().optional(),
          videoGen: z.string().optional(),
          audioGen: z.string().optional(),
          adaptiveMediaRouting: z.boolean().optional(),
        })
        .catchall(z.unknown())
        .optional(),
      history: z.array(z.unknown()).optional(),
      permissionMode: z.string().optional(),
      agentMode: z.string().optional(),
      activeModel: z.string().optional(),
    })
    .catchall(z.unknown()),
});

export const injectMessageSchema = z.object({
  type: z.literal('inject_message'),
  payload: z
    .object({ sessionId, text: z.string().min(1) })
    .catchall(z.unknown()),
});

export const cancelRunSchema = z.object({
  type: z.literal('cancel_run'),
  payload: z.object({ sessionId }).catchall(z.unknown()),
});

export const resolveApprovalSchema = z.object({
  type: z.literal('resolve_approval'),
  payload: z
    .object({ approved: z.boolean(), sessionId: sessionId.optional() })
    .catchall(z.unknown()),
});

export const resolveQuestionSchema = z.object({
  type: z.literal('resolve_question'),
  payload: z
    .object({ answer: z.string(), sessionId: sessionId.optional() })
    .catchall(z.unknown()),
});

// ── terminal ─────────────────────────────────────────────────────────────────
export const termInputSchema = z.object({
  type: z.literal('term_input'),
  payload: z.object({ input: z.string() }).catchall(z.unknown()),
});

export const termRestartSchema = z.object({
  type: z.literal('term_restart'),
  payload: z
    .object({ cols: z.number().int().positive(), rows: z.number().int().positive() })
    .catchall(z.unknown()),
});

// ── browser ──────────────────────────────────────────────────────────────────
export const browserMouseEventSchema = z.object({
  type: z.literal('browser_mouse_event'),
  payload: z.record(z.string(), z.unknown()),
});

export const browserKeyEventSchema = z.object({
  type: z.literal('browser_key_event'),
  payload: z.record(z.string(), z.unknown()),
});

export const browserPasteSchema = z.object({
  type: z.literal('browser_paste'),
  payload: z.object({ text: z.string() }).catchall(z.unknown()),
});

export const browserStopScreencastSchema = z.object({
  type: z.literal('browser_stop_screencast'),
  payload: z.record(z.string(), z.unknown()).optional(),
});

export const browserSetViewportSchema = z.object({
  type: z.literal('browser_set_viewport'),
  payload: z
    .object({ width: z.number().int().positive(), height: z.number().int().positive() })
    .catchall(z.unknown()),
});

// ── discriminated union ──────────────────────────────────────────────────────
export const ClientToServerMessage = z.discriminatedUnion('type', [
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
]);

/** Parse a client->server text message, throwing on invalid shape. */
export function parseClientToServerMessage(raw) {
  const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  return ClientToServerMessage.parse(parsed);
}
