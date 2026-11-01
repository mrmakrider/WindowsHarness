import { spawn } from 'child_process';
import { EventEmitter } from 'events';
import fs from 'fs';

export class TerminalSession extends EventEmitter {
  constructor(cwd) {
    super();
    this.cwd = (cwd && fs.existsSync(cwd)) ? cwd : process.cwd();
    this.process = null;
    this.buffer = '';
    this.initProcess();
  }

  initProcess() {
    try {
      this.process = spawn('powershell.exe', ['-NoLogo', '-NoExit'], {
        cwd: this.cwd,
        env: { ...process.env, TERM: 'dumb' },
        stdio: ['pipe', 'pipe', 'pipe']
      });

      this.process.on('error', (err) => {
        console.error('Failed to spawn PowerShell session:', err.message);
        this.emit('error', err);
      });

      this.process.stdout.on('data', (data) => {
        const text = data.toString('utf-8');
        this.buffer += text;
        if (this.buffer.length > 50000) this.buffer = this.buffer.slice(-50000);
        this.emit('data', text);
      });

      this.process.stderr.on('data', (data) => {
        const text = data.toString('utf-8');
        this.buffer += text;
        if (this.buffer.length > 50000) this.buffer = this.buffer.slice(-50000);
        this.emit('data', text);
      });

      this.process.on('close', (code) => {
        this.emit('close', code);
      });
    } catch (err) {
      console.error('Failed to spawn PowerShell session:', err);
    }
  }

  write(input) {
    if (this.process && this.process.stdin.writable) {
      this.process.stdin.write(input);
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
    if (this.process) {
      try {
        this.process.kill();
      } catch (e) {}
      this.process = null;
    }
  }
}
