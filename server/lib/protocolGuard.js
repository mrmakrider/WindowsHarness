/**
 * protocolGuard.js — Optional dev-mode runtime validation against the shared
 * `protocol/` contract (Phase 0.5). Wires the frozen WireSchemas into the live
 * WebSocket path so payload drift between client and server is flagged early.
 *
 * Enabled with HARNESS_PROTOCOL_VALIDATION=1 (default off — zero overhead in
 * normal runs). Validation is non-blocking: it logs a warning but never drops
 * a frame, so it can be enabled safely during development.
 *
 * Only types that have actually been frozen in `protocol/ws/clientToServer.js`
 * are checked. Client message types we have not yet contracted (e.g. the
 * `browser_*` variants the gateway also handles) are skipped silently.
 */
/* eslint-disable no-console */
import { ClientToServerMessage } from '../../protocol/index.js';

export function isProtocolValidationEnabled(env = process.env) {
  return env.HARNESS_PROTOCOL_VALIDATION === '1';
}

/**
 * Validate a client->server message object against the frozen contract.
 *
 * @param {object} message  message object ({ type, payload })
 * @param {object} [opts]
 * @param {boolean} [opts.enabled]
 * @param {(msg: string) => void} [opts.log]
 * @returns {{ ok: boolean, skipped?: boolean, reason?: string, error?: string }}
 */
export function guardClientToServerMessage(
  message,
  { enabled = isProtocolValidationEnabled(), log = console.warn } = {},
) {
  if (!enabled) return { ok: true, skipped: true, reason: 'disabled' };

  const type = message && message.type;
  if (typeof type !== 'string') return { ok: true, skipped: true, reason: 'no-type' };

  const parsed = ClientToServerMessage.safeParse(message);
  if (parsed.success) return { ok: true };

  // A discriminator failure means the union does not (yet) know this type —
  // not a violation of a contracted shape, so stay silent.
  const hasDiscriminatorIssue = parsed.error.issues.some(
    issue => Array.isArray(issue.path) && issue.path.includes('type'),
  );
  if (hasDiscriminatorIssue) {
    return { ok: true, skipped: true, reason: 'type-not-yet-contracted' };
  }

  const messageText = `[protocol] client->server contract violation (${type}): ${parsed.error.message}`;
  if (log && typeof log === 'function') log(messageText);
  return { ok: false, error: parsed.error.message };
}
