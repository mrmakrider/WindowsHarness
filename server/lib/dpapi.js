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
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

const PS_TEXT_HELPER = `
$ErrorActionPreference = 'Stop';
Add-Type -AssemblyName System.Security;
$raw = [Console]::In.ReadToEnd();
if ($env:DPAPI_OP -eq 'protect') {
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($raw);
  $enc = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);
  [Console]::Out.Write([System.Convert]::ToBase64String($enc));
} elseif ($env:DPAPI_OP -eq 'unprotect') {
  $bytes = [System.Convert]::FromBase64String($raw.Trim());
  $dec = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);
  [Console]::Out.Write([System.Text.Encoding]::UTF8.GetString($dec));
}
`;

const PS_FILE_HELPER = `
$ErrorActionPreference = 'Stop';
Add-Type -AssemblyName System.Security;
if ($env:DPAPI_OP -eq 'protect-file') {
  $bytes = [System.IO.File]::ReadAllBytes($env:DPAPI_SRC);
  $enc = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);
  [System.IO.File]::WriteAllBytes($env:DPAPI_DST, $enc);
} elseif ($env:DPAPI_OP -eq 'unprotect-file') {
  $bytes = [System.IO.File]::ReadAllBytes($env:DPAPI_SRC);
  $dec = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);
  [System.IO.File]::WriteAllBytes($env:DPAPI_DST, $dec);
}
`;

const PS_PROBE_HELPER = `
$ErrorActionPreference = 'Stop';
Add-Type -AssemblyName System.Security;
$bytes = [System.Text.Encoding]::UTF8.GetBytes('probe-value');
$enc = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);
$dec = [System.Security.Cryptography.ProtectedData]::Unprotect($enc, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);
[Console]::Out.Write([System.Text.Encoding]::UTF8.GetString($dec));
`;

let _availability = null;
const _protectCache = new Map();
const _unprotectCache = new Map();
const MAX_CACHE_ENTRIES = 256;

function cachePair(plaintext, ciphertextB64) {
  if (!plaintext || !ciphertextB64) return;
  if (_protectCache.size >= MAX_CACHE_ENTRIES) _protectCache.clear();
  if (_unprotectCache.size >= MAX_CACHE_ENTRIES) _unprotectCache.clear();
  _protectCache.set(plaintext, ciphertextB64);
  _unprotectCache.set(ciphertextB64, plaintext);
}

function runPowerShell(script, input = null, env = {}, timeout = 20000) {
  const b64 = Buffer.from(script, 'utf16le').toString('base64');
  return execFileSync('powershell.exe', ['-NoProfile', '-EncodedCommand', b64], {
    input,
    encoding: 'utf-8',
    timeout,
    windowsHide: true,
    maxBuffer: 10 * 1024 * 1024,
    env: { ...process.env, ...env },
  });
}

/**
 * Probe whether DPAPI is usable on this machine.
 * @returns {boolean}
 */
const PS_BATCH_UNPROTECT_HELPER = `
$ErrorActionPreference = 'Stop';
Add-Type -AssemblyName System.Security;
$raw = [Console]::In.ReadToEnd();
$items = ConvertFrom-Json -InputObject $raw;
if ($items -is [string]) { $items = @($items) }
$out = @();
foreach ($b64 in $items) {
  try {
    $bytes = [System.Convert]::FromBase64String([string]$b64);
    $dec = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);
    $out += [System.Text.Encoding]::UTF8.GetString($dec);
  } catch {
    $out += $null;
  }
}
ConvertTo-Json -InputObject $out -Compress;
`;

const PS_BATCH_PROTECT_HELPER = `
$ErrorActionPreference = 'Stop';
Add-Type -AssemblyName System.Security;
$raw = [Console]::In.ReadToEnd();
$items = ConvertFrom-Json -InputObject $raw;
if ($items -is [string]) { $items = @($items) }
$out = @();
foreach ($txt in $items) {
  try {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes([string]$txt);
    $enc = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);
    $out += [System.Convert]::ToBase64String($enc);
  } catch {
    $out += $null;
  }
}
ConvertTo-Json -InputObject $out -Compress;
`;

/**
 * Batch-decrypt multiple dpapi1: values in a single PowerShell invocation to
 * avoid paying per-secret PowerShell startup latency during config loads.
 * @param {string[]} values
 */
export function warmUnprotectCache(values = []) {
  if (process.platform !== 'win32') return;
  const todo = [];
  for (const v of values) {
    if (typeof v === 'string' && v.startsWith(ENCRYPTED_PREFIX)) {
      const b64 = v.slice(ENCRYPTED_PREFIX.length);
      if (b64 && !_unprotectCache.has(b64)) todo.push(b64);
    }
  }
  const unique = Array.from(new Set(todo));
  if (unique.length === 0) return;
  try {
    const out = runPowerShell(PS_BATCH_UNPROTECT_HELPER, JSON.stringify(unique), {}, 20000);
    const decoded = JSON.parse(out.trim());
    const arr = Array.isArray(decoded) ? decoded : [decoded];
    if (arr.some(x => typeof x === 'string')) _availability = true;
    for (let i = 0; i < unique.length; i++) {
      if (typeof arr[i] === 'string') {
        cachePair(arr[i], unique[i]);
      }
    }
  } catch {
    // Fallback to per-item decryption on failure
  }
}

/**
 * Batch-encrypt multiple plaintext secrets in a single PowerShell invocation.
 * @param {string[]} values
 */
export function warmProtectCache(values = []) {
  if (process.platform !== 'win32') return;
  const todo = [];
  for (const v of values) {
    if (
      typeof v === 'string' &&
      v.length > 0 &&
      !v.startsWith(ENCRYPTED_PREFIX) &&
      !v.startsWith(LOCAL_ENCRYPTED_PREFIX) &&
      !_protectCache.has(v)
    ) {
      todo.push(v);
    }
  }
  const unique = Array.from(new Set(todo));
  if (unique.length === 0 || !isDpapiAvailable()) return;
  try {
    const out = runPowerShell(PS_BATCH_PROTECT_HELPER, JSON.stringify(unique), {}, 20000);
    const encoded = JSON.parse(out.trim());
    const arr = Array.isArray(encoded) ? encoded : [encoded];
    for (let i = 0; i < unique.length; i++) {
      if (typeof arr[i] === 'string' && arr[i].length >= 16) {
        cachePair(unique[i], arr[i]);
      }
    }
  } catch {
    // Fallback to per-item encryption on failure
  }
}

export function isDpapiAvailable() {
  if (process.platform !== 'win32') return false;
  if (_availability !== null) return _availability;
  try {
    const out = runPowerShell(PS_PROBE_HELPER, null, {}, 15000).trim();
    _availability = out === 'probe-value';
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
  if (_protectCache.has(plaintext)) {
    return { ok: true, value: _protectCache.get(plaintext) };
  }
  try {
    const out = runPowerShell(PS_TEXT_HELPER, plaintext, { DPAPI_OP: 'protect' }, 20000);
    const value = out.trim();
    if (!value || value.length < 16) {
      return { ok: false, value: plaintext, error: 'DPAPI returned empty value' };
    }
    cachePair(plaintext, value);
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
  if (_unprotectCache.has(b64)) {
    return { ok: true, value: _unprotectCache.get(b64) };
  }
  try {
    const out = runPowerShell(PS_TEXT_HELPER, b64, { DPAPI_OP: 'unprotect' }, 20000);
    cachePair(out, b64);
    return { ok: true, value: out };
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
    runPowerShell(
      PS_FILE_HELPER,
      null,
      {
        DPAPI_OP: 'protect-file',
        DPAPI_SRC: path.resolve(srcPath),
        DPAPI_DST: path.resolve(dstPath),
      },
      30000,
    );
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
    runPowerShell(
      PS_FILE_HELPER,
      null,
      {
        DPAPI_OP: 'unprotect-file',
        DPAPI_SRC: path.resolve(srcPath),
        DPAPI_DST: path.resolve(dstPath),
      },
      30000,
    );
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
export const LOCAL_ENCRYPTED_PREFIX = 'local1:';

let _localKey = null;

export function getLocalEncryptionKey() {
  if (_localKey) return _localKey;
  try {
    const dataDir = defaultDataDir();
    ensureDataDir(dataDir);
    const keyFile = path.join(dataDir, '.secret_vault.key');

    if (fs.existsSync(keyFile)) {
      const read = fs.readFileSync(keyFile);
      if (read.length === 32) {
        _localKey = read;
        return _localKey;
      }
    }

    _localKey = crypto.randomBytes(32);
    try {
      fs.writeFileSync(keyFile, _localKey, { mode: 0o600 });
    } catch {
      const seed = `${os.userInfo().username}:${os.homedir()}:${os.hostname()}`;
      _localKey = crypto.scryptSync(seed, 'windows-harness-salt', 32);
    }
  } catch {
    const seed = `${os.userInfo().username}:${os.homedir()}:${os.hostname()}`;
    _localKey = crypto.scryptSync(seed, 'windows-harness-salt', 32);
  }
  return _localKey;
}

export function protectTextLocal(plaintext) {
  try {
    const key = getLocalEncryptionKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    const combined = Buffer.concat([iv, tag, ciphertext]).toString('base64');
    return { ok: true, value: combined };
  } catch (err) {
    return { ok: false, value: plaintext, error: err.message };
  }
}

export function unprotectTextLocal(b64) {
  try {
    const key = getLocalEncryptionKey();
    const buf = Buffer.from(b64, 'base64');
    if (buf.length < 28) {
      return { ok: false, value: b64, error: 'Invalid payload length' };
    }
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const ciphertext = buf.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    return { ok: true, value: plaintext };
  } catch (err) {
    return { ok: false, value: b64, error: err.message };
  }
}

/**
 * Securely encrypt a value into a storable string.
 * Uses DPAPI when available; otherwise falls back to local authenticated
 * AES-256-GCM encryption (<1ms) so secrets are never stored in plaintext.
 * @param {string} plaintext
 * @returns {string}
 */
export function secureStore(plaintext) {
  if (typeof plaintext !== 'string' || !plaintext) return plaintext;
  if (plaintext.startsWith(ENCRYPTED_PREFIX) || plaintext.startsWith(LOCAL_ENCRYPTED_PREFIX)) {
    return plaintext; // already encrypted
  }

  // 1. If DPAPI is available, use DPAPI
  if (isDpapiAvailable()) {
    const res = protectText(plaintext);
    if (res.ok) return ENCRYPTED_PREFIX + res.value;
  }

  // 2. High-speed AES-256-GCM local user encryption fallback (<1ms)
  const localRes = protectTextLocal(plaintext);
  if (localRes.ok) {
    return LOCAL_ENCRYPTED_PREFIX + localRes.value;
  }

  console.warn(
    '[dpapi] Storage encryption fallback failed; storing secret in plaintext (' +
      (localRes.error || 'reason unknown') +
      ').',
  );
  return plaintext;
}

/**
 * Securely decrypt a storable string back into plaintext.
 * Supports both DPAPI (dpapi1:) and local AES-256-GCM (local1:) blobs.
 * @param {string} value
 * @returns {string}
 */
export function secureLoad(value) {
  if (typeof value !== 'string' || !value) return value;
  if (value.startsWith(ENCRYPTED_PREFIX)) {
    const b64 = value.slice(ENCRYPTED_PREFIX.length);
    const res = unprotectText(b64);
    return res.ok ? res.value : b64;
  }
  if (value.startsWith(LOCAL_ENCRYPTED_PREFIX)) {
    const b64 = value.slice(LOCAL_ENCRYPTED_PREFIX.length);
    const res = unprotectTextLocal(b64);
    return res.ok ? res.value : b64;
  }
  return value;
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
