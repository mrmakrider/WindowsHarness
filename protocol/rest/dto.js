// protocol/rest/dto.js — Shared REST DTO schemas for the /api/* surface.
// Mirrors the route mounts in server/app.js. Kept minimal; extended as each
// endpoint is migrated onto the contract in Phase 1.

import { z } from 'zod';

export const identityDto = z.object({
  userId: z.string().min(1),
  displayName: z.string().optional(),
});

// Provider settings as returned by GET /api/settings. Keys are masked server
// side (REDACTED_SECRET) so the raw secret never reaches the client.
export const apiSettingsDto = z
  .object({
    providers: z.record(
      z.string(),
      z
        .object({
          provider: z.string().optional(),
          model: z.string().optional(),
          apiKey: z.string().optional(), // masked; never a live secret
          baseUrl: z.string().url().optional(),
        })
        .catchall(z.unknown()),
    ),
    activeModel: z.string().optional(),
    permissionMode: z.string().optional(),
    agentMode: z.string().optional(),
  })
  .catchall(z.unknown());

export const sessionDto = z
  .object({
    id: z.string().min(1),
    title: z.string().optional(),
    messages: z.array(z.unknown()).default([]),
    createdAt: z.string().optional(),
    updatedAt: z.string().optional(),
  })
  .catchall(z.unknown());

export const historyEntryDto = z
  .object({
    id: z.string().min(1),
    summary: z.string().optional(),
    ts: z.string().optional(),
  })
  .catchall(z.unknown());

export const costEntryDto = z
  .object({
    sessionId: z.string().optional(),
    model: z.string().optional(),
    tokensIn: z.number().int().nonnegative().optional(),
    tokensOut: z.number().int().nonnegative().optional(),
    costUsd: z.number().nonnegative().optional(),
  })
  .catchall(z.unknown());

export const skillDto = z
  .object({
    id: z.string().min(1),
    name: z.string().optional(),
    description: z.string().optional(),
  })
  .catchall(z.unknown());
