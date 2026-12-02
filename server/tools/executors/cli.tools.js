/**
 * cli.tools.js — Isolated child-process executors.
 *
 * Extracted from server/tools/index.js as part of the Neon P0-2 decomposition.
 *
 * Safety properties:
 *   - Never shell-interpolates user-controlled values (argument-array spawns).
 *   - Every child process gets a sanitized environment (sanitizeChildEnv), so
 *     DPAPI-decrypted keys / server secrets never leak into CLI processes.
 *   - Timeout / abort kill the whole Windows process tree (taskkill /T /F) so
 *     runaway or escaped child processes cannot linger after a tool returns.
 *   - Background processes are tracked in-memory with a hard 60-minute TTL.
 */
import fs from 'fs';
import path from 'path';
import os from 'os';
import { exec, spawn } from 'child_process';
import util from 'util';
import { sanitizeChildEnv } from '../../lib/envSanitizer.js';

const execPromise = util.promisify(exec);

/**
 * Run a command with an argument array (never shell string interpolation), so
 * user-controlled values cannot break out into the shell. Returns
 * { code, stdout, stderr } or { error } on spawn failure.
 */
export function runCommand(cmd, args, { cwd, timeout, signal } = {}) {
  return new Promise(resolve => {
    let child;
    try {
      child = spawn(cmd, args, { cwd, windowsHide: true, shell: false, signal, env: sanitizeChildEnv() });
    } catch (e) {
      return resolve({ error: e.message });
    }
    let stdout = '';
    let stderr = '';
    let killer = null;
    if (timeout) {
      killer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {}
      }, timeout);
    }
    child.stdout?.on('data', d => {
      stdout += d.toString();
      if (stdout.length > 200000) stdout = stdout.slice(-200000);
    });
    child.stderr?.on('data', d => {
      stderr += d.toString();
      if (stderr.length > 200000) stderr = stderr.slice(-200000);
    });
    child.on('error', err => {
      if (killer) clearTimeout(killer);
      resolve({ error: err.message, cancelled: signal?.aborted });
    });
    child.on('close', code => {
      if (killer) clearTimeout(killer);
      resolve({ code: code ?? 0, stdout, stderr, cancelled: signal?.aborted });
    });
  });
}

/**
 * Run `git` with an argument array. Resolves to { success, output } on exit
 * code 0, otherwise { error }. Never interpolates arguments into a shell.
 */
export async function runGit(args, opts = {}) {
  const r = await runCommand('git', args, {
    cwd: opts.cwd || process.cwd(),
    timeout: opts.timeout,
    signal: opts.signal,
  });
  if (r.error) return { error: r.error, cancelled: r.cancelled };
  const output = (r.stdout + '\n' + r.stderr).trim();
  if (r.code !== 0) return { error: output || `git exited with code ${r.code}`, cancelled: r.cancelled };
  return { success: true, output };
}

/**
 * Resolve the underlying opencode.exe binary. opencode is installed via npm but
 * the platform binary lives under opencode-ai/bin (not on PATH directly). We
 * probe the known install locations, then fall back to `where opencode` for the
 * PowerShell shim path and derive the binary from it.
 */
export async function resolveOpencodeExe() {
  const home = os.homedir();
  const candidates = [
    path.join(home, 'AppData', 'Roaming', 'npm', 'node_modules', 'opencode-ai', 'bin', 'opencode.exe'),
    path.join('C:\\nvm4w', 'nodejs', 'node_modules', 'opencode-ai', 'bin', 'opencode.exe'),
    path.join(home, 'AppData', 'Local', 'opencode', 'opencode-cli.exe'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  try {
    const { stdout } = await execPromise('where.exe opencode', { timeout: 8000 });
    const shim = stdout
      .split(/\r?\n/)
      .map(s => s.trim())
      .find(Boolean);
    if (shim && shim.toLowerCase().endsWith('.ps1')) {
      const maybe = path.join(path.dirname(path.dirname(shim)), 'node_modules', 'opencode-ai', 'bin', 'opencode.exe');
      if (fs.existsSync(maybe)) return maybe;
    }
  } catch {
    /* ignore */
  }
  return null;
}

/**
 * Run an opencode CLI process with a hard wall-clock timeout. On timeout the whole
 * process tree is force-killed (taskkill /T /F) so runaway agent loops or escaped
 * child processes cannot linger after the tool returns.
 */
export function runOpencodeBounded(exe, args, { cwd, timeoutMs, signal }) {
  return new Promise(resolve => {
    let child;
    try {
      child = spawn(exe, args, {
        cwd,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        signal,
        env: sanitizeChildEnv(),
      });
    } catch (e) {
      return resolve({ success: false, error: e.message });
    }
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', d => {
      stdout += d.toString();
      if (stdout.length > 200000) stdout = stdout.slice(-200000);
    });
    child.stderr.on('data', d => {
      stderr += d.toString();
      if (stderr.length > 100000) stderr = stderr.slice(-100000);
    });
    let timedOut = false;
    let killedPid = null;
    let abortListener = null;

    const forceKill = () => {
      killedPid = child.pid;
      try {
        exec(`taskkill /PID ${child.pid} /T /F`, () => {});
      } catch {}
      try {
        child.kill('SIGKILL');
      } catch {}
    };

    if (signal) {
      if (signal.aborted) {
        forceKill();
        return resolve({ success: false, error: 'Subagent cancelled by user (stop requested)', cancelled: true });
      }
      abortListener = () => {
        forceKill();
      };
      signal.addEventListener('abort', abortListener, { once: true });
    }

    const killer = setTimeout(() => {
      timedOut = true;
      forceKill();
    }, timeoutMs);
    child.on('close', code => {
      clearTimeout(killer);
      if (abortListener && signal) signal.removeEventListener('abort', abortListener);
      const output = (stdout + '\n' + stderr).trim();
      resolve({
        success: !timedOut && !signal?.aborted && code === 0,
        exitCode: code,
        timedOut,
        cancelled: Boolean(signal?.aborted),
        output: output.slice(-30000),
        note: signal?.aborted
          ? 'Subagent process terminated by user (stop requested)'
          : timedOut
            ? `Terminated after ${Math.round(timeoutMs / 1000)}s (process tree killed, pid ${killedPid})`
            : undefined,
      });
    });
    child.on('error', err => {
      clearTimeout(killer);
      if (abortListener && signal) signal.removeEventListener('abort', abortListener);
      resolve({ success: false, error: err.message, cancelled: Boolean(signal?.aborted) });
    });
  });
}

// In-memory background processes registry
const backgroundProcesses = new Map();
export const BACKGROUND_TTL_MS = 60 * 60 * 1000; // hard cap: 60 min, prevents runaway jobs

export function killBgProcess(pid, cb = () => {}) {
  if (!pid || pid <= 4) return cb();
  try {
    if (process.platform === 'win32') {
      exec(`taskkill /pid ${pid} /T /F`, cb);
    } else {
      try {
        process.kill(pid, 'SIGTERM');
      } catch {
        /* already gone */
      }
      cb();
    }
  } catch {
    cb();
  }
}

export function reapBgProcess(id, { silent = false } = {}) {
  const item = backgroundProcesses.get(id);
  if (!item) return;
  if (item.ttlTimer) clearTimeout(item.ttlTimer);
  if (item.process && !item.reaped) {
    item.reaped = true;
    try {
      item.process.removeAllListeners('close');
    } catch {
      /* ignore */
    }
  }
  backgroundProcesses.delete(id);
  if (!silent && item.cleanup) item.cleanup();
}

/** Track a background process in the registry with a hard TTL. */
export function trackBackgroundProcess(id, { process: child, cleanup, ttlMs = BACKGROUND_TTL_MS } = {}) {
  if (backgroundProcesses.has(id)) reapBgProcess(id, { silent: true });
  const item = { process: child, cleanup, reaped: false };
  if (ttlMs) {
    item.ttlTimer = setTimeout(() => reapBgProcess(id, { silent: true }), ttlMs);
    if (item.ttlTimer.unref) item.ttlTimer.unref();
  }
  backgroundProcesses.set(id, item);
}

export { backgroundProcesses };
