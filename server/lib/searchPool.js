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
 * Exa Semantic Search API Backend with Key Pool (`api.exa.ai/search`)
 * Ported from Sanuu7/AndroidHarness ExaApiBackend (04568009).
 */
export class ExaSearchBackend {
  constructor(pool) {
    this.pool = pool instanceof SearchKeyPool ? pool : new SearchKeyPool(pool, 'exa');
    this.label = 'Exa Search API';
  }

  async search({ query, count = 8, freshness = null, country = null, readPages = false, deep = false }) {
    return this.pool.withFailover(async apiKey => {
      const payload = {
        query,
        type: 'auto',
        numResults: Math.min(Math.max(Number(count) || 8, 1), 100),
        contents: {
          highlights: { numSentences: 3, highlightsPerUrl: 1 },
          ...(readPages || deep ? { text: { maxCharacters: 60000 } } : {}),
        },
      };
      const sinceIso = freshnessToIsoDate(freshness);
      if (sinceIso) payload.startPublishedDate = sinceIso;
      if (country && /^[a-z]{2}$/i.test(String(country).trim())) {
        payload.userLocation = String(country).trim().toUpperCase();
      }

      const res = await fetch('https://api.exa.ai/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = new Error(`Exa Search API HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      const json = await res.json();
      const rawResults = Array.isArray(json.results) ? json.results : [];
      const results = rawResults
        .filter(r => r && r.url)
        .map(r => {
          const highlights = Array.isArray(r.highlights)
            ? r.highlights.map(h => String(h || '').trim()).filter(Boolean).join(' ')
            : '';
          const snippet = highlights || r.summary || (r.text ? String(r.text).slice(0, 500) : '');
          return {
            title: r.title || r.url,
            url: r.url,
            snippet: String(snippet).slice(0, 600),
            date: r.publishedDate ? String(r.publishedDate).slice(0, 10) : null,
            ...(r.text && String(r.text).length > 400 ? { pageText: String(r.text) } : {}),
          };
        });
      return { results, via: this.label };
    });
  }
}

/**
 * Serper.dev Google Search API Backend with Key Pool (`google.serper.dev/search`)
 */
export class SerperSearchBackend {
  constructor(pool) {
    this.pool = pool instanceof SearchKeyPool ? pool : new SearchKeyPool(pool, 'serper');
    this.label = 'Serper Search API';
  }

  async search({ query, count = 8, freshness = null, language = null, country = null }) {
    return this.pool.withFailover(async apiKey => {
      const tbsMap = { day: 'qdr:d', week: 'qdr:w', month: 'qdr:m', year: 'qdr:y' };
      const payload = { q: query, num: Math.min(Math.max(Number(count) || 8, 1), 20) };
      if (freshness && tbsMap[freshness]) payload.tbs = tbsMap[freshness];
      if (language) payload.hl = String(language).trim();
      if (country) payload.gl = String(country).trim().toLowerCase();

      const res = await fetch('https://google.serper.dev/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-API-KEY': apiKey },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = new Error(`Serper Search API HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      const json = await res.json();
      const results = (json.organic || []).map(r => ({
        title: r.title || '',
        url: r.link || '',
        snippet: r.snippet || '',
        date: r.date || null,
      }));
      return { results, via: this.label };
    });
  }
}

/**
 * Linkup AI Search Backend with Key Pool (`api.linkup.so/v1/search`)
 */
export class LinkupSearchBackend {
  constructor(pool) {
    this.pool = pool instanceof SearchKeyPool ? pool : new SearchKeyPool(pool, 'linkup');
    this.label = 'Linkup Search API';
  }

  async search({ query, count = 8, deep = false }) {
    return this.pool.withFailover(async apiKey => {
      const res = await fetch('https://api.linkup.so/v1/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          q: query,
          depth: deep ? 'deep' : 'standard',
          outputType: 'searchResults',
          includeImages: false,
        }),
      });
      if (!res.ok) {
        const err = new Error(`Linkup Search API HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      const json = await res.json();
      const results = (json.results || []).slice(0, count).map(r => ({
        title: r.name || r.title || r.url || '',
        url: r.url || '',
        snippet: String(r.content || r.snippet || '').slice(0, 600),
        date: null,
      }));
      return { results, via: this.label };
    });
  }
}

/**
 * Jina Search Backend with Key Pool (`s.jina.ai`)
 */
export class JinaSearchBackend {
  constructor(pool) {
    this.pool = pool instanceof SearchKeyPool ? pool : new SearchKeyPool(pool, 'jina');
    this.label = 'Jina Search API';
  }

  async search({ query, count = 8 }) {
    return this.pool.withFailover(async apiKey => {
      const res = await fetch(`https://s.jina.ai/?q=${encodeURIComponent(query)}`, {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'X-Respond-With': 'no-content',
        },
      });
      if (!res.ok) {
        const err = new Error(`Jina Search API HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      const json = await res.json();
      const results = (json.data || []).slice(0, count).map(r => ({
        title: r.title || r.url || '',
        url: r.url || '',
        snippet: String(r.description || r.content || '').slice(0, 600),
        date: null,
      }));
      return { results, via: this.label };
    });
  }
}

/**
 * LangSearch Backend with Key Pool (`api.langsearch.com/v1/web-search`)
 */
export class LangSearchBackend {
  constructor(pool) {
    this.pool = pool instanceof SearchKeyPool ? pool : new SearchKeyPool(pool, 'langsearch');
    this.label = 'LangSearch API';
  }

  async search({ query, count = 8, freshness = null }) {
    return this.pool.withFailover(async apiKey => {
      const freshnessMap = { day: 'oneDay', week: 'oneWeek', month: 'oneMonth', year: 'oneYear' };
      const res = await fetch('https://api.langsearch.com/v1/web-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          query,
          count: Math.min(Math.max(Number(count) || 8, 1), 25),
          freshness: (freshness && freshnessMap[freshness]) || 'noLimit',
          summary: false,
        }),
      });
      if (!res.ok) {
        const err = new Error(`LangSearch API HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      const json = await res.json();
      const items = json?.data?.webPages?.value || json?.webPages?.value || [];
      const results = items.map(r => ({
        title: r.name || r.title || '',
        url: r.url || '',
        snippet: r.snippet || r.summary || '',
        date: r.datePublished ? String(r.datePublished).slice(0, 10) : null,
      }));
      return { results, via: this.label };
    });
  }
}

/**
 * Firecrawl Search Backend with Key Pool (`api.firecrawl.dev/v1/search`)
 */
export class FirecrawlSearchBackend {
  constructor(pool) {
    this.pool = pool instanceof SearchKeyPool ? pool : new SearchKeyPool(pool, 'firecrawl');
    this.label = 'Firecrawl Search API';
  }

  async search({ query, count = 8 }) {
    return this.pool.withFailover(async apiKey => {
      const res = await fetch('https://api.firecrawl.dev/v1/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ query, limit: Math.min(Math.max(Number(count) || 8, 1), 20) }),
      });
      if (!res.ok) {
        const err = new Error(`Firecrawl Search API HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      const json = await res.json();
      const results = (json.data || []).map(r => ({
        title: r.title || r.url || '',
        url: r.url || '',
        snippet: String(r.description || r.markdown || '').slice(0, 600),
        date: null,
      }));
      return { results, via: this.label };
    });
  }
}

/**
 * Marginalia Keyless Independent Search (`api.marginalia.nu`)
 */
export class MarginaliaSearchBackend {
  constructor() {
    this.label = 'Marginalia Search';
  }

  async search({ query, count = 8 }) {
    const url = `https://api.marginalia.nu/public/search/${encodeURIComponent(query)}?count=${Math.min(Math.max(Number(count) || 8, 1), 20)}`;
    const res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'WindowsHarness/1.0' } });
    if (!res.ok) {
      const err = new Error(`Marginalia Search HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    const json = await res.json();
    const results = (json.results || []).map(r => ({
      title: r.title || r.url || '',
      url: r.url || '',
      snippet: r.description || '',
      date: null,
    }));
    return { results, via: this.label };
  }
}

function freshnessToIsoDate(freshness) {
  if (!freshness) return null;
  const days = { day: 1, week: 7, month: 30, year: 365 }[String(freshness).toLowerCase()];
  if (!days) return null;
  const d = new Date(Date.now() - days * 86400000);
  return `${d.toISOString().slice(0, 10)}T00:00:00.000Z`;
}

const KEYED_BACKEND_ORDER = [
  ['brave', BraveSearchBackend],
  ['tavily', TavilySearchBackend],
  ['serper', SerperSearchBackend],
  ['linkup', LinkupSearchBackend],
  ['exa', ExaSearchBackend],
  ['jina', JinaSearchBackend],
  ['langsearch', LangSearchBackend],
  ['firecrawl', FirecrawlSearchBackend],
];

/**
 * Executes web search adhering to configured provider, key pool, and multi-provider fallback.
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
    readPages: Boolean(args.readPages),
    deep: Boolean(args.deep),
  };

  const settings = configManager ? configManager.getSettings() : {};
  const provider = (settings.webSearchProvider || 'keyless').toLowerCase();
  const searchKeys = settings.searchKeys || {};

  const keyless = new KeylessSearchBackend();
  const errors = [];

  const tryKeyedProvider = async (provId, BackendClass) => {
    const keys = searchKeys[provId] || [];
    const pool = new SearchKeyPool(keys, provId);
    if (!pool.hasKeys()) return null;
    const backend = new BackendClass(pool);
    const outcome = await backend.search(options);
    return {
      query,
      results: outcome.results,
      via: outcome.via,
      note: outcome.results.length === 0 ? `${provId} returned 0 results.` : null,
    };
  };

  if (provider === 'marginalia') {
    try {
      const mOutcome = await new MarginaliaSearchBackend().search(options);
      if (mOutcome.results.length > 0) return { query, results: mOutcome.results, via: mOutcome.via };
      errors.push('marginalia: 0 results');
    } catch (err) {
      errors.push(`marginalia: ${err.message}`);
    }
  } else if (provider === 'auto') {
    for (const [provId, BackendClass] of KEYED_BACKEND_ORDER) {
      try {
        const res = await tryKeyedProvider(provId, BackendClass);
        if (res && res.results.length > 0) return res;
      } catch (err) {
        errors.push(`${provId}: ${err.message}`);
      }
    }
  } else {
    const match = KEYED_BACKEND_ORDER.find(([id]) => id === provider);
    if (match) {
      const [provId, BackendClass] = match;
      try {
        const res = await tryKeyedProvider(provId, BackendClass);
        if (res && res.results.length > 0) return res;
        if (res) errors.push(`${provId}: 0 results`);
      } catch (err) {
        console.warn(`${provId} search API pool exhausted/failed, falling back:`, err.message);
        const failLabel = provId === 'brave' ? 'Brave Search API failed' : `${provId} failed`;
        errors.push(`${failLabel}: ${err.message}`);
      }
    }
  }

  // Keyless fallback / default
  const outcome = await keyless.search(options);
  return {
    query,
    results: outcome.results,
    via: errors.length ? `${outcome.via} (fallback)` : outcome.via,
    ...(errors.length ? { note: `Fallback after: ${errors.join('; ')}` } : {}),
  };
}
