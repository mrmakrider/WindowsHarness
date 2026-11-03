// server/lib/automations.js
// Schedule/event-triggered agent runs — a lightweight mirror of Manus "Automations".
// Supports three schedule kinds:
//   - interval: run every `everyMs` milliseconds
//   - daily:    run at a local time "HH:MM" each day
//   - once:     run at a fixed ISO timestamp, then stop
//
// The scheduler core is pure and unit-testable; the server injects a `fire`
// handler that actually starts an agent run. Persistence is a JSON file.

import fs from 'fs';
import path from 'path';

function pad2(n) {
  return String(n).padStart(2, '0');
}

// Compute the next run timestamp (ms) for a schedule after `fromMs`.
export function computeNextRun(schedule, fromMs = Date.now()) {
  const from = new Date(fromMs);
  if (!schedule || typeof schedule !== 'object') return null;
  const kind = schedule.kind || 'interval';

  if (kind === 'interval') {
    const everyMs = Number(schedule.everyMs);
    if (!Number.isFinite(everyMs) || everyMs <= 0) return null;
    return fromMs + everyMs;
  }

  if (kind === 'daily') {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(schedule.at || ''));
    if (!m) return null;
    const hour = parseInt(m[1], 10);
    const minute = parseInt(m[2], 10);
    if (hour > 23 || minute > 59) return null;
    const candidate = new Date(from.getFullYear(), from.getMonth(), from.getDate(), hour, minute, 0, 0);
    if (candidate.getTime() <= fromMs) {
      candidate.setDate(candidate.getDate() + 1);
    }
    return candidate.getTime();
  }

  if (kind === 'once') {
    const at = Date.parse(schedule.at);
    if (Number.isNaN(at)) return null;
    return at > fromMs ? at : null;
  }

  return null;
}

export function isDue(automation, nowMs = Date.now()) {
  return !!automation && automation.enabled !== false && !!automation.nextRunAt && nowMs >= automation.nextRunAt;
}

export class AutomationsScheduler {
  constructor(filePath) {
    this.filePath = filePath;
    this.items = [];
    this.handler = null; // async (automation) => void
    this.running = new Set();
    this.timer = null;
    this.load();
  }

  load() {
    try {
      if (this.filePath && fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf-8'));
        if (Array.isArray(parsed)) this.items = parsed;
      }
    } catch (e) {
      this.items = [];
    }
  }

  save() {
    try {
      if (this.filePath) {
        fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
        fs.writeFileSync(this.filePath, JSON.stringify(this.items, null, 2), 'utf-8');
      }
    } catch (e) {
      /* best-effort persistence */
    }
  }

  setHandler(fn) {
    this.handler = fn;
  }

  add(input = {}) {
    const id = input.id || `auto_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const schedule = input.schedule || { kind: 'interval', everyMs: 60000 };
    const nextRunAt = computeNextRun(schedule, Date.now());
    const item = {
      id,
      name: input.name || 'Untitled automation',
      prompt: input.prompt || '',
      schedule,
      enabled: input.enabled !== false,
      sessionId: input.sessionId || null,
      createdAt: Date.now(),
      lastRunAt: null,
      lastStatus: 'idle',
      lastError: null,
      nextRunAt,
    };
    this.items.push(item);
    this.save();
    return item;
  }

  remove(id) {
    const before = this.items.length;
    this.items = this.items.filter(a => a.id !== id);
    this.running.delete(id);
    if (this.items.length !== before) this.save();
    return this.items.length !== before;
  }

  list() {
    return [...this.items];
  }

  async tick(nowMs = Date.now()) {
    const results = [];
    for (const item of this.items) {
      if (!isDue(item, nowMs)) continue;
      if (this.running.has(item.id)) continue; // prevent overlap
      this.running.add(item.id);
      const started = Date.now();
      try {
        if (this.handler) {
          await this.handler(item);
          item.lastStatus = 'ok';
        } else {
          item.lastStatus = 'skipped';
        }
      } catch (e) {
        item.lastStatus = 'error';
        item.lastError = e.message;
      } finally {
        item.lastRunAt = started;
        item.durationMs = Date.now() - started;
        item.nextRunAt = computeNextRun(item.schedule, nowMs);
        if (item.schedule.kind === 'once' && !item.nextRunAt) {
          item.enabled = false;
        }
        this.running.delete(item.id);
        results.push({ id: item.id, status: item.lastStatus, nextRunAt: item.nextRunAt });
        this.save();
      }
    }
    return results;
  }

  start(pollMs = 1000) {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick().catch(() => {}), pollMs);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

export default AutomationsScheduler;
