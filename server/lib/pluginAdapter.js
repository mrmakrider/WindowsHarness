import fs from 'fs';
import path from 'path';

/**
 * Universal Plugin and Skill Adapter.
 * Ported from upstream PluginFormats.kt, PluginModels.kt & PluginCommands.kt.
 *
 * Normalizes foreign plugin layouts (Claude Code, Codex, Cursor, Gemini CLI,
 * npm MCP packages, Antigravity skills, and editor rules) into a canonical
 * plugin.json bundle with generated skills, instructions, and MCP configs.
 */

const MANIFEST_DIRS = ['.claude-plugin', '.codex-plugin', '.cursor-plugin', '.agents-plugin'];
const CLAUDE_KEYS = new Set([
  'commands',
  'agents',
  'mcpServers',
  'outputStyles',
  'lspServers',
  'keywords',
  'license',
  'repository',
]);

const HOOK_EVENTS_MAP = {
  SessionStart: 'session.start',
  UserPromptSubmit: 'message.received',
  BeforeAgent: 'message.received',
  PreToolUse: 'tool.before',
  BeforeTool: 'tool.before',
  PostToolUse: 'tool.after',
  AfterTool: 'tool.after',
  Stop: 'session.end',
  SubagentStop: 'session.end',
  SessionEnd: 'session.end',
};

const ROOT_VARIABLES = new Set(['CLAUDE_PLUGIN_ROOT', 'extensionPath', 'PLUGIN_ROOT', 'pluginRoot']);

export function sanitizeName(raw, fallback = 'plugin') {
  if (!raw || typeof raw !== 'string') return fallback;
  const lastSegment = raw.split(/[/\\]/).pop() || '';
  const cleaned = lastSegment
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || fallback;
}

export function parseJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > 1024 * 1024) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch {
    return null;
  }
}

export function splitFrontmatter(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  if (!clean.startsWith('---')) return { frontmatter: '', body: clean };
  const rest = clean.slice(3);
  const closeIdx = rest.indexOf('\n---');
  if (closeIdx < 0) return { frontmatter: '', body: clean };
  const frontmatter = rest.slice(0, closeIdx).trim();
  const body = rest.slice(closeIdx + 4).replace(/^\r?\n/, '');
  return { frontmatter, body };
}

export function parseSimpleYaml(yamlText) {
  const res = {};
  if (!yamlText) return res;
  const lines = yamlText.split(/\r?\n/);
  let currentKey = null;
  let blockBuffer = [];

  for (const line of lines) {
    const trimmed = line.trim();
    // Skip comments and blank lines (outside block scalars)
    if (!trimmed || trimmed.startsWith('#')) {
      if (currentKey && blockBuffer.length > 0) {
        res[currentKey] = blockBuffer.join('\n').trimEnd();
        currentKey = null;
        blockBuffer = [];
      }
      continue;
    }

    // Block scalar indicator (| or >)
    if (currentKey && (/^\s{2,}|\t/.test(line) || trimmed === '')) {
      blockBuffer.push(line.replace(/^\s{2}/, ''));
      continue;
    }

    // Flush any pending block scalar
    if (currentKey && blockBuffer.length > 0) {
      res[currentKey] = blockBuffer.join('\n').trimEnd();
      currentKey = null;
      blockBuffer = [];
    }

    const match = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!match) continue;

    currentKey = match[1];
    let val = match[2].trim();

    if (val === '|' || val === '>') {
      blockBuffer = [];
      continue;
    }

    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    res[currentKey] = val;
    currentKey = null;
  }

  if (currentKey && blockBuffer.length > 0) {
    res[currentKey] = blockBuffer.join('\n').trimEnd();
  }

  return res;
}

export function convertMcpText(value) {
  if (typeof value !== 'string') return value;
  return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-[^}]*)?\}|\$([A-Z_][A-Z0-9_]*)/g, (match, g1, g2) => {
    const name = g1 || g2;
    if (ROOT_VARIABLES.has(name)) return '{plugin:root}';
    return `{env:${name}}`;
  });
}

export function convertMcpServer(server, onNote = () => {}) {
  if (!server || typeof server !== 'object') return null;
  const url = server.url || server.httpUrl || server.serverUrl;
  let command = server.command;
  let args = Array.isArray(server.args) ? [...server.args] : [];

  if (command && args.length === 0 && /\s/.test(command.trim())) {
    const words = command.trim().split(/\s+/);
    command = words[0];
    args = words.slice(1);
  }

  // Rewrite package execution managers to npx -y
  if (command === 'bunx') {
    command = 'npx';
    args = ['-y', ...args];
  } else if (command === 'bun' && args[0] === 'x') {
    command = 'npx';
    args = ['-y', ...args.slice(1)];
  } else if ((command === 'pnpm' || command === 'yarn') && args[0] === 'dlx') {
    command = 'npx';
    args = ['-y', ...args.slice(1)];
  }

  if (!url && !command) {
    onNote('Server has no command or URL and was skipped.');
    return null;
  }

  const result = {};
  if (url) {
    result.type = server.type === 'sse' || server.transport === 'sse' ? 'sse' : 'http';
    result.url = convertMcpText(url);
    if (server.headers && typeof server.headers === 'object') {
      result.headers = {};
      for (const [k, v] of Object.entries(server.headers)) {
        result.headers[k] = convertMcpText(String(v));
      }
    }
  } else {
    result.command = convertMcpText(command);
    if (args.length > 0) {
      result.args = args.map(a => convertMcpText(String(a)));
    }
  }

  if (server.env && typeof server.env === 'object') {
    result.env = {};
    for (const [k, v] of Object.entries(server.env)) {
      result.env[k] = convertMcpText(String(v));
    }
  }

  if (server.disabled === true) {
    result.enabled = false;
  }

  return result;
}

export function isNativePlugin(manifest) {
  if (!manifest || typeof manifest !== 'object') return false;
  for (const k of CLAUDE_KEYS) {
    if (k in manifest) return false;
  }
  const hasArraySkills = manifest.skills === undefined || Array.isArray(manifest.skills);
  const hasArrayHooks = manifest.hooks === undefined || Array.isArray(manifest.hooks);
  const recognizedParts = ['skills', 'instructions', 'mcp', 'hooks', 'agents', 'commandHooks'];
  return hasArraySkills && hasArrayHooks && recognizedParts.some(p => p in manifest);
}

export class PluginAdapter {
  static sanitizeName(raw, fallback = 'plugin') {
    return sanitizeName(raw, fallback);
  }

  static isNative(manifest) {
    return isNativePlugin(manifest);
  }

  static convertMcpServer(server, onNote) {
    return convertMcpServer(server, onNote);
  }

  /**
   * Unwraps archive envelopes (e.g. owner-repo-sha/ or package/) to find the actual root.
   */
  static locate(bundleDir, subdirectory = '') {
    if (!bundleDir || typeof bundleDir !== 'string') {
      throw new Error('bundleDir must be a non-empty string');
    }
    let current = path.resolve(bundleDir);

    // Guard against path traversal via '..' segments in bundleDir
    if (/(\.\.\/|\.\.\\)/.test(bundleDir)) {
      throw new Error(`bundleDir contains traversal segments: ${bundleDir}`);
    }

    function isRecognizable(dir) {
      return (
        fs.existsSync(path.join(dir, 'plugin.json')) ||
        fs.existsSync(path.join(dir, 'SKILL.md')) ||
        fs.existsSync(path.join(dir, 'package.json')) ||
        fs.existsSync(path.join(dir, 'gemini-extension.json')) ||
        MANIFEST_DIRS.some(d => fs.existsSync(path.join(dir, d)))
      );
    }

    for (let i = 0; i < 4; i++) {
      if (isRecognizable(current)) break;
      const entries = fs.readdirSync(current, { withFileTypes: true }).filter(e => e.isDirectory());
      if (entries.length === 1) {
        current = path.join(current, entries[0].name);
      } else {
        break;
      }
    }

    if (subdirectory && subdirectory.trim() && subdirectory.trim() !== '.') {
      const cleanSub = subdirectory.trim().replace(/\.\./g, '');
      const sub = path.join(current, cleanSub);
      if (fs.existsSync(sub) && fs.statSync(sub).isDirectory()) {
        current = sub;
      }
    }

    return current;
  }

  /**
   * Adapts any supported bundle layout into a canonical Windows Harness plugin.json bundle.
   *
   * @param {string} bundleDir
   * @param {object} [options={}]
   * @returns {{ root: string, manifest: object, format: string }}
   */
  static adapt(bundleDir, options = {}) {
    const root = this.locate(bundleDir, options.subdirectory || '');
    const fallbackName = options.name || path.basename(root) || 'plugin';

    const plan = {
      name: options.name || '',
      version: '',
      description: '',
      author: '',
      homepage: '',
      format: '',
      skills: new Set(),
      instructions: [],
      mcp: {},
      agents: {},
      commandHooks: [],
      notes: [],
      hooks: null,
      entry: null,
      takenSkills: new Set(),
    };

    const generatedDir = path.join(root, '.harness');

    const meta = doc => {
      if (!doc || typeof doc !== 'object') return;
      if (!plan.name && doc.name) plan.name = doc.name;
      if (!plan.version && doc.version) plan.version = doc.version;
      if (!plan.description && doc.description) plan.description = doc.description;
      if (!plan.author) {
        plan.author = typeof doc.author === 'string' ? doc.author : doc.author?.name || '';
      }
      if (!plan.homepage) {
        plan.homepage =
          doc.homepage || doc.repository?.url || (typeof doc.repository === 'string' ? doc.repository : '');
      }
    };

    const addSkills = dirPath => {
      const full = path.join(root, dirPath);
      if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) return;

      const singleSkill = path.join(full, 'SKILL.md');
      if (fs.existsSync(singleSkill)) {
        const rel = path.relative(root, full).replace(/\\/g, '/');
        plan.skills.add(rel || '.');
        return;
      }

      // Check subdirectories
      const entries = fs.readdirSync(full, { withFileTypes: true });
      for (const ent of entries) {
        if (ent.isDirectory() && fs.existsSync(path.join(full, ent.name, 'SKILL.md'))) {
          const rel = path.relative(root, path.join(full, ent.name)).replace(/\\/g, '/');
          plan.skills.add(rel);
        }
      }
    };

    const addCommands = dirPath => {
      const full = path.join(root, dirPath);
      if (!fs.existsSync(full)) return;

      const cmdFiles = [];
      if (fs.statSync(full).isFile()) {
        cmdFiles.push(full);
      } else {
        const scanDir = d => {
          for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
            const p = path.join(d, ent.name);
            if (ent.isDirectory()) scanDir(p);
            else if (ent.isFile() && (ent.name.endsWith('.md') || ent.name.endsWith('.toml'))) {
              cmdFiles.push(p);
            }
          }
        };
        scanDir(full);
      }

      const commandsOutDir = path.join(generatedDir, 'commands');
      for (const file of cmdFiles.slice(0, 100)) {
        const baseName = path.basename(file, path.extname(file));
        let skillName = sanitizeName(baseName, 'command');
        if (plan.takenSkills.has(skillName)) skillName = `${skillName}-command`;
        if (plan.takenSkills.has(skillName)) continue;

        const raw = fs.readFileSync(file, 'utf-8');
        const { frontmatter, body } = splitFrontmatter(raw);
        if (!body.trim()) continue;

        const fields = parseSimpleYaml(frontmatter);
        const desc = fields.description || `The /${skillName} command.`;
        const targetDir = path.join(commandsOutDir, skillName);
        fs.mkdirSync(targetDir, { recursive: true });

        const preamble =
          `---\nname: ${skillName}\ndescription: "${desc.replace(/"/g, "'")}"\ncategory: "commands"\n---\n\n` +
          `This skill is the /${skillName} command. When the user runs it, treat text after the command as $ARGUMENTS ` +
          `(also {{args}}, with $1, $2 for positional arguments). Lines starting with ! name shell commands to run; ` +
          `@path names files to inspect.\n\n`;

        fs.writeFileSync(path.join(targetDir, 'SKILL.md'), preamble + body.trim() + '\n', 'utf-8');
        plan.takenSkills.add(skillName);
      }

      if (fs.existsSync(commandsOutDir)) {
        const rel = path.relative(root, commandsOutDir).replace(/\\/g, '/');
        plan.skills.add(rel);
      }
    };

    const addAgents = dirPath => {
      const full = path.join(root, dirPath);
      if (!fs.existsSync(full)) return;
      const agentFiles = [];
      if (fs.statSync(full).isFile()) {
        agentFiles.push(full);
      } else {
        for (const ent of fs.readdirSync(full, { withFileTypes: true })) {
          if (ent.isFile() && ent.name.endsWith('.md')) {
            agentFiles.push(path.join(full, ent.name));
          }
        }
      }

      const agentsOutDir = path.join(generatedDir, 'agents');
      for (const file of agentFiles.slice(0, 50)) {
        const raw = fs.readFileSync(file, 'utf-8');
        const { frontmatter, body } = splitFrontmatter(raw);
        if (!body.trim()) continue;

        const fields = parseSimpleYaml(frontmatter);
        const agentName = (fields.name || path.basename(file, '.md')).replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 48);

        if (!agentName || plan.agents[agentName]) continue;

        fs.mkdirSync(agentsOutDir, { recursive: true });
        const targetFile = path.join(agentsOutDir, `${agentName}.md`);
        fs.writeFileSync(targetFile, body.trim() + '\n', 'utf-8');

        const relPath = path.relative(root, targetFile).replace(/\\/g, '/');
        plan.agents[agentName] = {
          description: fields.description || '',
          instructions: [relPath],
        };
      }
    };

    const addHooks = doc => {
      if (!doc || typeof doc !== 'object') return;
      const hooksObj = doc.hooks || doc;
      for (const [evt, groups] of Object.entries(hooksObj)) {
        const mapped = HOOK_EVENTS_MAP[evt];
        if (!mapped) continue;
        if (Array.isArray(groups)) {
          for (const grp of groups) {
            const matcher = grp.matcher || '';
            const subHooks = Array.isArray(grp.hooks) ? grp.hooks : [];
            for (const h of subHooks) {
              if (h.command && (h.type === undefined || h.type === 'command')) {
                plan.commandHooks.push({
                  event: mapped,
                  source: evt,
                  command: h.command,
                  matcher: matcher || undefined,
                  timeout: h.timeout || undefined,
                });
              }
            }
          }
        }
      }
    };

    const addMcpServers = serversObj => {
      if (!serversObj || typeof serversObj !== 'object') return;
      const entries = serversObj.mcpServers || serversObj.servers || serversObj;
      for (const [key, rawSrv] of Object.entries(entries)) {
        const converted = convertMcpServer(rawSrv, note => plan.notes.push(`${key}: ${note}`));
        if (converted) {
          const srvId = sanitizeName(key, 'server');
          plan.mcp[srvId] = converted;
        }
      }
    };

    const addRules = files => {
      const valid = files.filter(f => fs.existsSync(f) && fs.statSync(f).isFile());
      if (valid.length === 0) return;

      let totalBytes = 0;
      const texts = [];
      for (const f of valid) {
        const content = fs.readFileSync(f, 'utf-8');
        totalBytes += Buffer.byteLength(content, 'utf-8');
        texts.push({ file: f, content });
      }

      if (totalBytes <= 16000) {
        for (const item of texts) {
          const rel = path.relative(root, item.file).replace(/\\/g, '/');
          plan.instructions.push(rel);
        }
      } else {
        const skillName = sanitizeName(`${plan.name || path.basename(root)}-rules`, 'rules');
        const rulesSkillDir = path.join(generatedDir, 'rules', skillName);
        fs.mkdirSync(rulesSkillDir, { recursive: true });

        const body = texts
          .map(t => `## ${path.relative(root, t.file).replace(/\\/g, '/')}\n\n${t.content.trim()}`)
          .join('\n\n');

        const preamble = `---\nname: ${skillName}\ndescription: "Project rules and conventions from ${texts.map(t => path.basename(t.file)).join(', ')}"\ncategory: "rules"\n---\n\n`;

        fs.writeFileSync(path.join(rulesSkillDir, 'SKILL.md'), preamble + body + '\n', 'utf-8');
        plan.skills.add(path.relative(root, path.join(generatedDir, 'rules')).replace(/\\/g, '/'));
      }
    };

    // 1. Check for native Windows Harness / AndroidHarness manifest
    const nativeFile = path.join(root, 'plugin.json');
    const nativeParsed = parseJsonSafe(nativeFile);
    if (nativeParsed && isNativePlugin(nativeParsed)) {
      plan.format = 'WindowsHarness';
      meta(nativeParsed);
      if (Array.isArray(nativeParsed.skills)) {
        nativeParsed.skills.forEach(s => plan.skills.add(s));
      }
      if (Array.isArray(nativeParsed.instructions)) {
        plan.instructions.push(...nativeParsed.instructions);
      }
      if (nativeParsed.mcp && typeof nativeParsed.mcp === 'object') {
        Object.assign(plan.mcp, nativeParsed.mcp);
      }
      if (nativeParsed.agents && typeof nativeParsed.agents === 'object') {
        Object.assign(plan.agents, nativeParsed.agents);
      }
      if (Array.isArray(nativeParsed.commandHooks)) {
        plan.commandHooks.push(...nativeParsed.commandHooks);
      }
      if (Array.isArray(nativeParsed.hooks)) {
        plan.hooks = nativeParsed.hooks;
        plan.entry = nativeParsed.entry || null;
      }
    } else {
      // 2. Check Claude / Codex / Cursor manifests
      let claudeFound = null;
      for (const d of MANIFEST_DIRS) {
        const p = path.join(root, d, 'plugin.json');
        const parsed = parseJsonSafe(p);
        if (parsed) {
          claudeFound = { where: d, manifest: parsed };
          break;
        }
      }
      if (!claudeFound && nativeParsed) {
        claudeFound = { where: 'plugin.json', manifest: nativeParsed };
      }

      if (claudeFound) {
        plan.format =
          claudeFound.where === '.cursor-plugin'
            ? 'Cursor plugin'
            : claudeFound.where === '.codex-plugin'
              ? 'Codex plugin'
              : 'Claude Code plugin';

        meta(claudeFound.manifest);
        if (claudeFound.manifest.skills) {
          const list = Array.isArray(claudeFound.manifest.skills)
            ? claudeFound.manifest.skills
            : [claudeFound.manifest.skills];
          list.forEach(addSkills);
        }
        if (claudeFound.manifest.commands) {
          const list = Array.isArray(claudeFound.manifest.commands)
            ? claudeFound.manifest.commands
            : [claudeFound.manifest.commands];
          list.forEach(addCommands);
        }
        if (claudeFound.manifest.agents) {
          const list = Array.isArray(claudeFound.manifest.agents)
            ? claudeFound.manifest.agents
            : [claudeFound.manifest.agents];
          list.forEach(addAgents);
        }
        if (claudeFound.manifest.mcpServers) {
          addMcpServers(claudeFound.manifest.mcpServers);
        }
        if (claudeFound.manifest.hooks) {
          addHooks(claudeFound.manifest.hooks);
        }
      }

      // 3. Check Gemini CLI extensions
      const geminiFile = path.join(root, 'gemini-extension.json');
      const geminiParsed = parseJsonSafe(geminiFile);
      if (geminiParsed) {
        plan.format = 'Gemini CLI extension';
        meta(geminiParsed);
        if (geminiParsed.mcpServers) addMcpServers(geminiParsed.mcpServers);
        const contextFiles = Array.isArray(geminiParsed.contextFileName)
          ? geminiParsed.contextFileName
          : [geminiParsed.contextFileName || 'GEMINI.md'];
        addRules(contextFiles.map(f => path.join(root, f)));
        if (fs.existsSync(path.join(root, 'commands'))) addCommands('commands');
      }

      // 4. Conventional folders fallback
      if (fs.existsSync(path.join(root, 'skills'))) addSkills('skills');
      if (fs.existsSync(path.join(root, 'commands'))) addCommands('commands');
      if (fs.existsSync(path.join(root, 'agents'))) addAgents('agents');
      if (fs.existsSync(path.join(root, '.mcp.json'))) addMcpServers(parseJsonSafe(path.join(root, '.mcp.json')));
      if (fs.existsSync(path.join(root, 'hooks', 'hooks.json'))) {
        addHooks(parseJsonSafe(path.join(root, 'hooks', 'hooks.json')));
      }

      // 5. Generic directory walk for SKILL.md and rule files
      if (plan.skills.size === 0 && Object.keys(plan.mcp).length === 0) {
        const findSkills = d => {
          for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
            if (ent.name === 'node_modules' || ent.name === '.git') continue;
            const full = path.join(d, ent.name);
            if (ent.isDirectory()) {
              if (fs.existsSync(path.join(full, 'SKILL.md'))) {
                plan.skills.add(path.relative(root, full).replace(/\\/g, '/'));
              } else {
                findSkills(full);
              }
            }
          }
        };
        try {
          findSkills(root);
        } catch {}

        // Check for npm MCP packages (package.json with @modelcontextprotocol/sdk or mcp keywords)
        const pkg = parseJsonSafe(path.join(root, 'package.json'));
        if (pkg && pkg.name && pkg.bin) {
          const deps = { ...pkg.dependencies, ...pkg.devDependencies };
          const keywords = Array.isArray(pkg.keywords) ? pkg.keywords.map(k => String(k).toLowerCase()) : [];
          const isMcp =
            '@modelcontextprotocol/sdk' in deps ||
            keywords.some(k => k.includes('mcp') || k.includes('modelcontextprotocol')) ||
            /mcp/i.test(pkg.name);

          if (isMcp) {
            plan.format = 'npm MCP server';
            meta(pkg);
            const serverId = sanitizeName(pkg.name, 'server');
            const version = pkg.version ? `@${pkg.version}` : '';
            plan.mcp[serverId] = {
              command: 'npx',
              args: ['-y', `${pkg.name}${version}`],
            };
          }
        }

        // Rules files
        const ruleCandidates = [
          'AGENTS.md',
          'CLAUDE.md',
          'GEMINI.md',
          '.cursorrules',
          '.windsurfrules',
          '.clinerules',
          path.join('.github', 'copilot-instructions.md'),
        ].map(f => path.join(root, f));
        addRules(ruleCandidates);
      }
    }

    const isEmpty =
      plan.skills.size === 0 &&
      plan.instructions.length === 0 &&
      Object.keys(plan.mcp).length === 0 &&
      Object.keys(plan.agents).length === 0 &&
      plan.commandHooks.length === 0 &&
      !plan.hooks;

    if (isEmpty) {
      throw new Error('No skills, commands, agents, rules, hooks or MCP servers were found in this bundle.');
    }

    const pluginName = sanitizeName(plan.name || fallbackName, sanitizeName(fallbackName));
    const normalizedManifest = {
      name: pluginName,
      version: plan.version || '0.0.0',
      description: plan.description || '',
      format: plan.format || 'WindowsHarness',
    };

    if (plan.author) normalizedManifest.author = plan.author;
    if (plan.homepage) normalizedManifest.homepage = plan.homepage;
    if (plan.skills.size > 0) normalizedManifest.skills = Array.from(plan.skills);
    if (plan.instructions.length > 0) normalizedManifest.instructions = Array.from(new Set(plan.instructions));
    if (Object.keys(plan.mcp).length > 0) normalizedManifest.mcp = plan.mcp;
    if (Object.keys(plan.agents).length > 0) normalizedManifest.agents = plan.agents;
    if (plan.commandHooks.length > 0) normalizedManifest.commandHooks = plan.commandHooks;
    if (plan.hooks) {
      normalizedManifest.hooks = plan.hooks;
      if (plan.entry) normalizedManifest.entry = plan.entry;
    }
    if (plan.notes.length > 0) normalizedManifest.notes = Array.from(new Set(plan.notes));

    // Preserve original plugin.json if it was foreign
    const targetFile = path.join(root, 'plugin.json');
    if (fs.existsSync(targetFile) && plan.format !== 'WindowsHarness') {
      let originalBackup = path.join(root, 'plugin.original.json');
      let counter = 1;
      while (fs.existsSync(originalBackup)) {
        originalBackup = path.join(root, `plugin.original.${counter++}.json`);
      }
      try {
        fs.renameSync(targetFile, originalBackup);
      } catch {}
    }

    fs.writeFileSync(targetFile, JSON.stringify(normalizedManifest, null, 2), 'utf-8');

    return {
      root,
      manifest: normalizedManifest,
      format: plan.format || 'WindowsHarness',
    };
  }
}
