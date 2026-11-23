/**
 * TieredSessionMemory
 *
 * A "Tiered Sieve Memory" implementation for continuing very long conversations
 * inside fixed-size context windows (e.g. 128k tokens) without losing the
 * subject or the full conversation.
 *
 * Design (three tiers):
 *   1. RESIDENT — the bounded message array actually sent to the model. It is
 *      built from: recent verbatim turns + a compact set of epoch summaries +
 *      any pinned fact-ledger recalls. Everything here is a *view*, not the
 *      source of truth.
 *   2. WARM — hierarchical epoch summaries. Each epoch packs a contiguous slice
 *      of older conversation into a structured, fixed-template summary. Old
 *      epochs merge recursively (coarser summaries) to keep the resident view
 *      bounded.
 *   3. COLD — a lossless archive of the *entire* verbatim conversation
 *      (every message ever seen), persisted to disk per-session, plus a
 *      deduplicated fact ledger (durable facts / decisions) that survives even
 *      semantic drift in the warm summaries.
 *
 * Because the cold archive retains the full transcript and is queryable, the
 * conversation is never lost — only the *resident* projection is condensed.
 *
 * Automatic trigger: each resident build estimates tokens; when usage reaches a
 * soft threshold (default 78% of a 128k window), the oldest safe-to-evict
 * segments are folded into epoch summaries and the fact ledger, and the
 * resident view is rebuilt. This is self-triggering — no manual action.
 *
 * Summary generation is deliberately pluggable: pass `opts.summarizer` (an
 * async `(epochMessages) => summaryObject`) to use the real LLM. When omitted,
 * a deterministic extractive summarizer is used so the module stays
 * dependency-free and unit-testable offline.
 */
import path from 'path';
import { estimateMessagesTokens } from './contextBudget.js';
import { SqliteStore } from './sqliteStore.js';

const DEFAULT_SOFT_LIMIT = 100000; // ~78% of 128k
const DEFAULT_HARD_LIMIT = 124000; // never exceed this in the resident view
const DEFAULT_RECENT_TOKEN_BUDGET = 42000; // max tokens of verbatim recent tail
const DEFAULT_EPOCH_TOKEN_TARGET = 18000; // grouped epoch size before summarizing
const DEFAULT_SUMMARY_TOKEN_BUDGET = 1600; // cap per generated summary block

// One row per session; payload holds the full serialized tiered-memory state.
const TIERED_MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS tiered_sessions (
     session_id TEXT PRIMARY KEY,
     payload TEXT NOT NULL
   );`,
];

// Stop-words used by the deterministic extractive summarizer.
const STOPWORDS = new Set(
  'a,an,and,are,as,at,be,but,by,for,from,had,has,have,he,her,his,i,in,into,is,it,its,me,my,not,of,on,or,our,she,so,that,the,their,them,then,there,these,they,this,to,us,was,we,were,what,when,where,which,who,will,with,would,you,your'.split(
    ',',
  ),
);

/** Normalize text for stable hashing / dedupe. */
function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Stable 32-bit-ish hash of a string (FNV-1a). */
function hashString(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

/** Flatten a message object into plain text for summarization. */
function messageToText(m) {
  if (!m) return '';
  const parts = [];
  if (typeof m.content === 'string' && m.content) parts.push(m.content);
  if (typeof m.thinking === 'string' && m.thinking) parts.push(m.thinking);
  if (Array.isArray(m.toolCalls)) {
    for (const c of m.toolCalls) {
      if (c && c.name) {
        parts.push(`tool:${c.name}${typeof c.arguments === 'string' ? ` ${c.arguments}` : ''}`);
      }
    }
  }
  return parts.join('\n');
}

/** Simple sentence splitter. Respects line boundaries as separators. */
function splitSentences(text) {
  return String(text || '')
    .split(/\n+/)
    .flatMap(line =>
      line
        .split(/(?<=[.!?])\s+/)
        .map(s => s.trim())
        .filter(s => s.length > 8),
    );
}

/** A sentence longer than this is truncated for scoring purposes. */
const MAX_SENTENCE_CHARS = 1200;

/** Tokenize a sentence into content-word tokens (stopwords removed). */
function tokenize(sentence) {
  return sentence
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length > 1 && !STOPWORDS.has(t));
}

/** Decide whether a sentence looks like a durable fact/decision. */
function classifySentence(sentence) {
  const s = sentence.toLowerCase();
  const cues = {
    decision: [
      'decided',
      'we will',
      "we'll",
      'chose',
      'chosen',
      'going with',
      'final answer',
      'conclusion',
      'agreed',
      'the plan',
      'i will',
      "i'll",
    ],
    fact: [
      'must',
      'always',
      'never',
      'uses',
      'is configured',
      'requires',
      'returns',
      'is a',
      'are',
      'has',
      'project',
      'file',
      'path',
      'command',
      'tool',
      'default',
    ],
    open: [
      '?',
      'maybe',
      'perhaps',
      'could',
      'should we',
      'open question',
      'need to decide',
      'todo',
      'pending',
      'unresolved',
    ],
  };
  const tags = [];
  let score = 0;
  for (const [kind, list] of Object.entries(cues)) {
    for (const cue of list) {
      if (s.includes(cue)) {
        score++;
        if (!tags.includes(kind)) tags.push(kind);
      }
    }
  }
  return { score, tags };
}

/**
 * Deterministic extractive summarizer (fallback when no LLM summarizer is
 * injected). Produces the structured epoch-summary object.
 */
export function extractiveSummarizer(epochMessages) {
  const allText = epochMessages.map(messageToText).join('\n');
  const sentences = splitSentences(allText);

  // Term frequency across all sentences.
  const tf = new Map();
  for (const sen of sentences) {
    for (const t of tokenize(sen)) {
      tf.set(t, (tf.get(t) || 0) + 1);
    }
  }

  const scored = sentences.map((sen, i) => {
    const preview = sen.length > MAX_SENTENCE_CHARS ? sen.slice(0, MAX_SENTENCE_CHARS) : sen;
    const toks = tokenize(preview);
    let tfScore = 0;
    for (const t of toks) tfScore += tf.get(t) || 0;
    const posBonus = 1.5 / (1 + i * 0.12); // earlier sentences slightly favored
    const { score, tags } = classifySentence(preview);
    return {
      sentence: sen,
      _preview: preview,
      tokens: toks.length,
      score: tfScore + posBonus + score * 1.2,
      tags,
    };
  });

  scored.sort((a, b) => b.score - a.score);

  const narrative = [];
  const facts = [];
  const decisions = [];
  const openItems = [];
  let budget = DEFAULT_SUMMARY_TOKEN_BUDGET;

  // Deduplicate near-identical sentences.
  const seen = new Set();
  for (const s of scored) {
    if (budget <= 0) break;
    const key = hashString(normalize(s.sentence).slice(0, 80));
    if (seen.has(key)) continue;
    seen.add(key);
    const est = Math.ceil(s.sentence.length / 4);
    if (est > budget) continue;
    budget -= est;
    if (s.tags.includes('open')) openItems.push(s.sentence);
    else if (s.tags.includes('decision')) decisions.push(s.sentence);
    else if (s.tags.includes('fact')) facts.push(s.sentence);
    else narrative.push(s.sentence);
  }

  return {
    narrative: narrative.slice(0, 6),
    facts: facts.slice(0, 4),
    decisions: decisions.slice(0, 4),
    openItems: openItems.slice(0, 3),
  };
}

/** Serialize a summary object into a compact resident block string. */
export function summaryToBlock(summary) {
  const lines = [];
  if (summary.narrative && summary.narrative.length) lines.push(`NARRATIVE: ${summary.narrative.join(' ')}`);
  if (summary.facts && summary.facts.length) lines.push(`FACTS: ${summary.facts.join(' ')}`);
  if (summary.decisions && summary.decisions.length) lines.push(`DECISIONS: ${summary.decisions.join(' ')}`);
  if (summary.openItems && summary.openItems.length) lines.push(`OPEN_ITEMS: ${summary.openItems.join(' ')}`);
  return lines.join('\n');
}

/**
 * Histogram of roles to cheaply estimate how much of a message array is
 * tool-noise vs. real conversation.
 */
function roleProfile(messages) {
  const counts = {};
  for (const m of messages) {
    const r = (m && m.role) || 'unknown';
    counts[r] = (counts[r] || 0) + 1;
  }
  return counts;
}

export class TieredSessionMemory {
  /**
   * @param {object} opts
   * @param {string} opts.sessionId Unique session identifier.
   * @param {string|null} [opts.dataDir] Override the data directory. Defaults
   *   to `<cwd>/.harness-data/tiered`.
   * @param {number} [opts.softLimit=100000] Resident token threshold that
   *   triggers automatic compaction.
   * @param {number} [opts.hardLimit=124000] Absolute ceiling for the resident
   *   view.
   * @param {number} [opts.recentTokenBudget=42000] Max verbatim recent tail.
   * @param {number} [opts.epochTokenTarget=18000] Target epoch size.
   * @param {number} [opts.summaryTokenBudget=1600] Per-summary token cap.
   * @param {function|null} [opts.summarizer] Async
   *   `(epochMessages) => summaryObject`. Defaults to `extractiveSummarizer`.
   */
  constructor(opts = {}) {
    this.sessionId = String(opts.sessionId || 'default');
    this.softLimit = opts.softLimit ?? DEFAULT_SOFT_LIMIT;
    this.hardLimit = opts.hardLimit ?? DEFAULT_HARD_LIMIT;
    this.recentTokenBudget = opts.recentTokenBudget ?? DEFAULT_RECENT_TOKEN_BUDGET;
    this.epochTokenTarget = opts.epochTokenTarget ?? DEFAULT_EPOCH_TOKEN_TARGET;
    this.summaryTokenBudget = opts.summaryTokenBudget ?? DEFAULT_SUMMARY_TOKEN_BUDGET;
    this.summarizer = opts.summarizer || extractiveSummarizer;

    const baseDir = opts.dataDir || path.join(process.cwd(), '.harness-data', 'tiered');
    // P1-3: per-session JSON files replaced by a single WAL-backed SQLite DB
    // inside the same directory, keyed by session_id.
    this.dbPath = path.join(baseDir, 'tiered-memory.sqlite3');
    this.store = new SqliteStore(this.dbPath, { migrations: TIERED_MIGRATIONS });

    // --- state ---
    this.archive = []; // COLD: full verbatim conversation (lossless)
    this.epochs = []; // WARM: [{id, start, end, summary, tokens}]
    this.facts = []; // fact ledger
    this.summarizedThrough = -1; // index in archive covered by summaries
    this.lastCompactAt = null;

    this.load();
  }

  // ---- persistence ----

  load() {
    try {
      const row = this.store.get('SELECT payload FROM tiered_sessions WHERE session_id = ?', [this.sessionId]);
      if (row && row.payload) {
        const raw = JSON.parse(row.payload);
        if (Array.isArray(raw.archive)) this.archive = raw.archive;
        if (Array.isArray(raw.epochs)) this.epochs = raw.epochs;
        if (Array.isArray(raw.facts)) this.facts = raw.facts;
        if (typeof raw.summarizedThrough === 'number') this.summarizedThrough = raw.summarizedThrough;
        if (raw.lastCompactAt) this.lastCompactAt = raw.lastCompactAt;
      }
    } catch {
      /* tolerate corrupt state */
    }
  }

  save() {
    try {
      const payload = JSON.stringify({
        sessionId: this.sessionId,
        archive: this.archive,
        epochs: this.epochs,
        facts: this.facts,
        summarizedThrough: this.summarizedThrough,
        lastCompactAt: this.lastCompactAt,
      });
      this.store.exec(
        `INSERT INTO tiered_sessions (session_id, payload) VALUES (?, ?)
         ON CONFLICT(session_id) DO UPDATE SET payload = excluded.payload`,
        [this.sessionId, payload],
      );
    } catch {
      /* fail soft */
    }
  }

  // ---- ingest (COLD archival) ----

  /**
   * Append new messages to the lossless archive. Returns the number of newly
   * archived messages. Idempotent by message identity (content hash).
   */
  ingest(messages) {
    if (!Array.isArray(messages)) return 0;
    const seen = new Set(this.archive.map(m => this._msgHash(m)));
    let added = 0;
    for (const m of messages) {
      if (!m) continue;
      const h = this._msgHash(m);
      if (seen.has(h)) continue;
      seen.add(h);
      this.archive.push({ ...m });
      added++;
    }
    if (added > 0) this.save();
    return added;
  }

  _msgHash(m) {
    const role = (m && m.role) || '';
    const content = typeof m.content === 'string' ? m.content : JSON.stringify(m.content || '');
    const tool = (m && m.toolCallId) || (m && m.toolName) || '';
    return `${role}::${tool}::${hashString(normalize(content).slice(0, 200))}`;
  }

  // ---- fact ledger ----

  /**
   * Add durable facts/decisions to the ledger, deduplicating by normalized
   * text. Returns the number of *new* entries added.
   */
  addFacts(factTexts, { sourceEpoch = null } = {}) {
    if (!Array.isArray(factTexts)) return 0;
    let added = 0;
    const existing = new Set(this.facts.map(f => f.key));
    for (const raw of factTexts) {
      const text = String(raw || '').trim();
      if (text.length < 8) continue;
      const key = hashString(normalize(text).slice(0, 160));
      if (existing.has(key)) {
        const hit = this.facts.find(f => f.key === key);
        if (hit) hit.refCount = (hit.refCount || 0) + 1;
        continue;
      }
      existing.add(key);
      this.facts.push({
        key,
        text: text.slice(0, 600),
        importance: 3,
        sourceEpoch,
        createdAt: new Date().toISOString(),
        refCount: 1,
      });
      added++;
    }
    if (added > 0) this.save();
    return added;
  }

  /** Recall most relevant facts by keyword overlap. */
  recallFacts(query = '', { limit = 5 } = {}) {
    const q = tokenize(query);
    if (!q.length) return [];
    const scored = this.facts
      .map(f => {
        const overlap = q.filter(t => normalize(f.text).includes(t)).length;
        return {
          fact: f,
          score: overlap * 2 + (f.importance || 3) * 0.3 + Math.min(f.refCount || 0, 5) * 0.1,
        };
      })
      .filter(x => x.score > 0)
      .sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map(x => x.fact.text);
  }

  // ---- token/resident helpers ----

  /** Estimate tokens for a candidate resident array. */
  estimateResidentTokens(messages) {
    return estimateMessagesTokens(messages || []);
  }

  /** Current utilization snapshot. */
  utilization(messages) {
    const tokens = this.estimateResidentTokens(messages);
    const status =
      tokens > this.hardLimit ? 'OVER_HARD_LIMIT' : tokens > this.softLimit ? 'OVER_SOFT_LIMIT' : 'HEALTHY';
    return {
      estimatedTokens: tokens,
      softLimit: this.softLimit,
      hardLimit: this.hardLimit,
      utilizationPct: Math.round((tokens / this.hardLimit) * 1000) / 10,
      status,
      archivedMessages: this.archive.length,
      epochCount: this.epochs.length,
      factCount: this.facts.length,
    };
  }

  // ---- resident building ----

  /**
   * Build the resident (model-bound) message array for the next turn.
   *
   * If the estimated tokens exceed `softLimit`, oldest safe-to-evict segments
   * are summarized into epoch summaries + fact ledger, the resident is rebuilt,
   * and `compacted` is true.
   *
   * @param {Array} workingMessages The full current message list.
   * @param {object} [opts]
   * @param {boolean} [opts.skipCompaction=false] Force skip the auto-trigger.
   * @returns {Promise<{messages:Array, compacted:boolean, compaction:object|null}>}
   */
  async buildResident(workingMessages, opts = {}) {
    const msgs = Array.isArray(workingMessages) ? workingMessages : [];
    const tokens = this.estimateResidentTokens(msgs);

    if (opts.skipCompaction || tokens <= this.softLimit) {
      return { messages: msgs, compacted: false, compaction: null };
    }

    // ---- AUTO-TRIGGER: over soft threshold → compact ----
    const roles = roleProfile(msgs);
    const minKept = roles.user >= 2 ? 2 : Math.max(1, roles.user);

    // Walk backwards from the end, collecting the recent verbatim tail until we
    // hit the recent-token budget (but always keep the latest user message and
    // any trailing tool/assistant messages referencing it).
    let recent = [];
    let recentTokens = 0;
    let idx = msgs.length - 1;
    let userKept = 0;

    while (idx >= 0) {
      const m = msgs[idx];
      const est = this.estimateResidentTokens([m]);
      const isUser = m && m.role === 'user';
      if (isUser) userKept++;

      const wouldExceed = recentTokens + est > this.recentTokenBudget;
      // Always keep the latest user message and everything after it; and keep
      // pulling backward until budget exhausted.
      if (wouldExceed && userKept >= minKept) break;

      recent.unshift(m);
      recentTokens += est;
      idx--;

      // Safety: never pull in more than 60% of the full message count.
      if (recent.length > msgs.length * 0.6) break;
    }

    // The evictable prefix is everything before the recent tail.
    const evictable = msgs.slice(0, msgs.length - recent.length);
    if (evictable.length === 0) {
      // Nothing further to evict; keep as-is rather than dropping the tail.
      return { messages: msgs, compacted: false, compaction: null };
    }

    const compaction = await this._compactRange(evictable);
    const summaryBlock = summaryToBlock(compaction.mergedSummary);
    const factsRecall = this.recallFacts((msgs[msgs.length - 1] && msgs[msgs.length - 1].content) || '', { limit: 3 });

    const resident = [];
    if (summaryBlock) {
      resident.push({ role: 'user', content: `[Summary of earlier conversation]\n${summaryBlock}` });
    }
    for (const f of factsRecall) {
      resident.push({ role: 'user', content: `[Prior fact] ${f}` });
    }
    for (const m of recent) resident.push(m);

    const residentTokens = this.estimateResidentTokens(resident);
    // Hard-limit safety: if still over, trim the head of the recent tail
    // (oldest recent) until under the ceiling.
    let safetyIdx = 0;
    while (residentTokens > this.hardLimit && safetyIdx < resident.length) {
      const m = resident[safetyIdx];
      if (m && !m._pinned) {
        resident.splice(safetyIdx, 1);
        residentTokens = this.estimateResidentTokens(resident);
      } else {
        safetyIdx++;
      }
    }

    const result = { messages: resident, compacted: true, compaction };
    this.lastCompactAt = new Date().toISOString();
    this.save();
    return result;
  }

  /**
   * Summarize an evictable message range into epochs, merge old epochs
   * hierarchically, and update the fact ledger. Never deletes the cold archive.
   */
  async _compactRange(evictable) {
    // Determine safe epoch boundaries by token target.
    const epochs = [];
    let cur = [];
    let curTokens = 0;
    for (const m of evictable) {
      const est = this.estimateResidentTokens([m]);
      if (curTokens + est > this.epochTokenTarget && cur.length > 0) {
        epochs.push(cur);
        cur = [];
        curTokens = 0;
      }
      cur.push(m);
      curTokens += est;
    }
    if (cur.length > 0) epochs.push(cur);

    // Merge newly summarized epochs into the warm epoch list.
    let merged = { narrative: [], facts: [], decisions: [], openItems: [], tokens: 0 };
    const newFacts = [];

    for (const epochMsgs of epochs) {
      const summary = await this._summarize(epochMsgs);
      const tokens = this.estimateResidentTokens(epochMsgs);
      const id = `epoch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      this.epochs.push({ id, summary, tokens, createdAt: new Date().toISOString() });

      // Drain durable facts into ledger.
      const factTexts = [...(summary.facts || []), ...(summary.decisions || [])];
      newFacts.push(...factTexts);
      this.addFacts(factTexts, { sourceEpoch: id });

      merged.narrative.push(...(summary.narrative || []));
      merged.facts.push(...(summary.facts || []));
      merged.decisions.push(...(summary.decisions || []));
      merged.openItems.push(...(summary.openItems || []));
      merged.tokens += tokens;
    }

    // Hierarchical merge: if warm epochs are numerous, coalesce the oldest N
    // into a single coarser summary to keep the resident view bounded.
    const MAX_WARM_EPOCHS = 12;
    if (this.epochs.length > MAX_WARM_EPOCHS) {
      const excess = this.epochs.length - MAX_WARM_EPOCHS;
      const toCoalesce = this.epochs.slice(0, excess);
      const coalescedMsgs = toCoalesce.flatMap(e => (e.summary ? [e.summary] : []));
      const coarse = await this._summarize(coalescedMsgs);
      this.epochs = this.epochs.slice(excess);
      this.epochs.unshift({
        id: `epoch_coarse_${Date.now()}`,
        summary: coarse,
        tokens: this.summaryTokenBudget,
        createdAt: new Date().toISOString(),
      });
    }

    // Cap the summary fields to stay within the summary token budget.
    merged.narrative = merged.narrative.slice(0, 8);
    merged.facts = merged.facts.slice(0, 5);
    merged.decisions = merged.decisions.slice(0, 5);
    merged.openItems = merged.openItems.slice(0, 4);
    merged.tokens = this.summaryTokenBudget;

    this.summarizedThrough = this.archive.length - 1;
    return { mergedSummary: merged, newEpochs: epochs.length, newFacts };
  }

  async _summarize(epochMsgs) {
    const s = await this.summarizer(epochMsgs);
    if (s && typeof s === 'object' && (s.narrative || s.facts || s.decisions || s.openItems)) {
      return {
        narrative: (s.narrative || []).slice(0, 8),
        facts: (s.facts || []).slice(0, 5),
        decisions: (s.decisions || []).slice(0, 5),
        openItems: (s.openItems || []).slice(0, 4),
      };
    }
    return extractiveSummarizer(epochMsgs);
  }

  // ---- stats / introspection ----

  stats() {
    return {
      sessionId: this.sessionId,
      file: this.file,
      archivedMessages: this.archive.length,
      epochCount: this.epochs.length,
      factCount: this.facts.length,
      summarizedThrough: this.summarizedThrough,
      lastCompactAt: this.lastCompactAt,
      softLimit: this.softLimit,
      hardLimit: this.hardLimit,
      recentTokenBudget: this.recentTokenBudget,
    };
  }
}

// ---- registry / factory ----

const _instances = new Map();

/**
 * Get (or create) the tiered memory for a session. Cached per process; safe to
 * call from the agent loop and HTTP routes.
 */
export function getTieredMemory(opts = {}) {
  const sessionId = String(opts.sessionId || 'default');
  const dataDir = opts.dataDir || null;
  const key = `${dataDir || ''}::${sessionId}`;
  if (!_instances.has(key)) {
    _instances.set(key, new TieredSessionMemory({ ...opts, sessionId }));
  }
  return _instances.get(key);
}

export default TieredSessionMemory;
