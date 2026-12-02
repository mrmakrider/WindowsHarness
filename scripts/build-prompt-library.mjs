/**
 * build-prompt-library.mjs
 *
 * Normalizes and compresses the imageprompts.co prompt catalog into
 * server/data/imageprompts.json.gz. Can also be run with --fetch to pull
 * fresh data from https://imageprompts.co.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_FILE = path.join(ROOT_DIR, 'server', 'data', 'imageprompts.json.gz');

function detectAspectRatio(item) {
  const meta = item.imageMeta?.[0];
  const w = Number(meta?.width || 0);
  const h = Number(meta?.height || 0);
  if (w > 0 && h > 0) {
    const r = w / h;
    if (r >= 2.0) return '21:9';
    if (r >= 1.45) return '16:9';
    if (r >= 1.15) return '4:3';
    if (r <= 0.65) return '9:16';
    if (r <= 0.85) return '3:4';
    return '1:1';
  }
  const low = String(item.promptText || '').toLowerCase();
  const m = low.match(/--ar\s*(\d+:\d+)|\b(21:9|16:9|9:16|4:3|3:4|1:1)\b/);
  return m ? m[1] || m[2] : '1:1';
}

function compactThumb(item) {
  const url = item.imageMeta?.[0]?.webpUrl || item.imageMeta?.[0]?.url || item.images?.[0] || '';
  if (!url) return '';
  const m1 = url.match(/^https:\/\/assets\.imageprompts\.co\/storage\/webp\/v1\/1200\/([a-f0-9]+\.webp)$/);
  if (m1) return `w:${m1[1]}`;
  const m2 = url.match(/^https:\/\/assets\.imageprompts\.co\/storage\/images\/([^/]+)$/);
  if (m2) return `i:${m2[1]}`;
  return url;
}

export function normalizePromptItem(item) {
  const cats = Array.isArray(item.category) && item.category.length ? item.category.filter(Boolean) : ['Other'];
  const prompt = String(item.promptText || '').trim();
  const title = String(item.title || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return {
    i: String(item.id || item.tweetId || ''),
    t: title || prompt.slice(0, 100),
    p: prompt,
    c: cats,
    s: String(item.style || 'Other').trim() || 'Other',
    m: String(item.model || 'Other').trim() || 'Other',
    mt: item.mediaType === 'video' ? 'video' : 'image',
    ar: detectAspectRatio(item),
    l: Number(item.likes || 0),
    v: Number(item.views || 0),
    d: item.postedAt ? String(item.postedAt).slice(0, 10) : '',
    img: compactThumb(item),
  };
}

function parseFlight(text) {
  const buf = Buffer.from(text, 'utf8');
  let pos = 0;
  const chunks = new Map();
  while (pos < buf.length) {
    const colon = buf.indexOf(0x3a, pos);
    if (colon < 0) break;
    const id = buf.slice(pos, colon).toString('utf8');
    pos = colon + 1;
    if (pos >= buf.length) break;
    if (buf[pos] === 0x54) {
      const comma = buf.indexOf(0x2c, pos + 1);
      const byteLen = parseInt(buf.slice(pos + 1, comma).toString('utf8'), 16);
      pos = comma + 1;
      chunks.set(id, buf.slice(pos, pos + byteLen).toString('utf8'));
      pos += byteLen;
      if (buf[pos] === 0x0a) pos += 1;
    } else {
      const nl = buf.indexOf(0x0a, pos);
      const end = nl < 0 ? buf.length : nl;
      chunks.set(id, buf.slice(pos, end).toString('utf8'));
      pos = nl < 0 ? buf.length : nl + 1;
    }
  }
  return chunks;
}

function resolveRefs(val, chunks) {
  if (typeof val === 'string' && val.startsWith('$') && val.length > 1) {
    const key = val.slice(1);
    if (chunks.has(key)) return chunks.get(key);
  }
  if (Array.isArray(val)) return val.map(v => resolveRefs(v, chunks));
  if (val && typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) out[k] = resolveRefs(v, chunks);
    return out;
  }
  return val;
}

export async function fetchAllFromSite({ limitTotal = Infinity } = {}) {
  const callPage = async (offset, limit) => {
    const res = await fetch('https://imageprompts.co/', {
      method: 'POST',
      headers: {
        Accept: 'text/x-component',
        'Content-Type': 'text/plain;charset=UTF-8',
        'Next-Action': '40d70924b5220c4a48246f3993fc03baf136bd7c42',
      },
      body: JSON.stringify([{ sort: 'popular', limit, offset }]),
      signal: AbortSignal.timeout(25000),
    });
    const text = await res.text();
    const chunks = parseFlight(text);
    for (const [, v] of chunks.entries()) {
      if (v.startsWith('{') && v.includes('"items":[')) {
        return resolveRefs(JSON.parse(v), chunks);
      }
    }
    throw new Error('Failed to parse imageprompts.co flight payload');
  };

  const pageSize = 500;
  const first = await callPage(0, Math.min(pageSize, limitTotal));
  const total = Math.min(Number(first.total || 0), limitTotal);
  const all = [...(first.items || [])];
  const offsets = [];
  for (let off = pageSize; off < total; off += pageSize) offsets.push(off);

  for (let i = 0; i < offsets.length; i += 5) {
    const batch = offsets.slice(i, i + 5);
    const pages = await Promise.all(batch.map(off => callPage(off, Math.min(pageSize, total - off))));
    for (const pg of pages) {
      if (Array.isArray(pg.items)) all.push(...pg.items);
    }
  }

  const dedup = new Map();
  for (const item of all) {
    const norm = normalizePromptItem(item);
    if (norm.i && norm.p && !dedup.has(norm.i)) dedup.set(norm.i, norm);
  }
  return Array.from(dedup.values());
}

async function main() {
  const args = process.argv.slice(2);
  const inputIdx = args.indexOf('--input');
  let rawItems = null;

  if (inputIdx >= 0 && args[inputIdx + 1]) {
    const raw = JSON.parse(fs.readFileSync(args[inputIdx + 1], 'utf8'));
    const dedup = new Map();
    for (const it of raw) {
      const norm = normalizePromptItem(it);
      if (norm.i && norm.p && !dedup.has(norm.i)) dedup.set(norm.i, norm);
    }
    rawItems = Array.from(dedup.values());
  } else {
    rawItems = await fetchAllFromSite();
  }

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  const payload = {
    source: 'https://imageprompts.co',
    syncedAt: new Date().toISOString(),
    count: rawItems.length,
    items: rawItems,
  };
  const gz = gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'), { level: 9 });
  fs.writeFileSync(OUT_FILE, gz);
  console.log(`Wrote ${rawItems.length} prompts -> ${OUT_FILE} (${(gz.length / 1024 / 1024).toFixed(2)} MB gzip)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
