/**
 * dpapi.js — Windows DPAPI integration for at-rest secret encryption.
 *
 * Uses the Windows Data Protection API (DPAPI) via a thin PowerShell
 * bridge so secrets (API keys) are encrypted with a key scoped to the
 * current Windows user. This follows the principle of never storing
 * provider credentials in plaintext on disk.
 *
 * Requirements / behavior:
 *   - Works on Windows 10/11 with .NET Framework 4.5+ available (the
 *     default for a modern Windows install) — System.Security assembly.
 *   - On non-Windows platforms or when the bridge fails, functions fall
 *     back to returning the original value and report `available:false`
 *     so callers can decide whether to fail or degrade gracefully.
 */

import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const PS_HELPER_BLOB = `
$ErrorActionPreference = 'SilentlyContinue';
Add-Type -AssemblyName System.Security;
try {
  if ($args[0] -eq 'protect-file') {
    $bytes = [System.IO.File]::ReadAllBytes($args[1]);
    $enc = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);
    [System.IO.File]::WriteAllBytes($args[2], $enc);
  } elseif ($args[0] -eq 'unprotect-file') {
    $bytes = [System.IO.File]::ReadAllBytes($args[1]);
    $dec = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);
    [System.IO.File]::WriteAllBytes($args[2], $dec);
  }
} catch { }
`;

const PS_HELPER = `
$ErrorActionPreference = 'SilentlyContinue';
Add-Type -AssemblyName System.Security;
try {
  if ($args.Count -ge 1 -and $args[0] -eq 'protect') {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($args[1]);
    $enc = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);
    [System.Convert]::ToBase64String($enc);
  } else {
    $b64 = $args[1];
    $bytes = [System.Convert]::FromBase64String($b64);
    $dec = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);
    [System.Text.Encoding]::UTF8.GetString($dec);
  }
} catch { }
`;

let _availability = null;

/**
 * Probe whether DPAPI is usable on this machine.
 * @returns {boolean}
 */
export function isDpapiAvailable() {
  if (_availability !== null) return _availability;
  try {
    // Real round-trip probe: protect then unprotect a known value. This avoids
    // reporting "available" when crypto ops are partially broken on a machine.
    const enc = execFileSync('powershell.exe', ['-NoProfile', '-Command', PS_HELPER, 'protect', 'probe-value'], {
      encoding: 'utf-8',
      timeout: 15000,
      windowsHide: true,
    }).trim();
    if (!enc || enc.length < 16) {
      _availability = false;
    } else {
      const dec = execFileSync('powershell.exe', ['-NoProfile', '-Command', PS_HELPER, 'unprotect', enc], {
        encoding: 'utf-8',
        timeout: 15000,
        windowsHide: true,
      }).trim();
      _availability = dec === 'probe-value';
    }
  } catch {
    _availability = false;
  }
  return _availability;
}

/**
 * Encrypt a plaintext string using DPAPI.
 * @param {string} plaintext
 * @returns {{ok:boolean, value:string, error?:string}}
 */
export function protectText(plaintext) {
  if (!isDpapiAvailable()) {
    return { ok: false, value: plaintext, error: 'DPAPI unavailable' };
  }
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', PS_HELPER, 'protect', plaintext], {
      encoding: 'utf-8',
      timeout: 20000,
      windowsHide: true,
      maxBuffer: 10 * 1024 * 1024,
    });
    const value = out.trim();
    // Sanity: base64 of at least a few bytes
    if (!value || value.length < 16) {
      return { ok: false, value: plaintext, error: 'DPAPI returned empty value' };
    }
    return { ok: true, value };
  } catch (err) {
    return { ok: false, value: plaintext, error: err.message };
  }
}

/**
 * Decrypt a DPAPI base64 string.
 * @param {string} b64
 * @returns {{ok:boolean, value:string, error?:string}}
 */
export function unprotectText(b64) {
  if (!isDpapiAvailable()) {
    return { ok: false, value: b64, error: 'DPAPI unavailable' };
  }
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', PS_HELPER, 'unprotect', b64], {
      encoding: 'utf-8',
      timeout: 20000,
      windowsHide: true,
      maxBuffer: 10 * 1024 * 1024,
    });
    return { ok: true, value: out.trim() };
  } catch (err) {
    return { ok: false, value: b64, error: err.message };
  }
}

/**
 * Encrypt a binary file via DPAPI into an output file. Used for whole-blob
 * backups (settings) so we never pass large payloads through a command line.
 * @param {string} srcPath source file path
 * @param {string} dstPath destination (encrypted) path
 * @returns {{ok:boolean, error?:string}}
 */
export function protectFile(srcPath, dstPath) {
  if (!isDpapiAvailable()) return { ok: false, error: 'DPAPI unavailable' };
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-Command', PS_HELPER_BLOB, 'protect-file', srcPath, dstPath], {
      timeout: 30000,
      windowsHide: true,
    });
    if (!fs.existsSync(dstPath) || fs.statSync(dstPath).size === 0) {
      return { ok: false, error: 'DPAPI produced empty output' };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/**
 * Decrypt a DPAPI-protected file into an output file.
 * @param {string} srcPath encrypted path
 * @param {string} dstPath plaintext output path
 * @returns {{ok:boolean, error?:string}}
 */
export function unprotectFile(srcPath, dstPath) {
  if (!isDpapiAvailable()) return { ok: false, error: 'DPAPI unavailable' };
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-Command', PS_HELPER_BLOB, 'unprotect-file', srcPath, dstPath], {
      timeout: 30000,
      windowsHide: true,
    });
    if (!fs.existsSync(dstPath) || fs.statSync(dstPath).size === 0) {
      return { ok: false, error: 'DPAPI produced empty output' };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// Marker so we can distinguish encrypted values from plaintext stored in
// older settings files. Prefixes keep values identifiable after a round trip.
export const ENCRYPTED_PREFIX = 'dpapi1:';

/**
 * Securely encrypt a value into a storable string. If DPAPI is
 * unavailable, stores the raw value (the caller should warn the user).
 * @param {string} plaintext
 * @returns {string}
 */
export function secureStore(plaintext) {
  if (typeof plaintext !== 'string' || !plaintext) return plaintext;
  if (plaintext.startsWith(ENCRYPTED_PREFIX)) return plaintext; // already encrypted
  const res = protectText(plaintext);
  if (res.ok) return ENCRYPTED_PREFIX + res.value;
  console.warn('[dpapi] DPAPI unavailable; storing secret in plaintext (' + (res.error || 'reason unknown') + ').');
  return plaintext;
}

/**
 * Securely decrypt a storable string back into plaintext.
 * @param {string} value
 * @returns {string}
 */
export function secureLoad(value) {
  if (typeof value !== 'string' || !value) return value;
  if (!value.startsWith(ENCRYPTED_PREFIX)) return value;
  const b64 = value.slice(ENCRYPTED_PREFIX.length);
  const res = unprotectText(b64);
  return res.ok ? res.value : b64;
}

// Reserved for a future migration: where the workspace data directory
// should live per-platform. Windows uses %APPDATA%.
export function defaultDataDir() {
  if (process.platform === 'win32' && process.env.APPDATA) {
    return path.join(process.env.APPDATA, 'WindowsHarness');
  }
  if (process.env.XDG_DATA_HOME) {
    return path.join(process.env.XDG_DATA_HOME, 'windows-harness');
  }
  return path.join(os.homedir(), '.windows-harness');
}

// Ensure data dir exists on demand.
export function ensureDataDir(dir) {
  if (!fs.existsSync(dir)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch {
      // ignore: caller handles failure
    }
  }
  return dir;
}
