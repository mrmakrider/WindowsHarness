import os from "node:os";
import path from "node:path";

/**
 * Default per-user data directory. All ChatBridge state lives here so the
 * tool is self-contained and removable.
 */
export function defaultDataDir() {
  return path.join(os.homedir(), ".chatbridge");
}

/**
 * Resolve the workspace root. Priority:
 *   1. explicit --workspace flag
 *   2. CHATBRIDGE_WORKSPACE env
 *   3. current working directory
 */
export function resolveWorkspace(flagValue) {
  return flagValue || process.env.CHATBRIDGE_WORKSPACE || process.cwd();
}

export function conversationDir(dataDir) {
  return path.join(dataDir, "conversations");
}

export function vaultFile(dataDir) {
  return path.join(dataDir, "profiles.vault.json");
}

export function metaFile(dataDir) {
  return path.join(dataDir, "meta.json");
}
