import fs from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');

export class SkillsManager {
  constructor(workspaceRoot) {
    this.workspaceRoot = workspaceRoot || ROOT_DIR;
    this.builtinSkills = new Map();
    this.cachedSkills = null;
    this.lastScanTime = 0;
    this.cacheTTL = 3000;
    this.loadBuiltinSkills();
  }

  setWorkspace(newRoot) {
    if (this.workspaceRoot !== newRoot) {
      this.workspaceRoot = newRoot;
      this.cachedSkills = null;
    }
  }

  loadBuiltinSkills() {
    const builtin = [
      {
        id: 'tdd-workflow',
        name: 'Test-Driven Development (TDD)',
        category: 'Testing & Quality',
        icon: '🧪',
        description:
          'Enforces rigorous test-first development: detect test suite, write failing tests, implement minimal code, and verify all tests pass.',
        author: 'Windows Harness Core',
        version: '1.2.0',
        tags: ['tdd', 'tests', 'jest', 'pytest', 'unit-tests', 'verification'],
        promptTemplate: `You are executing the Test-Driven Development (TDD) skill.
1. INVENTORY: Inspect existing test suites (e.g. package.json scripts, tests/, pytest, etc.) using list_dir and search_files.
2. SPECIFY: Write clean, focused unit/integration tests that describe the expected feature behavior or bug fix BEFORE touching production code.
3. RED: Run the test suite using run_tests or shell. Confirm that the new tests fail for the expected reason.
4. GREEN: Implement the minimal, robust production code required to satisfy the tests.
5. REFACTOR & VERIFY: Run the tests again to ensure 100% pass rate with zero regressions.`,
      },
      {
        id: 'security-audit',
        name: 'Deep Security & Vulnerability Audit',
        category: 'Security',
        icon: '🛡️',
        description:
          'Audits dependencies for CVEs, scans source code for hardcoded secrets/API keys, and detects injection or privilege escalation risks.',
        author: 'Windows Harness Core',
        version: '1.1.0',
        tags: ['security', 'cve', 'audit', 'secrets', 'sanitize', 'injection'],
        promptTemplate: `You are executing the Deep Security & Vulnerability Audit skill.
1. SECRET SCAN: Use secret_scan to detect leaked tokens, private keys, or API credentials.
2. DEPENDENCY CHECK: Run security auditors via shell (e.g. 'npm audit', 'pip audit', 'cargo audit', or 'dotnet list package --vulnerable').
3. CODE AUDIT: Search for unsafe patterns (eval, child_process injection, prototype pollution, path traversal, hardcoded passwords).
4. REMEDIATION: Formulate a prioritized remediation plan and surgically patch vulnerable dependencies or insecure code.`,
      },
      {
        id: 'performance-profiler',
        name: 'Performance & Optimization Profiler',
        category: 'Optimization',
        icon: '⚡',
        description:
          'Analyzes algorithmic bottlenecks, excessive memory usage, unindexed database queries, and bundle bloat.',
        author: 'Windows Harness Core',
        version: '1.0.0',
        tags: ['performance', 'memory', 'speed', 'optimization', 'profiling'],
        promptTemplate: `You are executing the Performance & Optimization Profiler skill.
1. PROFILING: Identify computational hotspots, nested O(N^2) loops, redundant network calls, and unnecessary re-renders.
2. MEMORY & ASSETS: Check file sizes, memory leaks, unclosed streams, and bundle dependencies.
3. OPTIMIZE: Apply performance enhancements (memoization, indexing, streaming, async batching, lazy loading).
4. BENCHMARK: Verify that performance has improved without breaking functionality.`,
      },
      {
        id: 'code-refactoring',
        name: 'Clean Code & Architectural Refactoring',
        category: 'Architecture',
        icon: '💎',
        description:
          'Transforms messy code into clean, modular, maintainable architecture following SOLID, DRY, and design pattern best practices.',
        author: 'Windows Harness Core',
        version: '1.1.0',
        tags: ['refactor', 'solid', 'clean-code', 'design-patterns', 'modular'],
        promptTemplate: `You are executing the Clean Code & Architectural Refactoring skill.
1. CODE SMELL ANALYSIS: Inspect the codebase using repomap, grep, and read_file. Identify long methods, god objects, duplication, and tight coupling.
2. REFACTORING STRATEGY: Propose modularization, separation of concerns, and clean interface boundaries.
3. INCREMENTAL REFACTOR: Apply changes using edit_file and fuzzy_edit in safe, verified steps.
4. REGRESSION VERIFICATION: Run tests after each step to guarantee zero behavioral regressions.`,
      },
      {
        id: 'web-researcher',
        name: 'Deep Web Research & Doc Synthesizer',
        category: 'Research',
        icon: '🌐',
        description:
          'Performs multi-turn web searches, extracts primary documentation and GitHub repos, and produces a structured technical briefing.',
        author: 'Windows Harness Core',
        version: '1.2.0',
        tags: ['research', 'web_search', 'documentation', 'synthesis', 'sources'],
        promptTemplate: `You are executing the Deep Web Research & Doc Synthesizer skill.
1. MULTI-QUERY SEARCH: Formulate diverse, precise search queries using web_search.
2. DEEP FETCH: Fetch official documentation pages and GitHub READMEs using fetch_web_page.
3. FACT EXTRACTION: Cross-verify technical specs, API signatures, and version compatibility.
4. SYNTHESIS: Present an authoritative technical synthesis with markdown tables, code examples, and cited source URLs.`,
      },
      {
        id: 'windows-automation',
        name: 'Native Windows & PowerShell Automation',
        category: 'Windows Core',
        icon: '🪟',
        description:
          'Automates Windows administration: PowerShell 7/5 scripting, Registry inspection, Windows Services, Task Scheduler, and environment paths.',
        author: 'Windows Harness Core',
        version: '1.1.0',
        tags: ['windows', 'powershell', 'registry', 'services', 'automation', 'cli'],
        promptTemplate: `You are executing the Native Windows & PowerShell Automation skill.
1. POWERSHELL MASTERY: Use Windows PowerShell idioms (cmdlets, pipeline, error handling with $ErrorActionPreference, try/catch).
2. SYSTEM TELEMETRY: Query services (Get-Service), processes (Get-Process), environment variables (Get-ChildItem Env:), or disks using shell.
3. AUTOMATION SCRIPTS: Author idempotent PowerShell scripts (.ps1) or batch files (.bat) with clear logging and exit codes.
4. VERIFICATION: Test execution in native Windows environment and verify expected state.`,
      },
      {
        id: 'api-craft',
        name: 'API Designer & Contract Tester',
        category: 'Backend',
        icon: '🔌',
        description:
          'Designs modern RESTful, GraphQL, and WebSocket APIs with OpenAPI 3.1 specifications, validation, and automated contract testing.',
        author: 'Windows Harness Core',
        version: '1.0.0',
        tags: ['api', 'rest', 'openapi', 'swagger', 'contract-test', 'http'],
        promptTemplate: `You are executing the API Designer & Contract Tester skill.
1. CONTRACT DESIGN: Specify clean REST endpoints with proper HTTP verbs, status codes, request bodies, and error formats.
2. VALIDATION: Implement input validation, schema enforcement, and rate-limiting.
3. TEST EXECUTION: Use http_request and shell to execute automated API contract tests.
4. DOCUMENTATION: Provide complete OpenAPI / curl examples for every endpoint.`,
      },
      {
        id: 'git-power',
        name: 'Git Power Workflow & PR Assistant',
        category: 'Version Control',
        icon: '🌿',
        description:
          'Automates professional Git workflows: conventional commits, branch management, merge conflict resolution, and PR changelogs.',
        author: 'Windows Harness Core',
        version: '1.2.0',
        tags: ['git', 'version-control', 'branches', 'commit', 'diff', 'github'],
        promptTemplate: `You are executing the Git Power Workflow & PR Assistant skill.
1. STATUS & AUDIT: Inspect git status, branches, and diff using git_status and git_diff.
2. CLEAN BRANCHING: Ensure work is performed on a descriptive feature/fix branch.
3. CONVENTIONAL COMMITS: Craft atomic commits adhering to conventional commit specs (feat, fix, refactor, chore, docs, test).
4. CHANGELOG & SUMMARY: Generate a polished markdown changelog detailing modified components and test coverage.`,
      },
    ];

    for (const skill of builtin) {
      this.builtinSkills.set(skill.id, skill);
    }
  }

  _discoverFromDir(baseDir, source, foundMap) {
    if (!baseDir || !fs.existsSync(baseDir)) return;
    try {
      const entries = fs.readdirSync(baseDir, { withFileTypes: true });
      for (const ent of entries) {
        const fullPath = path.join(baseDir, ent.name);
        if (ent.isDirectory()) {
          // Check for SKILL.md or skill.md inside directory
          const skillMd = path.join(fullPath, 'SKILL.md');
          const lowerSkillMd = path.join(fullPath, 'skill.md');
          const targetMd = fs.existsSync(skillMd) ? skillMd : fs.existsSync(lowerSkillMd) ? lowerSkillMd : null;
          if (targetMd) {
            try {
              const raw = fs.readFileSync(targetMd, 'utf-8');
              const skill = this.parseSkillMarkdown(raw, ent.name, targetMd);
              skill.source = source;
              skill.origin = source === 'workspace' ? 'WORKSPACE' : source === 'custom' ? 'CUSTOM' : 'GLOBAL';
              skill.isCustom = true;
              if (!foundMap.has(skill.id) || source === 'workspace') {
                foundMap.set(skill.id, skill);
              }
            } catch (e) {}
          }
        } else if (ent.isFile()) {
          if (ent.name.endsWith('.json')) {
            try {
              const raw = fs.readFileSync(fullPath, 'utf-8');
              const data = JSON.parse(raw);
              if (data.id && data.name) {
                const skill = {
                  ...data,
                  isCustom: true,
                  source,
                  origin: source === 'workspace' ? 'WORKSPACE' : source === 'custom' ? 'CUSTOM' : 'GLOBAL',
                  filePath: fullPath,
                };
                if (!foundMap.has(skill.id) || source === 'workspace') {
                  foundMap.set(skill.id, skill);
                }
              }
            } catch (e) {}
          } else if (ent.name.endsWith('.md') && !ent.name.toUpperCase().includes('README')) {
            try {
              const raw = fs.readFileSync(fullPath, 'utf-8');
              const skill = this.parseSkillMarkdown(raw, ent.name.replace(/\.md$/, ''), fullPath);
              skill.source = source;
              skill.origin = source === 'workspace' ? 'WORKSPACE' : source === 'custom' ? 'CUSTOM' : 'GLOBAL';
              skill.isCustom = true;
              if (!foundMap.has(skill.id) || source === 'workspace') {
                foundMap.set(skill.id, skill);
              }
            } catch (e) {}
          }
        }
      }
    } catch (e) {}
  }

  // Get all skills (builtin + workspace custom skills + global agent skills)
  getAllSkills() {
    if (this.cachedSkills && Date.now() - this.lastScanTime < this.cacheTTL) {
      return this.cachedSkills;
    }

    const foundMap = new Map();

    // 1. Built-in Core Skills
    for (const [id, skill] of this.builtinSkills) {
      foundMap.set(id, {
        ...skill,
        origin: 'BUILT-IN',
        source: 'builtin',
        isCustom: false,
      });
    }

    // 2. Global Harness User Skills (.harness-data/skills)
    this._discoverFromDir(path.join(ROOT_DIR, '.harness-data', 'skills'), 'custom', foundMap);

    // 3. User Profile Skills (~/.gemini, ~/.agents, ~/.claude)
    const userHome = os.homedir();
    if (userHome) {
      this._discoverFromDir(path.join(userHome, '.gemini', 'config', 'skills'), 'global', foundMap);
      const pluginsDir = path.join(userHome, '.gemini', 'config', 'plugins');
      if (fs.existsSync(pluginsDir)) {
        try {
          const plugins = fs.readdirSync(pluginsDir);
          for (const p of plugins) {
            this._discoverFromDir(path.join(pluginsDir, p, 'skills'), 'global', foundMap);
          }
        } catch (e) {}
      }
      this._discoverFromDir(path.join(userHome, '.agents', 'skills'), 'global', foundMap);
      this._discoverFromDir(path.join(userHome, '.claude', 'skills'), 'global', foundMap);
    }

    // 4. Workspace Custom Skills (Highest Priority - overrides global duplicate IDs)
    if (this.workspaceRoot) {
      this._discoverFromDir(path.join(this.workspaceRoot, '.agents', 'skills'), 'workspace', foundMap);
      this._discoverFromDir(path.join(this.workspaceRoot, '.harness', 'skills'), 'workspace', foundMap);
      this._discoverFromDir(path.join(this.workspaceRoot, 'skills'), 'workspace', foundMap);
      this._discoverFromDir(path.join(this.workspaceRoot, '.claude', 'skills'), 'workspace', foundMap);
    }

    const result = Array.from(foundMap.values());
    this.cachedSkills = result;
    this.lastScanTime = Date.now();
    return result;
  }

  listSkills() {
    return this.getAllSkills();
  }

  getSkill(skillId) {
    if (!skillId) return null;
    const cleanId = String(skillId).toLowerCase().trim();
    const all = this.getAllSkills();
    return all.find(s => s.id === cleanId) || null;
  }

  createCustomSkill(skillData) {
    if (!skillData.id || !skillData.name) {
      throw new Error('Skill id and name are required.');
    }
    const cleanId = skillData.id.toLowerCase().replace(/[^a-z0-9_-]/g, '-');
    const skillsDir = path.join(ROOT_DIR, '.harness-data', 'skills');
    if (!fs.existsSync(skillsDir)) {
      fs.mkdirSync(skillsDir, { recursive: true });
    }

    const fullSkill = {
      id: cleanId,
      name: skillData.name,
      category: skillData.category || 'Custom',
      icon: skillData.icon || '✨',
      description: skillData.description || '',
      author: skillData.author || 'User',
      version: skillData.version || '1.0.0',
      tags: Array.isArray(skillData.tags)
        ? skillData.tags
        : (skillData.tags || '')
            .split(',')
            .map(t => t.trim())
            .filter(Boolean),
      promptTemplate: skillData.promptTemplate || '',
      createdAt: new Date().toISOString(),
    };

    const targetFile = path.join(skillsDir, `${cleanId}.json`);
    fs.writeFileSync(targetFile, JSON.stringify(fullSkill, null, 2), 'utf-8');
    this.cachedSkills = null;
    return { ...fullSkill, isCustom: true, source: 'custom', origin: 'CUSTOM', filePath: targetFile };
  }

  async importSkill({ url, content, filename } = {}) {
    let rawText = '';
    if (url) {
      const resp = await fetch(url, {
        headers: { 'User-Agent': 'WindowsHarness/1.0' },
      });
      if (!resp.ok) {
        throw new Error(`Failed to fetch skill from URL: HTTP ${resp.status}`);
      }
      rawText = await resp.text();
    } else if (content) {
      rawText = typeof content === 'object' ? JSON.stringify(content) : String(content);
    } else {
      throw new Error('Must provide either "url" or "content" to import a skill.');
    }

    let parsed = null;
    rawText = rawText.trim();

    // 1. Try parsing as JSON
    if (rawText.startsWith('{')) {
      try {
        parsed = JSON.parse(rawText);
      } catch (e) {
        throw new Error(`Malformed JSON skill definition: ${e.message}`);
      }
    } else {
      // 2. Try parsing as Antigravity / Claude SKILL.md format (YAML frontmatter + markdown)
      parsed = this.parseSkillMarkdown(rawText, filename);
    }

    if (!parsed || !parsed.name) {
      throw new Error('Imported skill must contain a "name" property.');
    }

    if (!parsed.id) {
      parsed.id = parsed.name.toLowerCase().replace(/[^a-z0-9_-]/g, '-');
    }

    return this.createCustomSkill(parsed);
  }

  parseSkillMarkdown(markdown, fallbackName, filePath = '') {
    const lines = markdown.split(/\r?\n/);
    const frontmatter = {};
    const promptLines = [];
    let inFrontmatter = false;
    let frontmatterDone = false;
    let currentKey = null;
    let currentBlockValue = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.trim() === '---') {
        if (!inFrontmatter && !frontmatterDone) {
          inFrontmatter = true;
          continue;
        } else if (inFrontmatter) {
          if (currentKey && currentBlockValue.length > 0) {
            frontmatter[currentKey] = currentBlockValue.join('\n').trim();
          }
          inFrontmatter = false;
          frontmatterDone = true;
          continue;
        }
      }

      if (inFrontmatter) {
        const match = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
        if (match) {
          if (currentKey && currentBlockValue.length > 0) {
            frontmatter[currentKey] = currentBlockValue.join('\n').trim();
            currentBlockValue = [];
          }
          currentKey = match[1].trim();
          const rawVal = match[2].trim();
          if (rawVal === '|' || rawVal === '>') {
            currentBlockValue = [];
          } else {
            frontmatter[currentKey] = rawVal.replace(/^['"]|['"]$/g, '');
            currentKey = null;
          }
        } else if (currentKey && (line.startsWith('  ') || line.startsWith('\t') || line.trim() === '')) {
          currentBlockValue.push(line.replace(/^\s{2}/, ''));
        }
      } else {
        promptLines.push(line);
      }
    }

    const promptTemplate = promptLines.join('\n').trim();
    const id = (frontmatter.id || frontmatter.name || fallbackName || 'custom-skill')
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '-');
    const name = frontmatter.name || fallbackName || 'Custom Skill';
    let desc = frontmatter.description || '';
    if (!desc) {
      desc = promptTemplate.slice(0, 200).replace(/\r?\n/g, ' ');
    }

    // Determine intuitive category and icon
    let category = frontmatter.category;
    if (!category) {
      if (filePath.includes('.gemini') || filePath.includes('plugins')) {
        category = 'Domain Knowledge';
      } else {
        category = 'Workspace';
      }
    }

    let icon = frontmatter.icon;
    if (!icon) {
      const lowerId = id.toLowerCase();
      if (lowerId.includes('test') || lowerId.includes('tdd')) icon = '🧪';
      else if (lowerId.includes('sec') || lowerId.includes('audit')) icon = '🛡️';
      else if (lowerId.includes('data') || lowerId.includes('sql') || lowerId.includes('bigquery')) icon = '📊';
      else if (lowerId.includes('doc') || lowerId.includes('word') || lowerId.includes('pdf')) icon = '📄';
      else if (lowerId.includes('git') || lowerId.includes('pr')) icon = '🌿';
      else if (lowerId.includes('python') || lowerId.includes('pip')) icon = '🐍';
      else if (lowerId.includes('web') || lowerId.includes('http') || lowerId.includes('api')) icon = '🌐';
      else icon = '🛠️';
    }

    let tags = [];
    if (Array.isArray(frontmatter.tags)) {
      tags = frontmatter.tags;
    } else if (typeof frontmatter.tags === 'string') {
      tags = frontmatter.tags
        .split(',')
        .map(t => t.trim())
        .filter(Boolean);
    } else {
      tags = [id.split('-')[0], 'skill'].filter(Boolean);
    }

    return {
      id,
      name,
      category,
      icon,
      description: desc.trim(),
      author: frontmatter.author || 'User',
      version: frontmatter.version || '1.0.0',
      tags,
      promptTemplate,
      filePath,
    };
  }

  deleteCustomSkill(skillId) {
    const skillsDir = path.join(ROOT_DIR, '.harness-data', 'skills');
    const targetFile = path.join(skillsDir, `${skillId}.json`);
    if (fs.existsSync(targetFile)) {
      fs.unlinkSync(targetFile);
      this.cachedSkills = null;
      return { success: true, id: skillId };
    }
    throw new Error(`Custom skill ${skillId} not found.`);
  }
}

export const skillsManager = new SkillsManager();
