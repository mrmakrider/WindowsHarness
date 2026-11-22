/**
 * server/validation/schemas.js
 *
 * Zod validation schemas for all state-changing /api request bodies.
 *
 * Middleware using these schemas should respond 400 with the Zod issue
 * details when validation fails, before the route handler runs.
 */
import { z } from 'zod';

// --- Auth ---

export const authRegisterSchema = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

export const authLoginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

// --- Settings ---

export const settingsPatchSchema = z.object({}).passthrough(); // validated by configManager

// --- Generate image ---

export const generateImageSchema = z.object({
  prompt: z.string().min(1).max(4000),
  model: z.string().optional(),
  width: z.coerce.number().min(256).max(2048).optional(),
  height: z.coerce.number().min(256).max(2048).optional(),
});

// --- ChatBridge routes ---

export const cbCreateConversationSchema = z.object({
  title: z.string().max(120).optional(),
});

export const cbSwitchSchema = z.object({
  convId: z.string().min(1),
  profileId: z.string().min(1),
});

export const cbAskSchema = z.object({
  convId: z.string().min(1),
  query: z.string().min(1).max(8000),
  profileId: z.string().optional(),
  allowEdits: z.boolean().optional(),
});

export const cbQuerySchema = z.object({
  provider: z.string().min(1),
  prompt: z.string().min(1).max(8000),
  profileId: z.string().optional(),
});

export const cbCaptureSchema = z.object({
  profileId: z.string().min(1),
});

// --- Skills ---

export const skillSaveSchema = z.object({
  content: z.string().min(1).max(20000, 'Skill content exceeds maximum limit of 20,000 characters'),
  target: z.enum(['user', 'workspace']).optional().default('user'),
});

export const skillPatchSchema = z.object({
  name: z.string().min(1).max(64),
  oldString: z.string().min(1),
  newString: z.string().min(1),
});

export const skillCreateSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'Invalid skill identifier'),
  name: z.string().min(1).max(128),
  category: z.string().max(64).optional().default('Custom'),
  description: z.string().max(2000).optional().default(''),
  promptTemplate: z.string().max(20000).optional().default(''),
  icon: z.string().max(16).optional().default('✨'),
  author: z.string().max(128).optional().default('User'),
  version: z.string().max(32).optional().default('1.0.0'),
  tags: z.array(z.string().max(32)).optional(),
});

export const skillImportSchema = z
  .object({
    url: z.string().url().optional(),
    content: z.union([z.string(), z.object({})]).optional(),
    filename: z.string().optional(),
  })
  .refine(data => data.url || data.content, {
    message: 'Must provide either "url" or "content" to import a skill.',
  });

export const skillManageSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), content: z.string().min(1).max(20000) }),
  z.object({
    action: z.literal('patch'),
    name: z.string().min(1),
    oldString: z.string().min(1),
    newString: z.string().min(1),
  }),
  z.object({ action: z.literal('delete'), name: z.string().min(1) }),
  z.object({ action: z.literal('view'), name: z.string().min(1), filePath: z.string().optional() }),
]);

// --- Phase 4: Context Budget ---

export const compactMessagesSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.string().min(1),
        content: z.string().optional(),
        thinking: z.string().optional(),
      }),
    )
    .max(10000),
  softLimit: z.coerce.number().min(1024).max(1000000).optional(),
  hardLimit: z.coerce.number().min(1024).max(2000000).optional(),
  keepRecent: z.coerce.number().min(1).max(1000).optional(),
});

export const estimateContextSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.string().min(1),
        content: z.string().optional(),
        thinking: z.string().optional(),
      }),
    )
    .max(10000),
  systemPrompt: z.string().max(50000).optional(),
  toolSchemas: z.array(z.object({})).max(1000).optional(),
  maxLimit: z.coerce.number().min(1024).max(2000000).optional(),
});

// --- Phase 4: Live Mode ---

export const liveModeAccessSchema = z.enum(['TALK', 'READ', 'START_TASKS']);

export const startTaskSchema = z.object({
  brief: z.string().min(1).max(10000),
});

export const liveTranscriptSchema = z.object({
  exchanges: z
    .array(
      z.object({
        user: z.string().max(10000).optional(),
        assistant: z.string().max(10000).optional(),
      }),
    )
    .max(1000),
});

// --- Phase 4: Run Recovery ---

export const resolvePromptSchema = z.object({
  chatPrompt: z.string().max(10000).optional().nullable(),
  appPrompt: z.string().max(10000).optional().nullable(),
});

export const customPromptSchema = z.object({
  typed: z.string().max(10000).optional().nullable(),
  fallback: z.string().max(10000).optional().nullable(),
});

export const isInternalChatContinuationSchema = z.object({
  id: z.string().max(500).optional().nullable(),
});

// --- Phase 4: Search Pool ---

export const searchExecuteSchema = z.object({
  query: z.string().min(1).max(10000),
  count: z.coerce.number().min(1).max(50).optional().default(8),
  engine: z.enum(['auto', 'duckduckgo', 'bing', 'brave', 'google']).optional().default('auto'),
  freshness: z.enum(['day', 'week', 'month', 'year']).optional(),
  language: z.string().max(10).optional(),
  country: z.string().max(10).optional(),
});

export const searchKeyPoolSchema = z.object({
  keys: z.array(z.string().min(10).max(500)).max(100),
  provider: z.string().min(1).max(64).default('generic'),
});

// --- Phase 4: Storage Scanner ---

export const storageScanSchema = z.object({
  workspaceRoot: z.string().min(1).max(1000).optional(),
  dataDir: z.string().min(1).max(1000).optional(),
  timeBudgetMs: z.coerce.number().min(1000).max(300000).optional(),
  maxEntries: z.coerce.number().min(100).max(1000000).optional(),
  cacheTtlMs: z.coerce.number().min(0).max(86400000).optional(),
});

export const storageCleanSchema = z.object({
  candidateIds: z.array(z.string().min(1).max(128)).max(100),
});
