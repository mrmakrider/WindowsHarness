/**
 * routes/automations.routes.js
 *
 * Automation scheduling endpoints (Manus "Automations" mirror), extracted from
 * server/index.js. The handler depends on the automationsScheduler instance
 * constructed inside server/index.js, so it is injected via the factory.
 */
import { Router } from 'express';
import { parseNaturalSchedule, computeNextRun } from '../lib/automations.js';

export function createAutomationsRouter({ automationsScheduler }) {
  const router = Router();

  router.get('/', (req, res) => {
    res.json(automationsScheduler.list());
  });

  router.post('/', (req, res) => {
    try {
      const item = automationsScheduler.add(req.body || {});
      res.status(201).json(item);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.patch('/:id', (req, res) => {
    try {
      const updated = automationsScheduler.update(req.params.id, req.body || {});
      if (!updated) return res.status(404).json({ error: 'Automation not found' });
      res.json(updated);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/plan', async (req, res) => {
    try {
      const instruction = String(req.body?.instruction || '').trim();
      if (!instruction) return res.status(400).json({ error: 'instruction is required' });
      const parsed = parseNaturalSchedule(instruction);
      if (parsed) {
        return res.json({
          ok: true,
          source: 'parser',
          schedule: parsed,
          nextRunAt: computeNextRun(parsed, Date.now()),
        });
      }
      // Fallback via resilient LLM if natural-language phrasing is unusual
      const { callResilient } = await import('../lib/llm-call.js');
      const llmRes = await callResilient(
        `Convert this scheduling instruction into JSON ONLY: {"kind":"interval"|"hourly"|"daily"|"cron"|"once","everyMs":number,"at":"HH:MM or ISO","cron":"m h dom mon dow","summary":"short human label","prompt":"task prompt"}. Instruction: ${instruction}`,
        { maxTokens: 300 },
      );
      if (llmRes.ok) {
        const m = llmRes.text.match(/\{[\s\S]*\}/);
        if (m) {
          const obj = JSON.parse(m[0]);
          const next = computeNextRun(obj, Date.now());
          if (next) return res.json({ ok: true, source: 'llm', schedule: obj, nextRunAt: next });
        }
      }
      return res.status(422).json({ ok: false, error: 'Could not parse schedule instruction.' });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.delete('/:id', (req, res) => {
    res.json({ deleted: automationsScheduler.remove(req.params.id) });
  });

  return router;
}
