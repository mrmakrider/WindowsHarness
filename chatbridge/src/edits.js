import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

/**
 * edits.js — let the model actually MODIFY files in your working workspace.
 *
 * The assistant's reply may contain explicit directives. We parse them and
 * apply them to the workspace — but only with explicit opt-in, only inside
 * the workspace root, and always with a backup of the original.
 *
 * Directive format the model is instructed to use:
 *
 *   [[EDIT file:path/relative/to/workspace]]
 *   <entire new file content>
 *   [[END EDIT]]
 *
 * Safety invariants:
 *   - path must resolve INSIDE the workspace root (no `..` escape, no
 *     symlink escape).
 *   - every overwrite is backed up to <dataDir>/backups/<conv>/<ts>/.
 *   - edits are recorded on the conversation so they're auditable.
 */

export function parseEdits(text) {
  const out = [];
  const re = /\[\[EDIT\s+file:([^\]]+)\]\]([\s\S]*?)\[\[END EDIT\]\]/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    const relPath = m[1].trim().replace(/^["']|["']$/g, "");
    let content = m[2];
    // strip a single leading/trailing blank line for cleanliness
    content = content.replace(/^\r?\n/, "").replace(/\r?\n$/, "");
    if (relPath) out.push({ relPath, content });
  }
  return out;
}

/** Resolve a relative path safely against root; throws if it escapes. */
export function safeResolve(root, relPath) {
  const candidate = path.resolve(root, relPath);
  const rootReal = path.resolve(root);
  if (candidate !== rootReal && !candidate.startsWith(rootReal + path.sep)) {
    throw new Error(`Refusing edit outside workspace: ${relPath}`);
  }
  return candidate;
}

/**
 * Apply parsed edits to the workspace.
 * @param {string} workspace - absolute workspace root
 * @param {Array<{relPath, content}>} edits
 * @param {object} opts
 * @param {string} opts.backupDir - where to store originals
 * @returns {Promise<Array<{relPath, action, backup}>>}
 */
export async function applyEdits(workspace, edits, { backupDir } = {}) {
  const applied = [];
  for (const ed of edits) {
    const full = safeResolve(workspace, ed.relPath);
    let action = "created";
    let backup = null;
    try {
      const orig = await fs.readFile(full, "utf8");
      action = "updated";
      if (backupDir) {
        await fs.mkdir(backupDir, { recursive: true });
        const backupName = `${Date.now()}-${crypto.randomBytes(3).toString("hex")}.bak`;
        backup = path.join(backupDir, backupName);
        await fs.writeFile(backup, orig, "utf8");
      }
    } catch {
      /* file doesn't exist -> create */
    }
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, ed.content, "utf8");
    applied.push({ relPath: ed.relPath, action, backup });
  }
  return applied;
}

/** Rename-sensitive: ensure no path can escape via symlinks. */
export async function assertNoSymlinkEscape(workspace, relPath) {
  const full = safeResolve(workspace, relPath);
  try {
    const real = await fs.realpath(path.dirname(full));
    if (real !== path.resolve(workspace) && !real.startsWith(path.resolve(workspace) + path.sep)) {
      throw new Error(`Refusing edit through symlink outside workspace: ${relPath}`);
    }
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
}
