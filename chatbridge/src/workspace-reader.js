import fs from "node:fs/promises";
import path from "node:path";

/**
 * workspace-reader.js
 *
 * Reads files from YOUR CURRENT working directory (the active workspace) and
 * turns them into prompt context. Nothing is written back; this is read-only.
 * Binary and vendored directories are skipped so we don't blow up context.
 */

const SKIP_DIRS = new Set([
  "node_modules", ".git", ".hg", ".svn", "dist", "build", "out",
  "coverage", ".venv", "venv", "__pycache__", ".chatbridge",
  ".idea", ".vscode", "temp_repo", "scratch", "generated-images",
]);

const BINARY_EXT = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".svg",
  ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx",
  ".zip", ".tar", ".gz", ".7z", ".rar", ".exe", ".dll", ".so",
  ".dylib", ".woff", ".woff2", ".ttf", ".otf", ".mp3", ".mp4",
  ".wav", ".ogg", ".wasm", ".bin", ".dat", ".o", ".a", ".class",
]);

const MAX_FILE_BYTES = 512 * 1024; // skip huge files

/** Recursively list text files under root (current workspace by default). */
export async function scanWorkspace(root, { maxDepth = 12 } = {}) {
  const out = [];
  async function walk(dir, depth) {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue;
        await walk(path.join(dir, e.name), depth + 1);
      } else if (e.isFile()) {
        const ext = path.extname(e.name).toLowerCase();
        if (BINARY_EXT.has(ext)) continue;
        const full = path.join(dir, e.name);
        try {
          const st = await fs.stat(full);
          if (st.size > MAX_FILE_BYTES) continue;
          out.push({ path: full, rel: path.relative(root, full), size: st.size, ext });
        } catch {
          /* unreadable */
        }
      }
    }
  }
  await walk(root, 0);
  return out;
}

/** Read a file as text; throws if it cannot be decoded. */
export async function readFile(root, relPath) {
  const full = path.isAbsolute(relPath) ? relPath : path.join(root, relPath);
  const buf = await fs.readFile(full);
  if (buf.length > MAX_FILE_BYTES) {
    throw new Error(`File too large to attach: ${relPath}`);
  }
  return buf.toString("utf8");
}

/** Score a file's relevance to a query by word overlap with name + content. */
function scoreFile(file, queryTokens) {
  const hay = `${file.rel} ${file.rel.replace(/[/\-_.]/g, " ")}`.toLowerCase();
  let score = 0;
  for (const t of queryTokens) {
    if (hay.includes(t)) score += 3;
  }
  return score;
}

/**
 * Pick the most relevant files for a prompt (simple keyword retrieval).
 * @returns {Promise<Array<{rel, content}>>}
 */
export async function selectFilesForPrompt(root, query, allFiles, { topK = 3 } = {}) {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2);
  const ranked = allFiles.map((f) => ({ ...f, score: scoreFile(f, tokens) }));
  ranked.sort((a, b) => b.score - a.score);
  const hits = ranked.filter((f) => f.score > 0).slice(0, topK);
  const picked = hits.length ? hits : ranked.slice(0, topK);
  const result = [];
  for (const f of picked) {
    try {
      const content = await readFile(root, f.rel);
      result.push({ rel: f.rel, content });
    } catch {
      /* skip unreadable */
    }
  }
  return result;
}

/** Format selected files into a context block for the prompt. */
export function formatFileContext(files) {
  if (!files.length) return "";
  const blocks = files.map((f) => {
    return `### File: ${f.rel}\n\`\`\`\n${f.content}\n\`\`\``;
  });
  return [
    "The following workspace files are available to you as grounding context:",
    "",
    ...blocks,
  ].join("\n");
}
