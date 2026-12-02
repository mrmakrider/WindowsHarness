/**
 * routes/sessions.routes.js
 *
 * Sessions & chat-history endpoints, extracted from server/index.js. The block
 * depends on instance singletons (toolRegistry, agentEngine) and local file
 * helpers (loadAllSessions/saveAllSessions/historyFile) that remain in
 * server/index.js, so all of these are injected via the factory. checkpointManager
 * and the sessionsUtil helpers are module singletons and imported directly.
 */
import { Router } from 'express';
import path from 'path';
import fs from 'fs';
import { checkpointManager } from '../checkpoint.js';
import { configManager, configStore } from '../config.js';
import { filterSessions, paginateSessions, bulkDeleteSessions } from '../lib/sessionsUtil.js';
import { agentMemory } from '../memory.js';

function computeAutoCompactState(mgr) {
  const settings = mgr.getSettings() || {};
  const maxTokens = Number(settings.globalModelDefaults?.contextWindow) || Number(settings.contextLimit) || 128000;
  const defaultPct = Number(settings.globalModelDefaults?.autoCompactThreshold) || 80;
  const configured = Number(settings.autoCompactTokens) || 0;
  const effectiveThreshold =
    configured > 0 ? Math.min(maxTokens, configured) : Math.floor(maxTokens * (defaultPct / 100));
  const pctOfLimit = Math.round((effectiveThreshold / maxTokens) * 100);
  return { configured, effectiveThreshold, pctOfLimit, maxTokens };
}

function parseAutoCompactValue(raw, maxTokens) {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (!s || s === 'auto' || s === 'default' || s === '0') return 0;
  const pctMatch = s.match(/^(\d{1,3})\s*%$/);
  if (pctMatch) {
    const pct = Number(pctMatch[1]);
    if (pct < 10 || pct > 99) throw new Error('Percentage must be between 10% and 99%');
    return Math.floor((maxTokens * pct) / 100);
  }
  const unitMatch = s.match(/^(\d+(?:\.\d+)?)\s*([km])?$/);
  if (!unitMatch) {
    throw new Error('Invalid threshold. Use e.g. "64k", "120k", "1m", "75%", or "auto".');
  }
  let val = Number(unitMatch[1]);
  if (unitMatch[2] === 'k') val *= 1000;
  else if (unitMatch[2] === 'm') val *= 1000000;
  val = Math.round(val);
  if (!Number.isFinite(val) || val < 1000) {
    throw new Error('Token threshold must be at least 1,000 tokens (or "auto").');
  }
  return Math.min(val, maxTokens);
}

export function createSessionsRouter({ toolRegistry, agentEngine, loadAllSessions, saveAllSessions, historyFile }) {
  const router = Router();

  router.get('/api/sessions', (req, res) => {
    let sessions = loadAllSessions(req.scope.dataDir);
    const q = req.query.q || '';
    if (q) sessions = filterSessions(sessions, q);
    const limitRaw = parseInt(req.query.limit, 10);
    if (Number.isInteger(limitRaw) && limitRaw >= 0) {
      return res.json(paginateSessions(sessions, req.query.offset, limitRaw));
    }
    res.json(sessions);
  });

  router.get('/api/sessions/:id', (req, res) => {
    const sessions = loadAllSessions(req.scope.dataDir);
    const session = sessions.find(s => s.id === req.params.id);
    if (session) {
      res.json(session);
    } else {
      res.status(404).json({ error: 'Session not found' });
    }
  });

  router.post('/api/sessions', (req, res) => {
    const { id, title, workspace, messages } = req.body;
    let sessions = loadAllSessions(req.scope.dataDir);
    const existingIdx = id ? sessions.findIndex(s => s.id === id) : -1;
    const now = new Date().toISOString();
    const targetId = id || `session_${Date.now()}`;

    if (existingIdx >= 0) {
      sessions[existingIdx] = {
        ...sessions[existingIdx],
        id: targetId,
        title: title || sessions[existingIdx].title,
        workspace: workspace || sessions[existingIdx].workspace,
        messages: messages !== undefined ? messages : sessions[existingIdx].messages,
        updatedAt: now,
      };
    } else {
      sessions.unshift({
        id: targetId,
        title: title || 'New Conversation',
        workspace: workspace || toolRegistry.workspaceRoot,
        messages: messages || [],
        createdAt: now,
        updatedAt: now,
      });
    }

    saveAllSessions(req.scope.dataDir, sessions);
    res.json({ success: true, sessionId: targetId, sessions });
  });

  // Quick side question (/btw) — supports single-turn or multi-turn side thread
  // (`sideHistory` + optional `contextSummary`) without polluting main chat.
  router.post('/api/chat/quick', async (req, res) => {
    try {
      const prompt = String(req.body?.prompt || '').trim();
      if (!prompt) return res.status(400).json({ ok: false, error: 'prompt is required' });
      const sideHistory = Array.isArray(req.body?.sideHistory) ? req.body.sideHistory.slice(-12) : [];
      const contextSummary = String(req.body?.contextSummary || '').trim().slice(0, 2000);
      const historyBlock = sideHistory.length
        ? `\nEarlier side-thread turns:\n${sideHistory
            .map(m => `${m.role === 'assistant' ? 'Assistant' : 'User'}: ${String(m.content || '').slice(0, 600)}`)
            .join('\n')}\n`
        : '';
      const ctxBlock = contextSummary ? `\nCurrent main task context:\n${contextSummary}\n` : '';
      const { callResilient } = await import('../lib/llm-call.js');
      const result = await callResilient(
        `You are a quick side assistant inside Windows Harness (/btw). Answer the user's brief question concisely (2-6 sentences), no preamble, no markdown headers.${ctxBlock}${historyBlock}\nQuestion: ${prompt}`,
        { maxTokens: req.body?.maxTokens || 800 },
      );
      if (result.ok) return res.json({ ok: true, provider: result.provider, text: result.text });
      return res.status(502).json({ ok: false, error: result.errors.join(' | ') });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // ── Universal Memory Folders, World-Book Triggers & Memory Map ───────────
  router.get('/api/memory', (req, res) => {
    try {
      const items = agentMemory.list({
        tag: req.query.tag || null,
        section: req.query.section || null,
        folder: req.query.folder || null,
        limit: Number(req.query.limit) || 500,
      });
      res.json({ items, folders: agentMemory.listFolders(), stats: agentMemory.stats() });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/api/memory', (req, res) => {
    try {
      const result = agentMemory.add({
        ...(req.body || {}),
        scope: req.body?.scope ?? toolRegistry?.workspaceRoot ?? null,
      });
      if (result.error) return res.status(400).json(result);
      res.status(201).json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.patch('/api/memory/:id', (req, res) => {
    try {
      const result = agentMemory.update(req.params.id, req.body || {});
      if (result.error) return res.status(404).json(result);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.delete('/api/memory/:id', (req, res) => {
    try {
      res.json(agentMemory.remove(req.params.id));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/api/memory/bulk-move', (req, res) => {
    try {
      res.json(agentMemory.moveEntries(req.body?.ids || [], req.body?.folder || 'fact'));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/api/memory/bulk-delete', (req, res) => {
    try {
      res.json(agentMemory.deleteEntries(req.body?.ids || []));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/api/memory/folders', (req, res) => {
    res.json({ folders: agentMemory.listFolders() });
  });

  router.post('/api/memory/folders', (req, res) => {
    const result = agentMemory.createFolder(req.body?.name, req.body?.allowedAgents || []);
    if (result.error) return res.status(400).json(result);
    res.status(201).json(result);
  });

  router.delete('/api/memory/folders/:name', (req, res) => {
    const result = agentMemory.deleteFolder(req.params.name, {
      moveTo: req.query.moveTo || 'fact',
      deleteEntries: req.query.deleteEntries === 'true',
    });
    if (result.error) return res.status(400).json(result);
    res.json(result);
  });

  router.get('/api/memory/graph', (req, res) => {
    try {
      res.json(agentMemory.buildGraph());
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/api/sessions/bulk-delete', (req, res) => {
    try {
      const result = bulkDeleteSessions(loadAllSessions(req.scope.dataDir), req.body?.ids);
      saveAllSessions(req.scope.dataDir, result.sessions);
      res.json({ success: true, deleted: result.deleted, remaining: result.remaining });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.delete('/api/sessions/:id', (req, res) => {
    let sessions = loadAllSessions(req.scope.dataDir);
    sessions = sessions.filter(s => s.id !== req.params.id);
    saveAllSessions(req.scope.dataDir, sessions);
    res.json({ success: true, sessions });
  });

  router.delete('/api/sessions', (req, res) => {
    saveAllSessions(req.scope.dataDir, []);
    res.json({ success: true, sessions: [] });
  });

  router.get('/api/history', (req, res) => {
    try {
      const f = historyFile(req.scope.dataDir);
      if (fs.existsSync(f)) {
        const data = JSON.parse(fs.readFileSync(f, 'utf-8'));
        return res.json(data);
      }
    } catch {}
    res.json({ messages: [] });
  });

  router.post('/api/history', (req, res) => {
    try {
      fs.writeFileSync(historyFile(req.scope.dataDir), JSON.stringify(req.body, null, 2), 'utf-8');
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.delete('/api/history', (req, res) => {
    try {
      const f = historyFile(req.scope.dataDir);
      if (fs.existsSync(f)) fs.unlinkSync(f);
      if (agentEngine && agentEngine.activeRun) {
        const targetSid = req.body?.sessionId || req.query?.sessionId || null;
        agentEngine.cancel(targetSid, req.scope?.userId || null);
      }
      res.json({ success: true, message: 'History cleared' });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // 8.1. Checkpoint Undo
  router.post('/api/history/undo', (req, res) => {
    try {
      const sessionId = req.body?.sessionId || null;
      const result = checkpointManager.rollbackLastTurn(sessionId);
      if (!result.success) {
        return res.json({ success: false, message: result.message || 'No modifications to undo' });
      }

      // Also pop the last agent turn from chat-history.json if present
      let history = [];
      const f = historyFile(req.scope.dataDir);
      if (fs.existsSync(f)) {
        try {
          const data = JSON.parse(fs.readFileSync(f, 'utf-8'));
          history = data.messages || [];
          // Pop back to the last user message or remove the last assistant message
          while (history.length > 0 && history[history.length - 1].role !== 'user') {
            history.pop();
          }
          if (history.length > 0) {
            history.pop(); // remove user message too so turn is fully rolled back
          }
          fs.writeFileSync(f, JSON.stringify({ messages: history }, null, 2), 'utf-8');
        } catch {}
      }

      res.json({
        success: true,
        turnId: result.turnId,
        timestamp: result.timestamp,
        reverted: result.reverted,
        remainingMessages: history.length,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // 8.2. History Micro-Compaction
  router.post('/api/history/compact', (req, res) => {
    try {
      const f = historyFile(req.scope.dataDir);
      if (!fs.existsSync(f)) {
        return res.json({ success: true, message: 'History is empty', compacted: 0 });
      }

      const data = JSON.parse(fs.readFileSync(f, 'utf-8'));
      const messages = data.messages || [];
      if (messages.length <= 4) {
        return res.json({ success: true, message: 'History is already compact', compacted: 0, messages });
      }

      let tokensSavedEst = 0;
      // Keep the last 4 messages intact, compact older tool responses
      const cutoff = messages.length - 4;
      for (let i = 0; i < cutoff; i++) {
        const msg = messages[i];
        if (msg.role === 'tool' && typeof msg.content === 'string' && msg.content.length > 300) {
          const origLen = msg.content.length;
          const preview = msg.content.slice(0, 160).replace(/\n/g, ' ');
          msg.content = `[Output compacted to save context: ${preview}... (${origLen} chars total)]`;
          tokensSavedEst += Math.round((origLen - msg.content.length) / 4);
        } else if (msg.role === 'assistant' && msg.thinking && msg.thinking.length > 200) {
          const origLen = msg.thinking.length;
          msg.thinking = msg.thinking.slice(0, 150) + '... [older reasoning compacted]';
          tokensSavedEst += Math.round((origLen - msg.thinking.length) / 4);
        }
      }

      fs.writeFileSync(f, JSON.stringify({ messages }, null, 2), 'utf-8');
      res.json({
        success: true,
        compactedCount: cutoff,
        tokensSavedEst,
        messages,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // 8.3. Tiered Sieve Memory (lossless long-context continuation)
  router.get('/api/history/tiered/stats', async (req, res) => {
    try {
      const { getTieredMemory } = await import('../lib/tieredMemory.js');
      const sessionId = req.query.sessionId || 'default';
      const mem = getTieredMemory({ sessionId, dataDir: path.join(req.scope.dataDir, 'tiered') });
      res.json({ success: true, memory: mem.stats() });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/api/history/tiered/compact', async (req, res) => {
    try {
      const { getTieredMemory } = await import('../lib/tieredMemory.js');
      const sessionId = req.body?.sessionId || 'default';
      let messages = req.body?.messages || [];
      const f = historyFile(req.scope.dataDir);
      if (!messages.length && fs.existsSync(f)) {
        try {
          const data = JSON.parse(fs.readFileSync(f, 'utf-8'));
          messages = data.messages || [];
        } catch {
          /* ignore */
        }
      }
      const mem = getTieredMemory({ sessionId, dataDir: path.join(req.scope.dataDir, 'tiered') });
      mem.ingest(messages);
      const result = await mem.buildResident(messages, { skipCompaction: false });
      res.json({
        success: true,
        compacted: result.compacted,
        messageCount: result.messages.length,
        originalCount: messages.length,
        compaction: result.compaction || null,
        utilization: mem.utilization(result.messages),
        stats: mem.stats(),
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // 8.4. Token & Cost Stats
  router.get('/api/history/stats', (req, res) => {
    try {
      let messages = [];
      const f = historyFile(req.scope.dataDir);
      if (fs.existsSync(f)) {
        const data = JSON.parse(fs.readFileSync(f, 'utf-8'));
        messages = data.messages || [];
      }

      let charCount = 0;
      for (const msg of messages) {
        if (msg.content)
          charCount += typeof msg.content === 'string' ? msg.content.length : JSON.stringify(msg.content).length;
        if (msg.thinking) charCount += msg.thinking.length;
        if (msg.toolCalls) charCount += JSON.stringify(msg.toolCalls).length;
      }

      const estimatedTokens = Math.round(charCount / 4);
      const mgr = req.scope?.dataDir ? configStore.getForUser(req.scope.userId, req.scope.dataDir) : configManager;
      const autoCompact = computeAutoCompactState(mgr);
      const maxTokens = autoCompact.maxTokens;
      const percentUsed = Math.min(100, Math.round((estimatedTokens / maxTokens) * 100));

      res.json({
        messageCount: messages.length,
        estimatedTokens,
        maxTokens,
        percentUsed,
        autoCompact,
        canUndo: checkpointManager.canUndo(),
        lastModifiedFiles: checkpointManager.getLastCheckpointFiles(),
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // 8.5. Auto-compaction threshold configuration (/autocompact)
  router.get('/api/history/autocompact', (req, res) => {
    try {
      const mgr = req.scope?.dataDir ? configStore.getForUser(req.scope.userId, req.scope.dataDir) : configManager;
      res.json({ success: true, ...computeAutoCompactState(mgr) });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/api/history/autocompact', (req, res) => {
    try {
      const mgr = req.scope?.dataDir ? configStore.getForUser(req.scope.userId, req.scope.dataDir) : configManager;
      const current = computeAutoCompactState(mgr);
      const parsedTokens = parseAutoCompactValue(req.body?.value, current.maxTokens);
      mgr.saveSettings({ autoCompactTokens: parsedTokens });
      res.json({ success: true, ...computeAutoCompactState(mgr) });
    } catch (err) {
      res.status(400).json({ success: false, error: err.message });
    }
  });

  // 8.6. Live Voice Mode single conversational turn
  router.post('/api/live/turn', async (req, res) => {
    try {
      const message = String(req.body?.message || '').trim();
      if (!message) {
        return res.status(400).json({ error: 'message is required' });
      }
      if (!agentEngine || typeof agentEngine.askLive !== 'function') {
        return res.status(503).json({ error: 'Agent engine unavailable' });
      }
      const conversation = Array.isArray(req.body?.conversation) ? req.body.conversation : [];
      const accessLevel = req.body?.accessLevel || undefined;
      const mgr = req.scope?.dataDir ? configStore.getForUser(req.scope.userId, req.scope.dataDir) : configManager;
      const result = await agentEngine.askLive({
        message,
        conversation,
        accessLevel,
        configManager: mgr,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}
