/**
 * memoryOrchestrator.js — Memory recall + tiered (sieve) memory orchestration.
 *
 * Extracted from server/agentEngine.js run() (Neon agentEngine decomposition,
 * step 5 per the planned seam map). These helpers are stateful in the sense
 * that they mutate the caller's `workingMessages` and emit events, but all such
 * deps are injected explicitly (no module-global mutable state; no emit() leaks
 * into pure logic).
 */

import path from 'path';
import { getUserDataDir } from '../lib/userIdentity.js';

/**
 * Auto-recall project memory so prior decisions/conventions/facts ground the
 * run, injecting a system note when relevant results exist.
 */
export function recallProjectMemory({
  agentMemory,
  query,
  history,
  workspaceRoot,
  workingMessages,
  emit,
  sessionId,
}) {
  try {
    const recallQuery = query || (history?.length ? String(history[0]?.content || '') : '');
    const recalled = agentMemory.recall(recallQuery, {
      limit: 8,
      scope: path.basename(workspaceRoot) || workspaceRoot,
      minImportance: 1,
    });
    if (recalled.success && recalled.results.length > 0) {
      const lines = recalled.results.map(
        r => `- ${r.content}${r.tags?.length ? ` [tags: ${r.tags.join(', ')}]` : ''}`,
      );
      workingMessages.unshift({ role: 'system', content: '[Recalled project memory]\n' + lines.join('\n') });
      emit('memory_recalled', { sessionId, count: recalled.results.length });
    }
  } catch {
    // Memory recall must never break the agent loop; degrade gracefully.
  }
}

/**
 * Create + seed the tiered (sieve) memory for a run, auto-compacting the
 * resident view on first build. Returns the tiered memory handle, or null on
 * any failure (graceful degradation).
 */
export async function createTieredMemory({
  getTieredMemory,
  sessionId,
  workspaceRoot,
  pConfig,
  configManager,
  workingMessages,
  emit,
}) {
  try {
    const maxContext =
      pConfig?.contextWindow ||
      configManager?.getSettings?.()?.globalModelDefaults?.contextWindow ||
      configManager?.getSettings?.()?.contextLimit ||
      128000;
    const thresholdPct = (configManager?.getSettings?.()?.globalModelDefaults?.autoCompactThreshold || 80) / 100;
    const softLimit = Math.floor(maxContext * thresholdPct);

    const tieredMemory = getTieredMemory({
      sessionId,
      dataDir: path.join(getUserDataDir(workspaceRoot || process.cwd()), 'tiered'),
      softLimit,
      contextLimit: maxContext,
    });
    tieredMemory.ingest(workingMessages);

    const residentStart = await tieredMemory.buildResident(workingMessages);
    if (residentStart.compacted) {
      workingMessages.length = 0;
      workingMessages.push(...residentStart.messages);
      emit('context_compacted', {
        sessionId,
        compaction: residentStart.compaction,
        utilization: tieredMemory.utilization(workingMessages),
      });
    }
    return tieredMemory;
  } catch {
    // Tiered memory must never break the agent loop; degrade gracefully.
    return null;
  }
}

/**
 * Auto-compact on the fly if the growing resident view re-crosses the soft
 * threshold. No-op when tiered memory is unavailable.
 */
export async function maybeCompactResident({ tieredMemory, workingMessages, sessionId, emit }) {
  if (!tieredMemory) return;
  try {
    const residentMid = await tieredMemory.buildResident(workingMessages);
    if (residentMid.compacted) {
      workingMessages.length = 0;
      workingMessages.push(...residentMid.messages);
      emit('context_compacted', {
        sessionId,
        compaction: residentMid.compaction,
        utilization: tieredMemory.utilization(workingMessages),
      });
    }
  } catch {
    // ignore — streaming must proceed regardless
  }
}

/**
 * Persist the final conversation into the lossless cold archive.
 */
export async function finalizeTieredMemory({ tieredMemory, workingMessages }) {
  if (!tieredMemory) return;
  try {
    tieredMemory.ingest(workingMessages);
  } catch {
    // ignore
  }
}
