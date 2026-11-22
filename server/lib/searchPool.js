/**
 * Windows Harness — Search Key Pool & Multi-Backend Web Search
 * Ported and adapted from Sanuu7/AndroidHarness SearchBackends.kt & NetTools.kt
 */

const MAX_KEYS_PER_POOL = 100;

export class SearchKeyPool {
  constructor(keys = [], provider = 'generic') {
    this.provider = String(provider || 'generic').slice(0, 64);
    this.keys = this._normalizeKeys(keys);
    this.currentIndex = 0;
    this.cooldowns = new Map(); // key -> cooldownExpiryTimestamp
  }

  _normalizeKeys(raw) {
    if (Array.isArray(raw)) {
      return raw
        .map(k => String(k).trim())
        .filter(Boolean)
        .slice(0, MAX_KEYS_PER_POOL);
    }
    if (typeof raw === 'string') {
      return raw
        .split(/[\n,]/)
        .map(k => k.trim())
        .filter(Boolean)
        .slice(0, MAX_KEYS_PER_POOL);
    }
    return [];
  }

  setKeys(keys) {
    this.keys = this._normalizeKeys(keys);
    this.currentIndex = 0;
  }

  /** Mask a key for safe logging (shows only first 4 and last 4 chars). */
  static maskKey(key) {
    if (!key || typeof key !== 'string') return '***';
    if (key.length <= 8) return '***';
    return `${key.slice(0, 4)}...${key.slice(-4)}`;
  }

  hasKeys() {
    return this.keys.length > 0;
  }

  isKeyInCooldown(key) {
    const record = this.cooldowns.get(key);
    if (!record) return false;
    if (Date.now() > record.expiry) {
      this.cooldowns.delete(key);
      return false;
    }
    return true;
  }

  markKeyFailed(key, statusCode = 429, cooldownMs = 60000) {
    this.cooldowns.set(key, { status: statusCode, expiry: Date.now() + cooldownMs });
  }

  getNextKey() {
    if (this.keys.length === 0) return null;
    const now = Date.now();
    for (let i = 0; i < this.keys.length; i++) {
      const idx = (this.currentIndex + i) % this.keys.length;
      const candidate = this.keys[idx];
      const record = this.cooldowns.get(candidate);
      if (!record || now > record.expiry) {
        this.currentIndex = (idx + 1) % this.keys.length;
        if (record) this.cooldowns.delete(candidate);
        return candidate;
      }
    }
    // If all are in cooldown, pick the one expiring soonest
    let minExpiry = Infinity;
    let bestKey = this.keys[0];
    for (const k of this.keys) {
      const exp = this.cooldowns.get(k)?.expiry || 0;
      if (exp < minExpiry) {
        minExpiry = exp;
        bestKey = k;
      }
    }
    return bestKey;
  }

  /**
   * Executes a request with automatic key failover across the pool
   * on status codes 401, 402, 403, 429, 432, 433.
   */
  async withFailover(fn) {
    if (this.keys.length === 0) {
      throw new Error(`No API keys configured for ${this.provider} search pool.`);
    }

    const keySpecificStatuses = new Set([401, 402, 403, 429, 432, 433]);
    let lastError = null;

    // Try each key in the pool
    for (let attempt = 0; attempt < this.keys.length; attempt++) {
      const key = this.getNextKey();
      if (!key) break;

      try {
        return await fn(key);
      } catch (err) {
        lastError = err;
        const status = err.status || err.statusCode;
        if (status && keySpecificStatuses.has(status)) {
          this.markKeyFailed(key, status, 60000);
          continue; // try next key
        }
        // Non-key-specific error (e.g. network disconnect, DNS) -> throw immediately
        throw err;
      }
    }

    throw lastError || new Error(`All keys in ${this.provider} pool failed.`);
  }
}

/**
 * Keyless web scraping engines (DuckDuckGo, Bing, Brave, Google)
 */
export class KeylessSearchBackend {
  constructor() {
    this.label = 'keyless engines';
    this.userAgent =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  }

  async search({ query, count = 8, engine = 'auto', freshness = null, language = null, country = null }) {
    const validEngines = ['duckduckgo', 'bing', 'brave', 'google'];
    const selected = engine && validEngines.includes(engine.toLowerCase()) ? [engine.toLowerCase()] : validEngines;

    const promises = selected.map(async eng => {
      try {
        const results = await this._fetchEngine(eng, { query, count, freshness, language, country });
        return { engine: eng, results };
      } catch {
        return { engine: eng, results: [] };
      }
    });

    const settled = await Promise.all(promises);
    const collected = [];
    const seenUrls = new Set();
    const usedEngines = [];

    for (const { engine: eng, results } of settled) {
      if (results.length > 0) {
        usedEngines.push(eng);
        for (const item of results) {
          const normUrl = item.url.toLowerCase().replace(/\/+$/, '');
          if (!seenUrls.has(normUrl)) {
            seenUrls.add(normUrl);
            collected.push(item);
            if (collected.length >= count) break;
          }
        }
      }
      if (collected.length >= count) break;
    }

    return {
      results: collected.slice(0, count),
      via: usedEngines.join('+') || 'keyless',
    };
  }

  async _fetchEngine(eng, { query, freshness }) {
    const q = encodeURIComponent(query);
    let url = '';

    if (eng === 'duckduckgo') {
      const dfMap = { day: 'd', week: 'w', month: 'm', year: 'y' };
      const df = freshness ? `&df=${dfMap[freshness] || ''}` : '';
      url = `https://html.duckduckgo.com/html/?q=${q}${df}`;
    } else if (eng === 'bing') {
      url = `https://www.bing.com/search?q=${q}`;
    } else if (eng === 'brave') {
      const tfMap = { day: 'pd', week: 'pw', month: 'pm', year: 'py' };
      const tf = freshness ? `&tf=${tfMap[freshness] || ''}` : '';
      url = `https://search.brave.com/search?q=${q}${tf}`;
    } else {
      url = `https://www.google.com/search?q=${q}&num=10`;
    }

    const res = await fetch(url, {
      headers: {
        'User-Agent': this.userAgent,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });

    if (!res.ok) return [];
    const html = await res.text();
    return this._parseHtml(eng, html);
  }

  _parseHtml(eng, html) {
    const results = [];
    if (eng === 'duckduckgo') {
      const regex = /<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
      const titleRegex = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;

      const titles = [];
      let tm;
      while ((tm = titleRegex.exec(html)) !== null) {
        let href = tm[1];
        const matchUddg = /[?&]uddg=([^&]+)/.exec(href);
        if (matchUddg) {
          try {
            href = decodeURIComponent(matchUddg[1]);
          } catch {}
        }
        titles.push({ url: href, title: this._stripHtml(tm[2]) });
      }

      const snippets = [];
      let sm;
      while ((sm = regex.exec(html)) !== null) {
        snippets.push(this._stripHtml(sm[2]));
      }

      for (let i = 0; i < titles.length; i++) {
        results.push({
          title: titles[i].title,
          url: titles[i].url,
          snippet: snippets[i] || '',
        });
      }
    } else {
      // Generic HTML link extraction
      const linkRegex = /<a[^>]*href="(?<url>https?:\/\/[^"]+)"[^>]*>(?<text>[\s\S]*?)<\/a>/gi;
      let lm;
      while ((lm = linkRegex.exec(html)) !== null && results.length < 10) {
        const u = lm.groups.url;
        const t = this._stripHtml(lm.groups.text);
        if (t.length > 15 && !u.includes('google.com') && !u.includes('bing.com') && !u.includes('duckduckgo.com')) {
          results.push({ title: t, url: u, snippet: t });
        }
      }
    }
    return results;
  }

  _stripHtml(str) {
    if (!str) return '';
    return str
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#x27;/g, "'")
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
}

/**
 * Brave Search API Backend with Key Pool
 */
export class BraveSearchBackend {
  constructor(pool) {
    this.pool = pool instanceof SearchKeyPool ? pool : new SearchKeyPool(pool, 'brave');
    this.label = 'Brave Search API';
  }

  async search({ query, count = 8, freshness = null, language = null, country = null }) {
    return this.pool.withFailover(async apiKey => {
      const q = encodeURIComponent(query);
      const tfMap = { day: 'pd', week: 'pw', month: 'pm', year: 'py' };
      const freshnessParam = freshness && tfMap[freshness] ? `&freshness=${tfMap[freshness]}` : '';
      const langParam = language ? `&search_lang=${encodeURIComponent(language)}` : '';
      const countryParam = country ? `&country=${encodeURIComponent(country.toUpperCase())}` : '';

      const url = `https://api.search.brave.com/res/v1/web/search?q=${q}&count=${count}${freshnessParam}${langParam}${countryParam}`;
      const res = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'X-Subscription-Token': apiKey,
        },
      });

      if (!res.ok) {
        const err = new Error(`Brave Search API HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }

      const json = await res.json();
      const rawResults = json.web?.results || [];
      const results = rawResults.map(r => ({
        title: r.title || '',
        url: r.url || '',
        snippet: r.description || '',
        date: r.age || (r.page_age ? r.page_age.slice(0, 10) : null),
      }));

      return { results, via: this.label };
    });
  }
}

/**
 * Tavily Search API Backend with Key Pool
 */
export class TavilySearchBackend {
  constructor(pool) {
    this.pool = pool instanceof SearchKeyPool ? pool : new SearchKeyPool(pool, 'tavily');
    this.label = 'Tavily Search API';
  }

  async search({ query, count = 8, freshness = null, deep = false }) {
    return this.pool.withFailover(async apiKey => {
      const payload = {
        query,
        max_results: count,
        search_depth: deep ? 'advanced' : 'basic',
        include_raw_content: Boolean(deep),
      };
      if (freshness && ['day', 'week', 'month', 'year'].includes(freshness)) {
        payload.time_range = freshness;
      }

      const res = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const err = new Error(`Tavily Search API HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }

      const json = await res.json();
      const rawResults = json.results || [];
      const results = rawResults.map(r => ({
        title: r.title || '',
        url: r.url || '',
        snippet: r.content || '',
        date: r.published_date ? r.published_date.slice(0, 10) : null,
      }));

      return { results, via: this.label };
    });
  }
}

/**
 * Executes web search adhering to configured provider, key pool, and fallback.
 */
export async function executeWebSearch(args, configManager) {
  const query = (args?.query || '').trim();
  if (!query) {
    return { query: '', results: [], message: 'No search results for empty query.' };
  }

  const count = Math.min(Math.max(parseInt(args.count, 10) || 8, 1), 25);
  const options = {
    query,
    count,
    engine: args.engine || 'auto',
    freshness: args.freshness || null,
    language: args.language || null,
    country: args.country || null,
  };

  const settings = configManager ? configManager.getSettings() : {};
  const provider = (settings.webSearchProvider || 'keyless').toLowerCase();
  const searchKeys = settings.searchKeys || {};

  const keyless = new KeylessSearchBackend();

  if (provider === 'brave') {
    const braveKeys = searchKeys.brave || [];
    const pool = new SearchKeyPool(braveKeys, 'brave');
    if (pool.hasKeys()) {
      try {
        const backend = new BraveSearchBackend(pool);
        const outcome = await backend.search(options);
        return {
          query,
          results: outcome.results,
          via: outcome.via,
          note: outcome.results.length === 0 ? 'Brave returned 0 results.' : null,
        };
      } catch (err) {
        console.warn('Brave search API pool exhausted/failed, falling back to keyless:', err.message);
        const fallback = await keyless.search(options);
        return {
          query,
          results: fallback.results,
          via: `${fallback.via} (fallback)`,
          note: `Brave Search API failed (${err.message}); automatically fell back to keyless search.`,
        };
      }
    }
  } else if (provider === 'tavily') {
    const tavilyKeys = searchKeys.tavily || [];
    const pool = new SearchKeyPool(tavilyKeys, 'tavily');
    if (pool.hasKeys()) {
      try {
        const backend = new TavilySearchBackend(pool);
        const outcome = await backend.search(options);
        return {
          query,
          results: outcome.results,
          via: outcome.via,
          note: outcome.results.length === 0 ? 'Tavily returned 0 results.' : null,
        };
      } catch (err) {
        console.warn('Tavily search API pool exhausted/failed, falling back to keyless:', err.message);
        const fallback = await keyless.search(options);
        return {
          query,
          results: fallback.results,
          via: `${fallback.via} (fallback)`,
          note: `Tavily Search API failed (${err.message}); automatically fell back to keyless search.`,
        };
      }
    }
  }

  // Keyless default
  const outcome = await keyless.search(options);
  return {
    query,
    results: outcome.results,
    via: outcome.via,
  };
}
