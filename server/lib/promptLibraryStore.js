/**
 * promptLibraryStore.js — In-memory indexed catalog for the 14,600+ curated
 * prompts from https://imageprompts.co (stored gzipped at server/data/imageprompts.json.gz).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DATA_FILE = path.join(ROOT_DIR, 'server', 'data', 'imageprompts.json.gz');

let cachedCatalog = null;

function expandThumb(img) {
  if (!img) return '';
  if (img.startsWith('w:')) return `https://assets.imageprompts.co/storage/webp/v1/1200/${img.slice(2)}`;
  if (img.startsWith('i:')) return `https://assets.imageprompts.co/storage/images/${img.slice(2)}`;
  return img;
}

function toPublicItem(raw) {
  const cats = Array.isArray(raw.c) && raw.c.length ? raw.c : ['Other'];
  return {
    id: raw.i,
    title: raw.t || '',
    prompt: raw.p || '',
    categories: cats,
    category: cats[0],
    style: raw.s || 'Other',
    model: raw.m || 'Other',
    mediaType: raw.mt === 'video' ? 'video' : 'image',
    aspectRatio: raw.ar || '1:1',
    likes: Number(raw.l || 0),
    views: Number(raw.v || 0),
    postedAt: raw.d || '',
    thumbnail: expandThumb(raw.img || ''),
  };
}

function buildMeta(items, syncedAt) {
  const catCounts = new Map();
  const styleCounts = new Map();
  const modelCounts = new Map();
  const mediaCounts = new Map();

  for (const it of items) {
    for (const c of it.categories) {
      catCounts.set(c, (catCounts.get(c) || 0) + 1);
    }
    styleCounts.set(it.style, (styleCounts.get(it.style) || 0) + 1);
    modelCounts.set(it.model, (modelCounts.get(it.model) || 0) + 1);
    mediaCounts.set(it.mediaType, (mediaCounts.get(it.mediaType) || 0) + 1);
  }

  const toSorted = map =>
    Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);

  return {
    source: 'https://imageprompts.co',
    syncedAt,
    total: items.length,
    categories: toSorted(catCounts),
    styles: toSorted(styleCounts),
    models: toSorted(modelCounts),
    mediaTypes: toSorted(mediaCounts),
  };
}

export function loadPromptLibrary(forceReload = false) {
  if (cachedCatalog && !forceReload) return cachedCatalog;
  if (!fs.existsSync(DATA_FILE)) {
    cachedCatalog = {
      items: [],
      byId: new Map(),
      meta: buildMeta([], null),
    };
    return cachedCatalog;
  }

  const rawGz = fs.readFileSync(DATA_FILE);
  const parsed = JSON.parse(gunzipSync(rawGz).toString('utf8'));
  const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
  const items = rawItems.map(raw => {
    const pub = toPublicItem(raw);
    pub._search = `${pub.title}\n${pub.prompt}\n${pub.categories.join(' ')}\n${pub.style}\n${pub.model}`.toLowerCase();
    return pub;
  });

  const byId = new Map();
  for (const it of items) byId.set(it.id, it);

  cachedCatalog = {
    items,
    byId,
    meta: buildMeta(items, parsed.syncedAt || null),
  };
  return cachedCatalog;
}

function stripInternal(item) {
  if (!item) return null;
  const { _search, ...pub } = item;
  return pub;
}

export function getPromptLibraryMeta() {
  return loadPromptLibrary().meta;
}

export function getPromptLibraryItemById(id) {
  const item = loadPromptLibrary().byId.get(String(id || ''));
  return stripInternal(item);
}

export function queryPromptLibrary({
  category = 'All',
  style = 'All',
  model = 'All',
  mediaType = 'All',
  q = '',
  sort = 'popular',
  offset = 0,
  limit = 36,
} = {}) {
  const { items } = loadPromptLibrary();
  const catFilter = String(category || 'All').trim();
  const styleFilter = String(style || 'All').trim();
  const modelFilter = String(model || 'All').trim();
  const mediaFilter = String(mediaType || 'All').trim().toLowerCase();
  const queryTerms = String(q || '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  let filtered = items.filter(it => {
    if (catFilter && catFilter !== 'All' && !it.categories.includes(catFilter)) return false;
    if (styleFilter && styleFilter !== 'All' && it.style !== styleFilter) return false;
    if (modelFilter && modelFilter !== 'All' && it.model !== modelFilter) return false;
    if (mediaFilter && mediaFilter !== 'all' && it.mediaType !== mediaFilter) return false;
    if (queryTerms.length) {
      for (const term of queryTerms) {
        if (!it._search.includes(term)) return false;
      }
    }
    return true;
  });

  if (sort === 'likes') {
    filtered = [...filtered].sort((a, b) => b.likes - a.likes || b.views - a.views);
  } else if (sort === 'views') {
    filtered = [...filtered].sort((a, b) => b.views - a.views || b.likes - a.likes);
  } else if (sort === 'newest') {
    filtered = [...filtered].sort((a, b) => String(b.postedAt).localeCompare(String(a.postedAt)));
  } else {
    // 'popular' — weighted engagement score (default order is also popular, but keep deterministic)
    filtered = [...filtered].sort((a, b) => b.likes * 10 + Math.sqrt(b.views) - (a.likes * 10 + Math.sqrt(a.views)));
  }

  const safeOffset = Math.max(0, Number(offset) || 0);
  const safeLimit = Math.max(1, Math.min(120, Number(limit) || 36));
  const slice = filtered.slice(safeOffset, safeOffset + safeLimit).map(stripInternal);

  return {
    total: filtered.length,
    offset: safeOffset,
    limit: safeLimit,
    hasMore: safeOffset + slice.length < filtered.length,
    items: slice,
  };
}

export async function syncPromptLibraryFromSite() {
  const { fetchAllFromSite } = await import('../../scripts/build-prompt-library.mjs');
  const fresh = await fetchAllFromSite();
  if (!Array.isArray(fresh) || fresh.length === 0) {
    throw new Error('No prompts returned from imageprompts.co');
  }
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const payload = {
    source: 'https://imageprompts.co',
    syncedAt: new Date().toISOString(),
    count: fresh.length,
    items: fresh,
  };
  const gz = gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'), { level: 9 });
  fs.writeFileSync(DATA_FILE, gz);
  return loadPromptLibrary(true).meta;
}
