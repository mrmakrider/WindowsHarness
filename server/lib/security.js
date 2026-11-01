/**
 * security.js — Reusable Windows Harness security helpers.
 *
 * Contains:
 *   - assessCommandSafety(): shell command guardrail classification
 *     (blocked/risky patterns) so the agent can refuse or ask before
 *     executing destructive or privileged operations.
 *   - maskSecrets(): mask high-entropy credentials/API keys in live
 *     streams (chat, terminal) so secrets never leak to the UI logs.
 *
 * Used by the ToolRegistry (shell executor), the WebSocket broadcast
 * layer, and the terminal output forwarder.
 */

// Patterns that are almost always destructive or irreversible. When a
// command matches any of these it should be blocked unless the user
// explicitly overrides (e.g. via FULL_ACCESS + manual confirmation).
const BLOCKED_PATTERNS = [
  // Unix / PowerShell recursive destructive delete
  /\brm\s+-[rf]+\b/i,
  /\bRemove-Item\b[^\r\n]*(?:-Recurse|-Force)/i,
  /\bRemove-Item\s+-Path\s+'?\$env:USERPROFILE\b/i,
  /\bdel\s+\/f\s*\/s\s*\/q\b/i,
  // Disk / volume destruction
  /\bformat\s+[a-z]:/i,
  /\bdiskpart\b/i,
  /\bFormat-Volume\b/i,
  /\bClear-Disk\b/i,
  // Fork bomb / DoS
  /:\(\)\s*\{\s*:\|\s*:\&\s*\};/i,
  /\bwhile\s*\(\s*\$?\w+\s*\)\s*\{\s*(?:Start-Process|powershell|cmd|sh)\b/i,
  // Remove whole user profile / home
  /\bRemove-Item\s+.*\$env:USERPROFILE\b/i,
  /\brm\s+-[rf]+\s+(?:~|\.\/?|\.)\b/i
];

// Patterns that are operationally risky but sometimes legitimate. These
// should trigger a confirmation prompt under CONFIRM_RISKY mode.
const RISKY_PATTERNS = [
  /\bgit\s+push\b/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bgit\s+clean\s+-[fd]x?\b/i,
  /\bgit\s+checkout\s+--\b/i,
  /\brmdir\b/i,
  /\bRemove-Item\b/i,
  /\bshutdown\b/i,
  /\bRestart-Computer\b/i,
  /\breg\s+(add|delete|import)\b/i,
  /\bSet-ItemProperty\s+-Path\s+'HKLM:/i,
  /\bNew-Service\b/i,
  /\bStop-Service\b/i,
  /\bnet\s+user\b/i,
  /\bicacls\b/i,
  /\btakeown\b/i,
  /\bcurl\s+.*\s+\|\s+(sh|powershell|bash)\b/i,
  /\bInvoke-Expression\s*\(.*\)/i,
  /\bSet-ExecutionPolicy\b/i,
  /\bEnable-PSRemoting\b/i
];

/**
 * Classify a shell command for safety.
 * @param {string} command raw command string
 * @returns {{blocked:boolean, risky:boolean, reasons:string[]}}
 */
export function assessCommandSafety(command) {
  if (!command || typeof command !== "string") {
    return { blocked: false, risky: false, reasons: [] };
  }

  const blockedReasons = BLOCKED_PATTERNS.filter((p) => p.test(command)).map(
    () => "destructive",
  );
  const riskyReasons = RISKY_PATTERNS.filter((p) => p.test(command)).map(
    () => "risky-operational",
  );

  return {
    blocked: blockedReasons.length > 0,
    risky: riskyReasons.length > 0,
    reasons: [...blockedReasons, ...riskyReasons],
  };
}

// Well-known high-entropy credential patterns.
const SECRET_PATTERNS = [
  // OpenAI / Anthropic style keys
  /sk-[a-zA-Z0-9T3BlbkFJ]{20,}/g,
  // AWS access key ids
  /AKIA[0-9A-Z]{16}/g,
  // GitHub tokens (ghp_/gho_/ghu_/ghs_/ghr_)
  /gh[pousr]_[0-9a-zA-Z]{36}/g,
  // Google API keys
  /AIza[0-9A-Za-z-_]{35}/g,
  // Stripe
  /sk_live_[0-9a-zA-Z]{24}/g,
  // Slack
  /xox[baprs]-[0-9a-zA-Z-]{10,}/g,
  // Private key headers
  /-----BEGIN\s+(RSA|EC|DSA|OPENSSH)?\s*PRIVATE KEY-----/g
];

/**
 * Mask secrets in an incoming string, keeping only a short tail for
 * debugging. Returns the original value if it is not a string.
 * @param {*} input
 * @returns {*}
 */
export function maskSecrets(input) {
  if (typeof input !== "string" || !input) return input;
  let out = input;
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, (m) => `•••…${m.slice(-4)}`);
  }
  return out;
}

/**
 * Mask secrets inside a data object, recursively traversing string
 * values. Leaves all other types untouched.
 * @param {*} obj
 * @returns {*}
 */
export function maskSecretsInObject(obj) {
  if (typeof obj === "string") return maskSecrets(obj);
  if (Array.isArray(obj)) return obj.map((v) => maskSecretsInObject(v));
  if (obj && typeof obj === "object") {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = maskSecretsInObject(v);
    }
    return out;
  }
  return obj;
}
