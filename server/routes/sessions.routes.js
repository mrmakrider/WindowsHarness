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
import { filterSessions, paginateSessions, bulkDeleteSessions } from '../lib/sessionsUtil.js';

export function createSessionsRouter({
  toolRegistry,
  agentEngine,
  loadAllSessions,
  saveAllSessions,
  historyFile,
}) {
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

  // Quick side question (/btw) — a one-shot LLM call that does not touch the
  // active conversation, its history, or any running agent.
  router.post('/api/chat/quick', async (req, res) => {
    try {
      const prompt = String(req.body?.prompt || '').trim();
      if (!prompt) return res.status(400).json({ ok: false, error: 'prompt is required' });
      const { callResilient } = await import('../lib/llm-call.js');
      const result = await callResilient(
        `You are a quick side assistant inside Windows Harness. Answer the user's brief question concisely (2-6 sentences), no preamble, no markdown headers. Question: ${prompt}`,
        { maxTokens: req.body?.maxTokens || 800 },
      );
      if (result.ok) return res.json({ ok: true, provider: result.provider, text: result.text });
      return res.status(502).json({ ok: false, error: result.errors.join(' | ') });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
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
        agentEngine.cancel();
      }
      res.json({ success: true, message: 'History cleared' });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // 8.1. Checkpoint Undo
  router.post('/api/history/undo', (req, res) => {
    try {
      const result = checkpointManager.rollbackLastTurn();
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
        if (msg.content) charCount += typeof msg.content === 'string' ? msg.content.length : JSON.stringify(msg.content).length;
        if (msg.thinking) charCount += msg.thinking.length;
        if (msg.toolCalls) charCount += JSON.stringify(msg.toolCalls).length;
      }

      const estimatedTokens = Math.round(charCount / 4);
      const maxTokens = 128000;
      const percentUsed = Math.min(100, Math.round((estimatedTokens / maxTokens) * 100));

      res.json({
        messageCount: messages.length,
        estimatedTokens,
        maxTokens,
        percentUsed,
        canUndo: checkpointManager.canUndo(),
        lastModifiedFiles: checkpointManager.getLastCheckpointFiles(),
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}
