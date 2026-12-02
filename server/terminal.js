/* eslint-disable no-console */
import { spawn } from 'child_process';
import { EventEmitter } from 'events';
import fs from 'fs';

// Try loading node-pty dynamically for native Windows ConPTY support.
// In headless / non-interactive contexts (CI, detached services) node-pty's
// ConPTY helper agent can fail to AttachConsole, which wedges the Node event
// loop. Honor HARNESS_TERMINAL_BACKEND=pipe to force the standard child_process
// pipe backend and avoid that path entirely.
const HARNESS_TERMINAL_BACKEND = (process.env.HARNESS_TERMINAL_BACKEND || '').toLowerCase();

let ptyModule = null;
if (HARNESS_TERMINAL_BACKEND !== 'pipe') {
  try {
    const mod = await import('node-pty');
    ptyModule = mod.default || mod;
  } catch {
    // Graceful fallback to standard child_process when native addon is unavailable
  }
}

export class TerminalSession extends EventEmitter {
  constructor(cwd, options = {}) {
    super();
    this.cwd = cwd && fs.existsSync(cwd) ? cwd : process.cwd();
    this.cols = options.cols || 80;
    this.rows = options.rows || 24;
    this.ptyProcess = null;
    this.fallbackProcess = null;
    this.isPty = false;
    this.buffer = '';
    this.initProcess();
  }

  initProcess() {
    // 1. Try native ConPTY via node-pty
    if (ptyModule && typeof ptyModule.spawn === 'function') {
      try {
        this.ptyProcess = ptyModule.spawn('powershell.exe', ['-NoLogo'], {
          name: 'xterm-256color',
          cols: this.cols,
          rows: this.rows,
          cwd: this.cwd,
          env: {
            ...process.env,
            TERM: 'xterm-256color',
            COLORTERM: 'truecolor',
            HARNESS_TERMINAL: 'interactive',
          },
        });
        this.isPty = true;

        this.ptyProcess.onData(data => {
          this.buffer += data;
          if (this.buffer.length > 50000) this.buffer = this.buffer.slice(-50000);
          this.emit('data', data);
        });

        this.ptyProcess.onExit(({ exitCode }) => {
          this.emit('close', exitCode);
        });
        return;
      } catch (err) {
        console.warn('ConPTY node-pty spawn failed, falling back to standard pipe:', err.message);
      }
    }

    // 2. Standard pipe fallback
    try {
      this.isPty = false;
      this.fallbackProcess = spawn('powershell.exe', ['-NoLogo', '-NoExit'], {
        cwd: this.cwd,
        env: { ...process.env, TERM: 'dumb' },
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      this.fallbackProcess.on('error', err => {
        console.error('Failed to spawn PowerShell session:', err.message);
        this.emit('error', err);
      });

      this.fallbackProcess.stdout.on('data', data => {
        const text = data.toString('utf-8');
        this.buffer += text;
        if (this.buffer.length > 50000) this.buffer = this.buffer.slice(-50000);
        this.emit('data', text);
      });

      this.fallbackProcess.stderr.on('data', data => {
        const text = data.toString('utf-8');
        this.buffer += text;
        if (this.buffer.length > 50000) this.buffer = this.buffer.slice(-50000);
        this.emit('data', text);
      });

      this.fallbackProcess.on('close', code => {
        this.emit('close', code);
      });
    } catch (err) {
      console.error('Failed to spawn fallback PowerShell session:', err);
    }
  }

  write(input) {
    if (this.isPty && this.ptyProcess) {
      try {
        this.ptyProcess.write(input);
      } catch {
        /* ignore write errors after exit */
      }
    } else if (this.fallbackProcess && this.fallbackProcess.stdin?.writable) {
      this.fallbackProcess.stdin.write(input);
    }
  }

  resize(cols, rows) {
    if (!cols || !rows || cols < 2 || rows < 1) return;
    this.cols = cols;
    this.rows = rows;
    if (this.isPty && this.ptyProcess) {
      try {
        this.ptyProcess.resize(cols, rows);
      } catch {
        /* ignore resize errors */
      }
    }
  }

  resizeCwd(newCwd) {
    this.cwd = newCwd;
    this.write(`Set-Location "${newCwd}"\r\n`);
  }

  getHistory() {
    return this.buffer;
  }

  destroy() {
    if (this.ptyProcess) {
      try {
        this.ptyProcess.kill();
      } catch {}
      this.ptyProcess = null;
    }
    if (this.fallbackProcess) {
      try {
        this.fallbackProcess.kill();
      } catch {}
      this.fallbackProcess = null;
    }
  }
}
