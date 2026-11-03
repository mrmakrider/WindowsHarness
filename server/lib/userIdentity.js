/**
 * UserIdentity — per-OS-user isolation for persistent Windows Harness state.
 *
 * WHY: Windows Harness is a local desktop app. Multiple OS accounts can run it
 * on the same machine (or share one install folder). Without a user namespace,
 * every user reads/writes the same `.harness-data/` files (sessions.json,
 * chat-history.json, tiered memory, checkpoints, memory.json, …), causing one
 * user's active conversation to appear for another and both to mutate the same
 * session. To fix this, all persistent chat state is scoped under a stable,
 * sanitized per-user directory.
 *
 * The identity is derived from the Windows account (USERDOMAIN\USERNAME or the
 * equivalent), which is stable across runs and unique per OS user. It is
 * sanitized to a safe path segment.
 */
import os from 'os';
import path from 'path';

/** Sanitize a raw value into a safe single path segment. */
function sanitizeSegment(value) {
  const raw = String(value || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_');
  return raw.length > 0 ? raw : 'default';
}

/**
 * Resolve the current Windows user identity (stable, sanitized, unique per OS
 * account). Falls back to `os.userInfo().username`, then `default`.
 * @returns {string}
 */
export function getCurrentUserId() {
  // Windows exposes USERDOMAIN + USERNAME in the process env.
  const domain = process.env.USERDOMAIN || process.env.USERDOMAIN_ROAMINGPROFILE || '';
  const user = process.env.USERNAME || process.env.USER || '';
  let id = '';
  if (domain && user) id = `${domain}\\${user}`;
  else if (user) id = user;
  else if (os.userInfo && os.userInfo().username) id = os.userInfo().username;
  return sanitizeSegment(id);
}

/**
 * The per-user data directory under an install root.
 * @param {string} rootDir The app root (where `.harness-data` normally lives).
 * @returns {string} e.g. `<rootDir>/.harness-data/users/alice`
 */
export function getUserDataDir(rootDir) {
  return path.join(rootDir, '.harness-data', 'users', getCurrentUserId());
}

/**
 * Convenience: return { userId, dataDir } in one call (used by /api/identity).
 */
export function getIdentity(rootDir) {
  return {
    userId: getCurrentUserId(),
    dataDir: getUserDataDir(rootDir),
  };
}

export default { getCurrentUserId, getUserDataDir, getIdentity };
