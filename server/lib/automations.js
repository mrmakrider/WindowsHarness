// server/lib/automations.js
// Schedule/event-triggered agent runs — a lightweight mirror of Manus "Automations".
// Supports schedule kinds:
//   - interval: run every `everyMs` milliseconds
//   - hourly:   run every N hours (or every hour at minute M)
//   - daily:    run at a local time "HH:MM" each day
//   - cron:     standard 5-field cron expression ("m h dom mon dow")
//   - once:     run at a fixed ISO timestamp, then stop
//
// Also includes `parseNaturalSchedule` (AI-assisted/deterministic schedule planner)
// and occurrence-safe overlap protection. Persistence is a JSON file.

import fs from 'fs';
import path from 'path';

function matchCronField(expr, val) {
  const s = String(expr || '*').trim();
  if (s === '*') return true;
  for (const part of s.split(',')) {
    const stepSplit = part.split('/');
    const base = stepSplit[0];
    const step = stepSplit[1] ? parseInt(stepSplit[1], 10) : 1;
    if (!Number.isFinite(step) || step <= 0) continue;
    if (base === '*') {
      if (val % step === 0) return true;
    } else if (base.includes('-')) {
      const [lo, hi] = base.split('-').map(Number);
      if (val >= lo && val <= hi && (val - lo) % step === 0) return true;
    } else if (parseInt(base, 10) === val) {
      return true;
    }
  }
  return false;
}

export function computeNextCronRun(cronExpr, fromMs = Date.now()) {
  const fields = String(cronExpr || '').trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const [minF, hourF, domF, monF, dowF] = fields;
  const cursor = new Date(fromMs);
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);
  // Scan up to 31 days ahead (44,640 minutes)
  for (let i = 0; i < 44640; i++) {
    if (
      matchCronField(minF, cursor.getMinutes()) &&
      matchCronField(hourF, cursor.getHours()) &&
      matchCronField(domF, cursor.getDate()) &&
      matchCronField(monF, cursor.getMonth() + 1) &&
      matchCronField(dowF, cursor.getDay())
    ) {
      return cursor.getTime();
    }
    cursor.setMinutes(cursor.getMinutes() + 1);
  }
  return null;
}

/**
 * Deterministic natural-language schedule planner ("every weekday at 9am",
 * "every 2 hours", "daily at 18:30", "every 15 minutes", "cron 0 9 * * 1-5").
 */
export function parseNaturalSchedule(instruction) {
  const text = String(instruction || '').trim();
  if (!text) return null;

  const explicitCron = text.match(/\b(?:cron\s+)?([0-9*/,-]+\s+[0-9*/,-]+\s+[0-9*/,-]+\s+[0-9*/,-]+\s+[0-9*/,-]+)\b/i);
  if (explicitCron) {
    const next = computeNextCronRun(explicitCron[1]);
    if (next) return { kind: 'cron', cron: explicitCron[1], summary: `Cron (${explicitCron[1]})` };
  }

  const minsMatch = text.match(/\bevery\s+(\d+)\s*(?:min|minute|minutes|m)\b/i);
  if (minsMatch) {
    const mins = Math.max(1, parseInt(minsMatch[1], 10));
    return { kind: 'interval', everyMs: mins * 60_000, summary: `Every ${mins} minute${mins === 1 ? '' : 's'}` };
  }

  const hrsMatch = text.match(/\bevery\s+(\d+)\s*(?:hr|hrs|hour|hours|h)\b/i);
  if (hrsMatch) {
    const hrs = Math.max(1, parseInt(hrsMatch[1], 10));
    return { kind: 'hourly', everyHours: hrs, everyMs: hrs * 3600_000, summary: `Every ${hrs} hour${hrs === 1 ? '' : 's'}` };
  }

  if (/\bhourly\b|\bevery hour\b/i.test(text)) {
    return { kind: 'hourly', everyHours: 1, everyMs: 3600_000, summary: 'Every hour' };
  }

  const timeMatch = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i);
  let hour = null;
  let minute = 0;
  if (timeMatch && (/at\s+\d|daily|weekday|morning|evening|night|am|pm/i.test(text))) {
    hour = parseInt(timeMatch[1], 10);
    minute = timeMatch[2] ? parseInt(timeMatch[2], 10) : 0;
    const ampm = timeMatch[3]?.toLowerCase();
    if (ampm === 'pm' && hour < 12) hour += 12;
    if (ampm === 'am' && hour === 12) hour = 0;
    if (hour > 23 || minute > 59) hour = null;
  }

  if (/\bweekday|weekdays|mon-fri|workdays?\b/i.test(text)) {
    const h = hour ?? 9;
    const m = minute;
    const cron = `${m} ${h} * * 1-5`;
    return { kind: 'cron', cron, summary: `Weekdays at ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}` };
  }

  if (hour !== null && /\bdaily|every day|everyday|morning|evening|night\b/i.test(text)) {
    const at = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    return { kind: 'daily', at, summary: `Daily at ${at}` };
  }

  if (/\bdaily|every day\b/i.test(text)) {
    return { kind: 'daily', at: '09:00', summary: 'Daily at 09:00' };
  }

  return null;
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

  if (kind === 'hourly') {
    const everyMs = Number(schedule.everyMs) || (Number(schedule.everyHours) || 1) * 3600_000;
    return Number.isFinite(everyMs) && everyMs > 0 ? fromMs + everyMs : null;
  }

  if (kind === 'cron') {
    return computeNextCronRun(schedule.cron, fromMs);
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

  update(id, patch = {}) {
    const item = this.items.find(a => a.id === id);
    if (!item) return null;
    if (typeof patch.name === 'string') item.name = patch.name.trim() || item.name;
    if (typeof patch.prompt === 'string') item.prompt = patch.prompt;
    if (typeof patch.enabled === 'boolean') item.enabled = patch.enabled;
    if (patch.schedule && typeof patch.schedule === 'object') {
      item.schedule = patch.schedule;
      item.nextRunAt = computeNextRun(item.schedule, Date.now());
    }
    this.save();
    return item;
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
        item.history = [
          ...(Array.isArray(item.history) ? item.history : []),
          { at: started, durationMs: item.durationMs, status: item.lastStatus, error: item.lastError || null },
        ].slice(-25);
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
