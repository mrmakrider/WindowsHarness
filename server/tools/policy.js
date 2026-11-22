/**
 * policy.js — Pure safety/guard primitives for the tool layer.
 *
 * Extracted from server/tools/index.js as part of the Neon P0-2 decomposition.
 * These functions are intentionally side-effect free so they can be unit-tested
 * in isolation (including Windows path-traversal edge cases).
 *
 * Responsibilities:
 *   - isPrivateHost: SSRF guard (reject private/reserved/loopback hosts)
 *   - isAllowedCloneUrl: safe git clone URL validation
 *   - assertContainedWithin: canonical, boundary-safe workspace containment check
 */
import path from 'path';
import fs from 'fs';

/**
 * Return true when `hostname` is in a private/reserved range (including
 * loopback and link-local). Used to block SSRF-style access to internal
 * services from agent tools that fetch remote URLs.
 */
export function isPrivateHost(hostname) {
  if (!hostname) return true;
  const h = hostname.toLowerCase().replace(/\[|\]/g, '');
  if (h === 'localhost' || h === '::1' || h === '0.0.0.0') return true;
  if (h.startsWith('fe80:')) return true; // link-local
  if (/^f[cd][0-9a-f]{2}:/i.test(h)) return true; // IPv6 ULA
  const v4 = h.split('.');
  if (v4.length === 4 && v4.every(p => /^\d{1,3}$/.test(p))) {
    const n = v4.map(Number);
    if (n.some(x => x > 255)) return false;
    const [a, b] = n;
    if (a === 10) return true; // 10/8
    if (a === 127) return true; // 127/8 (loopback)
    if (a === 169 && b === 254) return true; // 169.254/16 (incl. cloud metadata)
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16/12
    if (a === 192 && b === 168) return true; // 192.168/16
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64/10
    return false;
  }
  return false;
}

/**
 * Validate a candidate clone URL for the sandboxed git_clone tool.
 * Returns true when the URL is safe to clone in sandbox mode: it must not be a
 * file:// URL, and if it carries a scheme it must be http/https pointing at a
 * non-private, non-loopback host. scp-style (git@host:org/repo.git) URLs have
 * no scheme and are allowed.
 */
export function isAllowedCloneUrl(url) {
  const trimmed = (url || '').trim();
  if (!trimmed) return false;
  if (/^file:/i.test(trimmed)) return false;
  if (/^[a-z0-9+.]+:\/\//i.test(trimmed)) {
    try {
      const u = new URL(trimmed);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
      return !isPrivateHost(u.hostname);
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Resolve `targetPath` against `root`, resolving symlinks/junctions when the
 * target exists, and return { resolved, rel } — or throw if the target escapes
 * the workspace.
 *
 * This is the canonical, boundary-safe containment primitive used by the tool
 * registry's `assertInsideWorkspace`. It is Windows-aware: it uses
 * `path.resolve` (which understands drive letters and UNC paths) and compares
 * canonical relative paths so a sibling like `C:\proj-other` can never pass for
 * `C:\proj`.
 *
 * @param {string} root canonical workspace root
 * @param {string} targetPath path (absolute or relative) to contain
 * @param {{ resolveLinks?: boolean }} [opts]
 * @returns {{ resolved: string, rel: string }}
 */
export function assertContainedWithin(root, targetPath, opts = {}) {
  const { resolveLinks = true } = opts;
  const rootResolved = path.resolve(root);
  const resolved = path.isAbsolute(targetPath)
    ? path.resolve(targetPath)
    : path.resolve(rootResolved, targetPath);

  let effective = resolved;
  if (resolveLinks) {
    try {
      if (fs.existsSync(resolved)) effective = fs.realpathSync(resolved);
    } catch {
      /* keep lexical path */
    }
  }

  const rel = path.relative(rootResolved, effective);
  const outside =
    rel === '..' ||
    rel.startsWith('..' + path.sep) ||
    path.isAbsolute(rel);

  if (outside) {
    throw new Error(
      `Access denied: path '${targetPath}' is outside workspace '${root}' (enable Full Access in settings if desired).`,
    );
  }
  return { resolved, rel };
}
