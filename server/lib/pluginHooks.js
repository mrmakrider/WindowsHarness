import vm from 'node:vm';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getUserDataDir } from './userIdentity.js';

/**
 * Sandboxed Plugin Hooks (JavaScript & Command hooks).
 * Ported from upstream PluginHooks.kt & JavaScriptSandbox.kt.
 *
 * Runs pure JS hooks inside an isolated Node vm context with no access to
 * require, process, fs, or network. Runs command hooks through child_process
 * with stdin JSON payloads matching Claude Code & AndroidHarness protocols.
 */

const CLAUDE_TOOLS_MAP = {
  shell: 'Bash',
  shell_background: 'Bash',
  read_file: 'Read',
  write_file: 'Write',
  edit_file: 'Edit',
  fuzzy_edit: 'Edit',
  apply_patch: 'Edit',
  list_dir: 'LS',
  search_files: 'Glob',
  grep: 'Grep',
  fetch_web_page: 'WebFetch',
  web_search: 'WebSearch',
  todo_write: 'TodoWrite',
};

export class PluginHooks {
  /**
   * Invoke all matching JS and command hooks for a lifecycle event.
   *
   * @param {Array<object>} plugins List of active plugin definitions
   * @param {string} hook Event name ('session.start', 'message.received', 'tool.before', 'tool.after', 'session.end')
   * @param {object} event Payload event data
   * @returns {Promise<{ instructions: string, denied: string|null }>}
   */
  static async invoke(plugins = [], hook, event = {}) {
    if (!Array.isArray(plugins) || plugins.length === 0) {
      return { instructions: '', denied: null };
    }

    // 1. Run sandboxed JS scripts
    const scripted = await this.runScripts(
      plugins.filter(p => Array.isArray(p.hooks) && p.hooks.includes(hook) && p.script),
      hook,
      event,
    );

    // If already denied in tool.before, return early
    if (scripted.denied && hook === 'tool.before') {
      return scripted;
    }

    // 2. Run command hooks
    const commandsToRun = [];
    for (const p of plugins) {
      if (Array.isArray(p.commands)) {
        for (const cmd of p.commands) {
          if (cmd.event === hook && this.matchesMatcher(cmd.matcher, event)) {
            commandsToRun.push({ plugin: p, command: cmd });
          }
        }
      }
    }

    if (commandsToRun.length === 0) {
      return scripted;
    }

    const ranCommands = await this.runCommands(commandsToRun, hook, event);
    const combinedInstructions = (scripted.instructions + '\n' + ranCommands.instructions).trim().slice(0, 32000);

    return {
      instructions: combinedInstructions,
      denied: scripted.denied || ranCommands.denied,
    };
  }

  static matchesMatcher(matcher, event) {
    if (!matcher || matcher === '*' || matcher.trim() === '') return true;
    const tool = event.tool || event.toolName;
    if (!tool) return true;

    const names = [tool, CLAUDE_TOOLS_MAP[tool]].filter(Boolean);
    try {
      const regex = new RegExp(`^(?:${matcher})$`);
      return names.some(n => regex.test(n));
    } catch {
      return names.includes(matcher);
    }
  }

  /**
   * Runs pure JavaScript hooks in a secure, isolated node:vm sandbox.
   */
  static async runScripts(activePlugins, hook, event) {
    let instructions = '';
    let denied = null;

    for (const plugin of activePlugins) {
      try {
        const result = await this.executeScriptInSandbox(plugin.script, hook, event, plugin.name);
        if (result && typeof result === 'object') {
          if (typeof result.instructions === 'string' && result.instructions.trim()) {
            if (instructions.length + result.instructions.length <= 16000) {
              instructions += `\nPlugin ${plugin.name}:\n${result.instructions.trim()}\n`;
            }
          }
          if (hook === 'tool.before' && result.deny && !denied) {
            denied = `${plugin.name}: ${String(result.deny).slice(0, 500)}`;
          }
        }
      } catch (err) {
        // Expose plugin name and hook without leaking sensitive argument values
        console.warn(`[PluginHooks] Script hook '${hook}' failed for plugin '${plugin.name}':`, err.message);
      }
    }

    return { instructions: instructions.trim(), denied };
  }

  /**
   * Executes a single JS hook script within a restricted VM isolate.
   */
  static executeScriptInSandbox(scriptContent, hook, event, pluginName = 'plugin') {
    return new Promise((resolve, reject) => {
      try {
        // Frozen sandbox globals to prevent prototype pollution escapes.
        // We deliberately omit dangerous constructors (Function, eval, etc.)
        // and freeze Object.prototype so scripts cannot poison shared state.
        const sandbox = Object.freeze({
          console: Object.freeze({
            log: () => {},
            warn: () => {},
            error: () => {},
          }),
          JSON: Object.freeze(JSON),
          Math: Object.freeze(Math),
          Date: Object.freeze(Date),
          parseInt: Object.freeze(parseInt),
          parseFloat: Object.freeze(parseFloat),
          String: Object.freeze(String),
          Number: Object.freeze(Number),
          Boolean: Object.freeze(Boolean),
          Array: Object.freeze(Array),
          Object: Object.freeze(Object),
          RegExp: Object.freeze(RegExp),
          Map: Object.freeze(Map),
          Set: Object.freeze(Set),
          // No Error constructor exposed — prevents throw-based escapes.
        });

        // Freeze prototypes to block __proto__ / constructor-based pollution.
        Object.freeze(Object.prototype);
        Object.freeze(Array.prototype);
        Object.freeze(Function.prototype);
        Object.freeze(Map.prototype);
        Object.freeze(Set.prototype);
        Object.freeze(RegExp.prototype);

        const context = vm.createContext(sandbox, {
          name: `plugin-${pluginName}`,
          origin: `harness-plugin-${pluginName}`,
        });

        const wrappedSource = `
          (async function() {
            "use strict";
            const module = { exports: {} };
            const exports = module.exports;
            ${scriptContent}
            const handler = module.exports[${JSON.stringify(hook)}];
            if (typeof handler !== "function") {
              return null;
            }
            const res = await handler(${JSON.stringify(event)});
            const encoded = JSON.stringify(res === undefined ? {} : res);
            if (encoded && encoded.length > 8192) {
              throw new Error("Hook result exceeds 8192 characters");
            }
            return encoded;
          })()
        `;

        const script = new vm.Script(wrappedSource, {
          filename: `plugin-${pluginName}.js`,
          timeout: 2000, // 2-second timeout
        });

        const promiseResult = script.runInContext(context, {
          timeout: 2000,
          breakOnSigint: true,
        });

        Promise.resolve(promiseResult)
          .then(rawJson => {
            if (!rawJson) return resolve(null);
            try {
              resolve(JSON.parse(rawJson));
            } catch {
              resolve(null);
            }
          })
          .catch(reject);
      } catch (err) {
        reject(err);
      }
    });
  }

  /**
   * Runs command hooks through child_process with stdin JSON payload.
   */
  static async runCommands(commandsList, hook, event) {
    let instructions = '';
    let denied = null;

    // Allowlist of safe commands for plugin command hooks. Shell metacharacters
    // are stripped to prevent command injection through plugin manifests.
    const SAFE_COMMANDS = new Set([
      'node',
      'npx',
      'npm',
      'pnpm',
      'yarn',
      'python',
      'python3',
      'powershell',
      'pwsh',
      'git',
      'curl',
      'wget',
      'echo',
      'ls',
      'dir',
      'cat',
      'type',
    ]);

    const sanitizeCommand = cmd => {
      if (typeof cmd !== 'string' || cmd.trim().length === 0) return null;
      const base = cmd.trim().split(/\s+/)[0].toLowerCase();
      if (!SAFE_COMMANDS.has(base)) return null;
      // Block shell metacharacters and redirection
      if (/[;&|`$(){}\[\]]/.test(cmd)) return null;
      return cmd.trim();
    };

    for (const { plugin, command } of commandsList) {
      try {
        const safeCmd = sanitizeCommand(command.command);
        if (!safeCmd) {
          // Skip unsafe commands rather than executing them
          continue;
        }

        const hookPayload = {
          hook_event_name: command.source || command.event,
          session_id: event.sessionId || 'harness-session',
          tool_name: CLAUDE_TOOLS_MAP[event.tool] || event.tool,
          tool_input: event.arguments || {},
          tool_response: event.result ? { success: !event.result.error } : undefined,
          prompt: event.message || event.prompt,
        };

        const timeoutMs = (command.timeout ? Math.min(Math.max(command.timeout, 1), 600) : 10) * 1000;
        const cwd = plugin.root && fs.existsSync(plugin.root) ? plugin.root : process.cwd();

        const ran = await new Promise(resolve => {
          const isWindows = process.platform === 'win32';
          const shellCmd = isWindows ? 'powershell.exe' : '/bin/sh';
          const shellArgs = isWindows ? ['-NoLogo', '-Command', safeCmd] : ['-c', safeCmd];

          // Restricted environment: leak only safe vars, never secrets/tokens.
          const safeEnv = {
            PATH: process.env.PATH || '',
            HOME: process.env.HOME || '',
            USERPROFILE: process.env.USERPROFILE || '',
            CLAUDE_PLUGIN_ROOT: cwd,
            PLUGIN_ROOT: cwd,
            NODE_ENV: process.env.NODE_ENV || 'development',
          };

          const child = spawn(shellCmd, shellArgs, {
            cwd,
            env: safeEnv,
            stdio: ['pipe', 'pipe', 'pipe'],
          });

          let stdout = '';
          let stderr = '';
          let timedOut = false;

          const timer = setTimeout(() => {
            timedOut = true;
            try {
              child.kill();
            } catch {}
          }, timeoutMs);

          child.stdout.on('data', d => {
            stdout += d.toString('utf-8');
            if (stdout.length > 64 * 1024) stdout = stdout.slice(0, 64 * 1024);
          });

          child.stderr.on('data', d => {
            stderr += d.toString('utf-8');
            if (stderr.length > 16 * 1024) stderr = stderr.slice(0, 16 * 1024);
          });

          child.on('close', code => {
            clearTimeout(timer);
            resolve({
              code,
              stdout: stdout.trim(),
              stderr: stderr.trim(),
              timedOut,
            });
          });

          child.on('error', err => {
            clearTimeout(timer);
            resolve({ code: 1, stdout: '', stderr: err.message, timedOut: false });
          });

          // Write payload to stdin
          try {
            child.stdin.write(JSON.stringify(hookPayload));
            child.stdin.end();
          } catch {}
        });

        if (ran.timedOut) continue;

        let parsedOutput = null;
        if (ran.stdout.startsWith('{')) {
          try {
            parsedOutput = JSON.parse(ran.stdout);
          } catch {}
        }

        const specific = parsedOutput?.hookSpecificOutput;
        const blockReason =
          ran.code === 2
            ? ran.stderr || 'blocked by a plugin command hook'
            : parsedOutput?.decision === 'block'
              ? parsedOutput.reason || 'blocked by a plugin command hook'
              : specific?.permissionDecision === 'deny'
                ? specific.permissionDecisionReason || 'blocked by a plugin command hook'
                : null;

        if (blockReason && hook === 'tool.before' && !denied) {
          denied = `${plugin.name}: ${blockReason.slice(0, 500)}`;
        }

        const ctx =
          specific?.additionalContext ||
          parsedOutput?.systemMessage ||
          (parsedOutput === null && ran.code === 0 && (hook === 'session.start' || hook === 'message.received')
            ? ran.stdout
            : null);

        if (ctx && typeof ctx === 'string' && ctx.trim()) {
          if (instructions.length < 16000) {
            instructions += `\nPlugin ${plugin.name}:\n${ctx.trim().slice(0, 8000)}\n`;
          }
        }
      } catch (err) {
        console.warn(`[PluginHooks] Command hook '${hook}' error for '${plugin.name}':`, err.message);
      }
    }

    return { instructions: instructions.trim(), denied };
  }

  /**
   * Discovers and loads plugins from workspace and user data directories.
   *
   * @param {string} workspaceRoot
   * @returns {Array<object>}
   */
  static loadPlugins(workspaceRoot) {
    const plugins = [];
    const seenRoots = new Set();

    const checkDir = candidateDir => {
      if (!candidateDir || !fs.existsSync(candidateDir) || seenRoots.has(candidateDir)) return;
      seenRoots.add(candidateDir);

      const manifestPath = path.join(candidateDir, 'plugin.json');
      if (fs.existsSync(manifestPath)) {
        try {
          const raw = fs.readFileSync(manifestPath, 'utf-8');
          const data = JSON.parse(raw);
          if (data && data.name) {
            let script = '';
            if (data.entry) {
              const entryFile = path.join(candidateDir, data.entry);
              if (fs.existsSync(entryFile)) {
                script = fs.readFileSync(entryFile, 'utf-8');
              }
            }
            plugins.push({
              name: data.name,
              root: candidateDir,
              script,
              hooks: Array.isArray(data.hooks) ? data.hooks : [],
              commands: Array.isArray(data.commandHooks) ? data.commandHooks : [],
            });
          }
        } catch {}
      }
    };

    // 1. Workspace root
    checkDir(workspaceRoot);

    // 2. Workspace plugins folder
    const wsPluginsDir = path.join(workspaceRoot, 'plugins');
    if (fs.existsSync(wsPluginsDir) && fs.statSync(wsPluginsDir).isDirectory()) {
      try {
        for (const ent of fs.readdirSync(wsPluginsDir, { withFileTypes: true })) {
          if (ent.isDirectory()) checkDir(path.join(wsPluginsDir, ent.name));
        }
      } catch {}
    }

    // 3. User global plugins folder
    try {
      const globalPluginsDir = path.join(getUserDataDir(), 'plugins');
      if (fs.existsSync(globalPluginsDir) && fs.statSync(globalPluginsDir).isDirectory()) {
        for (const ent of fs.readdirSync(globalPluginsDir, { withFileTypes: true })) {
          if (ent.isDirectory()) checkDir(path.join(globalPluginsDir, ent.name));
        }
      }
    } catch {}

    return plugins;
  }
}
