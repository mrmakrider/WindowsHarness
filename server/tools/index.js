import fs from 'fs';
import path from 'path';
import os from 'os';
import { exec, spawn } from 'child_process';
import util from 'util';
import { checkpointManager } from '../checkpoint.js';
import { browserController, getBrowserController } from '../browser/browserController.js';
import { generateRepoMap } from '../repomap.js';
import { skillsManager } from '../skills/index.js';
import { assessCommandSafety } from '../lib/security.js';
import { mcpManager } from '../mcpManager.js';
import { agentMemory } from '../memory.js';
import * as githubLib from '../lib/github.js';
import { bookmarkStore } from '../lib/bookmarks.js';
import { autoVerify as verifyWorkspaceChecks } from '../lib/verify.js';
import { codeGraphQuery } from '../lib/codegraph.js';
import { loadHarnessConfig } from '../lib/harnessConfig.js';
import { readVisualGuide } from '../lib/visualGuide.js';
import { toolOutputStore } from '../lib/toolOutputStore.js';
import { executeWebSearch } from '../lib/searchPool.js';
import { configManager, configStore } from '../config.js';
import { fileHistory } from '../lib/fileHistory.js';
import { sanitizeChildEnv } from '../lib/envSanitizer.js';
import { AutomationsScheduler, parseNaturalSchedule } from '../lib/automations.js';
// Neon P0-2: pure safety guards + isolated executors extracted into modules.
import { isPrivateHost, isAllowedCloneUrl, assertContainedWithin } from './policy.js';
import {
  runGit,
  resolveOpencodeExe,
  runOpencodeBounded,
  killBgProcess,
  reapBgProcess,
  backgroundProcesses,
  BACKGROUND_TTL_MS,
} from './executors/cli.tools.js';
import { readImageDimensions, resolveMediaSelection } from './executors/media.tools.js';

// Re-export public policy guards so existing importers (tests, routes) keep
// importing them from this module's public surface.
export { isPrivateHost, isAllowedCloneUrl };

const execPromise = util.promisify(exec);

export class ToolRegistry {
  constructor(workspaceRoot) {
    this.workspaceRoot = workspaceRoot || process.cwd();
    browserController.setWorkspace(this.workspaceRoot);
  }

  setWorkspace(newRoot) {
    this.workspaceRoot = newRoot;
    browserController.setWorkspace(newRoot);
  }

  resolvePath(relPath) {
    if (path.isAbsolute(relPath)) {
      return relPath;
    }
    return path.resolve(this.workspaceRoot, relPath);
  }

  assertInsideWorkspace(targetPath, fullAccess = false) {
    if (fullAccess) return;
    // Delegates to the extracted policy primitive (server/tools/policy.js),
    // which centralizes the Windows-aware, boundary-safe containment check.
    assertContainedWithin(this.workspaceRoot, targetPath, { resolveLinks: true });
  }

  /**
   * Resolve an image reference (filename, relative path, or /generated-images/...
   * URL fragment) to an absolute path and a loadable URL. Searches, in order:
   *   1. an exact filesystem path,
   *   2. <workspace>/generated-images/<ref>,
   *   3. <workspace>/media/<ref>,
   *   4. a recursive search under the workspace for a file whose basename
   *      matches the reference.
   */
  resolveChatImage(ref) {
    const root = this.workspaceRoot;
    const strip = r => decodeURIComponent(String(r)).replace(/^\/+/, '');
    const clean = strip(ref)
      .replace(/^generated-images\//, '')
      .replace(/^media\//, '');
    const candidates = [];

    const direct = path.isAbsolute(ref) ? ref : path.resolve(root, clean);
    candidates.push(direct);
    candidates.push(path.join(root, 'generated-images', clean));
    candidates.push(path.join(root, 'media', clean));

    for (const c of candidates) {
      try {
        if (c && fs.existsSync(c) && fs.statSync(c).isFile()) {
          const absPath = fs.realpathSync(c);
          let url;
          if (absPath.startsWith(path.join(root, 'generated-images'))) {
            url =
              '/generated-images/' +
              path
                .relative(path.join(root, 'generated-images'), absPath)
                .split(path.sep)
                .map(encodeURIComponent)
                .join('/');
          } else if (absPath.startsWith(path.join(root, 'media'))) {
            url =
              '/media/' +
              path.relative(path.join(root, 'media'), absPath).split(path.sep).map(encodeURIComponent).join('/');
          } else {
            url = '/api/file/raw?path=' + encodeURIComponent(path.relative(root, absPath));
          }
          return { absPath, fileName: path.basename(absPath), url };
        }
      } catch {
        /* try next */
      }
    }

    // Recursive basename search under the workspace (bounded).
    if (clean && clean.length < 300) {
      const needle = path.basename(clean).toLowerCase();
      const stack = [root];
      let scanned = 0;
      while (stack.length && scanned < 4000) {
        const dir = stack.pop();
        let entries;
        try {
          entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const ent of entries) {
          scanned += 1;
          const full = path.join(dir, ent.name);
          if (ent.isDirectory()) {
            if (!ent.name.startsWith('.') && !['node_modules', '.git'].includes(ent.name)) stack.push(full);
          } else if (ent.name.toLowerCase() === needle) {
            const absPath = fs.realpathSync(full);
            let url;
            if (absPath.startsWith(path.join(root, 'generated-images'))) {
              url =
                '/generated-images/' +
                path
                  .relative(path.join(root, 'generated-images'), absPath)
                  .split(path.sep)
                  .map(encodeURIComponent)
                  .join('/');
            } else {
              url = '/api/file/raw?path=' + encodeURIComponent(path.relative(root, absPath));
            }
            return { absPath, fileName: ent.name, url };
          }
        }
      }
    }
    return null;
  }

  getToolSchemas(mode = 'ACT', options = {}) {
    const allowSubagents = options.allowSubagents !== false;
    const allTools = [
      {
        name: 'read_file',
        description: 'Read the contents of a file within the workspace. Supports startLine and lineCount pagination.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Relative path to the file' },
            startLine: { type: 'integer', description: '1-indexed starting line (optional)' },
            lineCount: { type: 'integer', description: 'Number of lines to read (optional)' },
          },
          required: ['path'],
        },
      },
      {
        name: 'write_file',
        description:
          'Create or completely overwrite a file with given content. Parent directories are created automatically.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Relative path to the file' },
            content: { type: 'string', description: 'Full text content to write' },
          },
          required: ['path', 'content'],
        },
      },
      {
        name: 'edit_file',
        description:
          'Perform a targeted string replacement in an existing file. Replaces unique old_string with new_string.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Relative path to the file' },
            old_string: { type: 'string', description: 'Exact text segment to replace' },
            new_string: { type: 'string', description: 'Replacement text' },
          },
          required: ['path', 'old_string', 'new_string'],
        },
      },
      {
        name: 'apply_patch',
        description: 'Apply a unified diff patch to one or more files with automatic hunk matching and validation.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            patch: { type: 'string', description: 'Standard unified diff patch content' },
          },
          required: ['patch'],
        },
      },
      {
        name: 'list_dir',
        description: 'List files and directories in a folder with types and file sizes.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Relative folder path (defaults to workspace root)' },
            recursive: { type: 'boolean', description: 'Whether to list subdirectories recursively' },
            maxDepth: { type: 'integer', description: 'Max depth if recursive' },
          },
        },
      },
      {
        name: 'search_files',
        description: 'Search for files by filename matching a glob or substring pattern.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Filename substring or glob pattern to search for' },
            path: { type: 'string', description: 'Subdirectory to search inside' },
          },
          required: ['query'],
        },
      },
      {
        name: 'grep',
        description:
          'Search file contents using regular expressions or literal strings, returning matching lines and line numbers.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            pattern: { type: 'string', description: 'Regex or text pattern to search for' },
            path: { type: 'string', description: 'Subdirectory or specific file' },
            caseSensitive: { type: 'boolean', description: 'Whether search is case-sensitive' },
          },
          required: ['pattern'],
        },
      },
      {
        name: 'file_info',
        description: 'Get file metadata: size, line count, modified date, existence.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Relative path to the file' },
          },
          required: ['path'],
        },
      },
      {
        name: 'view_chat_image',
        description:
          'Resolve and inspect an image referenced in the chat or in the generated-images / media directory. Returns loadable URL, absolute path, byte size, pixel dimensions, and format. Use this to confirm what image is present and where it lives before referencing it.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            image: {
              type: 'string',
              description:
                'Image filename, relative path, or URL fragment (e.g. "flower.jpg", "generated-images/a.png", "media/..." or a /generated-images/... URL)',
            },
          },
          required: ['image'],
        },
      },
      {
        name: 'zoom_chat_image',
        description:
          'Compute a zoom region for an image referenced in the chat. Returns the resolved image details plus the pixel crop box (x, y, width, height) for the requested zoom scale, and the loadable URL. Mirrors the on-screen zoom/lightbox interaction so the agent can reason about a magnified sub-region.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            image: {
              type: 'string',
              description: 'Image filename, relative path, or URL fragment',
            },
            scale: {
              type: 'number',
              description: 'Zoom scale factor (0.5 to 4). Default 2.',
            },
            focusX: {
              type: 'number',
              description: 'Center focus as fraction 0..1 of width (default 0.5).',
            },
            focusY: {
              type: 'number',
              description: 'Center focus as fraction 0..1 of height (default 0.5).',
            },
          },
          required: ['image'],
        },
      },
      {
        name: 'move_file',
        description: 'Move or rename a file or directory.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            source: { type: 'string', description: 'Source file path' },
            destination: { type: 'string', description: 'Destination file path' },
            overwrite: { type: 'boolean', description: 'Allow overwriting existing destination' },
          },
          required: ['source', 'destination'],
        },
      },
      {
        name: 'delete_file',
        description: 'Delete a file or directory inside the workspace.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Path to file or folder to delete' },
            recursive: { type: 'boolean', description: 'Required when deleting non-empty directories' },
          },
          required: ['path'],
        },
      },
      {
        name: 'shell',
        description:
          'Execute a command in Microsoft Windows (via PowerShell). Captures stdout, stderr, and exit code with a timeout.',
        readOnly: false,
        isRisky: true,
        parameters: {
          type: 'object',
          properties: {
            command: { type: 'string', description: 'The command string to execute in Windows PowerShell' },
            cwd: {
              type: 'string',
              description: 'Working directory relative to workspace root (defaults to workspace)',
            },
            timeoutMs: { type: 'integer', description: 'Timeout in milliseconds (defaults to 30000)' },
            confirmRisky: {
              type: 'boolean',
              description:
                'Set to true to run a command flagged operationally risky (e.g. git push) without Full Access.',
            },
          },
          required: ['command'],
        },
      },
      {
        name: 'shell_background',
        description:
          'Start, list, or stop long-running background processes (e.g. dev servers, watcher scripts) on Windows. Background jobs are hard-terminated automatically after a 60-minute TTL.',
        readOnly: false,
        isRisky: true,
        parameters: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['start', 'list', 'stop', 'logs'], description: 'Action to perform' },
            command: { type: 'string', description: 'Command to run (for start)' },
            id: { type: 'string', description: 'Background job ID (for stop or logs)' },
            confirmRisky: {
              type: 'boolean',
              description:
                'Set to true to start a command flagged operationally risky (e.g. git push) without Full Access.',
            },
          },
          required: ['action'],
        },
      },
      {
        name: 'opencode_check',
        description: 'Verify the opencode CLI is installed and report its executable path and version.',
        readOnly: true,
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'opencode_run',
        description:
          'Run the opencode CLI (headless) on a task in the workspace, with a hard timeout and automatic process-tree cleanup. Use to delegate a bounded coding/analysis task to opencode.',
        readOnly: false,
        isRisky: true,
        parameters: {
          type: 'object',
          properties: {
            task: { type: 'string', description: 'The instruction/message to pass to opencode run' },
            model: { type: 'string', description: 'Optional model override (e.g. anthropic/claude-opus-4-6)' },
            timeoutMs: { type: 'integer', description: 'Hard timeout in ms (default 120000, range 5000-600000)' },
          },
          required: ['task'],
        },
      },
      {
        name: 'llm_ask',
        description:
          'Ask a free LLM a question through a resilient fallback chain (OpenRouter Nemotron -> Gemini Flash -> Cloudflare) with retry/backoff, so rate limits degrade gracefully.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            prompt: { type: 'string', description: 'The question or instruction' },
            maxTokens: { type: 'integer', description: 'Max output tokens (default auto)' },
          },
          required: ['prompt'],
        },
      },
      {
        name: 'git_status',
        description: 'Run git status on the workspace and return staged/unstaged changes and current branch.',
        readOnly: true,
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'git_diff',
        description: 'Get git diff of changes in the workspace.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            staged: { type: 'boolean', description: 'Show staged diff if true' },
            file: { type: 'string', description: 'Filter diff to a specific file' },
          },
        },
      },
      {
        name: 'git_commit',
        description: 'Stage modified files and create a git commit with a commit message.',
        readOnly: false,
        isRisky: true,
        parameters: {
          type: 'object',
          properties: {
            message: { type: 'string', description: 'Commit message' },
            files: { type: 'array', items: { type: 'string' }, description: 'Specific files to commit (or all)' },
          },
          required: ['message'],
        },
      },
      {
        name: 'git_log',
        description: 'Show recent git commit history.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            maxCount: { type: 'integer', description: 'Number of commits to return (defaults to 10)' },
          },
        },
      },
      {
        name: 'git_pull',
        description: 'Pull remote changes from GitHub or upstream git repository.',
        readOnly: false,
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'git_push',
        description: 'Push committed changes to remote GitHub repository.',
        readOnly: false,
        isRisky: true,
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'git_clone',
        description: 'Clone a remote git repository (e.g. from GitHub) into a destination directory.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            url: { type: 'string', description: 'Git repository URL' },
            destination: { type: 'string', description: 'Destination folder name or relative path' },
          },
          required: ['url'],
        },
      },
      {
        name: 'git_branch',
        description: 'List branches, create a new branch, or delete a branch in the current repository.',
        readOnly: false,
        isRisky: true,
        parameters: {
          type: 'object',
          properties: {
            action: {
              type: 'string',
              enum: ['list', 'create', 'delete'],
              description:
                "Branch operation. 'list' (default) shows all branches. 'create' makes a new branch. 'delete' removes a branch.",
            },
            name: { type: 'string', description: 'Branch name (required for create/delete)' },
            base: { type: 'string', description: 'Branch to branch from when creating (defaults to current HEAD)' },
          },
        },
      },
      {
        name: 'git_checkout',
        description: 'Switch to an existing branch or create and switch to a new branch.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            branch: { type: 'string', description: 'Branch name to switch to' },
            create: { type: 'boolean', description: 'Create the branch if it does not exist before switching' },
          },
          required: ['branch'],
        },
      },
      {
        name: 'git_reset',
        description:
          'Reset the current branch to a previous commit. Use "soft" to keep changes staged, "mixed" to keep working changes, or "hard" to discard all changes (risky).',
        readOnly: false,
        isRisky: true,
        parameters: {
          type: 'object',
          properties: {
            target: { type: 'string', description: 'Commit ref to reset to (defaults to HEAD)' },
            mode: {
              type: 'string',
              enum: ['soft', 'mixed', 'hard'],
              description:
                "Reset mode. 'soft' keeps changes staged, 'mixed' keeps working changes unstaged (default), 'hard' discards all uncommitted changes.",
            },
          },
        },
      },
      {
        name: 'git_stash',
        description: 'Stash uncommitted changes (save/list/pop) to work on something else and restore later.',
        readOnly: false,
        isRisky: true,
        parameters: {
          type: 'object',
          properties: {
            action: {
              type: 'string',
              enum: ['save', 'list', 'pop', 'apply', 'drop'],
              description:
                "Stash operation. 'save' stashes working changes, 'list' shows stashes, 'pop' restores and removes the most recent stash, 'apply' restores without removing, 'drop' deletes a stash.",
            },
            message: { type: 'string', description: 'Optional message for a saved stash' },
            index: { type: 'string', description: 'Stash reference for pop/apply/drop (defaults to stash@{0})' },
          },
        },
      },
      {
        name: 'web_search',
        description:
          'Search the web using configured search API (Exa semantic, Brave, Tavily, Serper, Linkup, Jina, LangSearch, Firecrawl, Marginalia, or auto fallthrough) or concurrent keyless engines (DuckDuckGo, Bing, Brave, Google). Supports recency filters, languages, country, and deep page reading.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Search keywords or semantic query' },
            count: { type: 'integer', description: 'Maximum number of results to return (default 8, max 25)' },
            engine: { type: 'string', description: 'duckduckgo | bing | brave | google | auto (keyless mode only)' },
            freshness: { type: 'string', description: 'Optional recency filter: day, week, month, year' },
            language: { type: 'string', description: 'Optional result language code, e.g. en or de' },
            country: { type: 'string', description: 'Optional country code, e.g. US or DE' },
            readPages: { type: 'boolean', description: 'Request full page text extracts when supported (e.g. Exa)' },
            deep: { type: 'boolean', description: 'Use deep/advanced search mode when supported' },
          },
          required: ['query'],
        },
      },
      {
        name: 'fetch_web_page',
        description: 'Fetch content of a public URL and convert to markdown/text.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            url: { type: 'string', description: 'Public URL to fetch' },
          },
          required: ['url'],
        },
      },
      {
        name: 'http_request',
        description: 'Make an HTTP request (GET, POST, etc.) with custom headers and payload.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            url: { type: 'string', description: 'Destination URL' },
            method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'DELETE'], description: 'HTTP method' },
            headers: { type: 'object', description: 'Headers dictionary' },
            body: { type: 'string', description: 'Request body' },
          },
          required: ['url'],
        },
      },
      {
        name: 'fuzzy_edit',
        description:
          'Resilient file content replacement that handles line ending and whitespace indentation variations automatically.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Relative path to file' },
            old_string: { type: 'string', description: 'Code block to locate and replace' },
            new_string: { type: 'string', description: 'New replacement code' },
          },
          required: ['path', 'old_string', 'new_string'],
        },
      },
      {
        name: 'run_tests',
        description:
          'Auto-detect and run workspace test suite (npm test, cargo test, pytest, go test, dotnet test) and return structured test status.',
        readOnly: false,
        isRisky: true,
        parameters: {
          type: 'object',
          properties: {
            command: { type: 'string', description: 'Custom test command (optional, auto-detected if omitted)' },
            timeoutMs: { type: 'integer', description: 'Timeout in ms (default: 45000)' },
          },
        },
      },
      {
        name: 'code_lint',
        description:
          'Auto-detect and run project linters (ESLint, Prettier, Ruff, Cargo Clippy) to verify code style and syntax.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            command: { type: 'string', description: 'Custom lint command (optional, auto-detected if omitted)' },
          },
        },
      },
      {
        name: 'symbol_search',
        description:
          'Fast symbol indexing and search across source files (functions, classes, interfaces, types, methods, structs).',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Symbol name or keyword to find' },
          },
          required: ['query'],
        },
      },
      {
        name: 'secret_scan',
        description:
          'Deep security scanner detecting hardcoded secrets, leaked API keys (AWS, GitHub, OpenAI, Google, Stripe), and private keys in the workspace.',
        readOnly: true,
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'skill_execute',
        description:
          'Consult and execute an expert methodology from the Windows Harness Skills Library (e.g. tdd-workflow, security-audit, performance-profiler, code-refactoring, web-researcher, windows-automation, api-craft, git-power).',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            skillId: {
              type: 'string',
              description: 'ID of skill to execute (e.g. tdd-workflow, security-audit, etc.)',
            },
          },
          required: ['skillId'],
        },
      },
      {
        name: 'skill_view',
        description:
          "Load a skill's full instructions, or one of its supporting files. Call this BEFORE acting whenever a catalog skill matches the task. name is the skill name from the catalog. file_path is optional (e.g. references/catalog.md).",
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            name: {
              type: 'string',
              description: 'Skill name from the catalog, e.g. tdd-workflow or systematic-debugging.',
            },
            file_path: {
              type: 'string',
              description: 'Optional supporting file inside the skill, as listed under its supporting files.',
            },
          },
          required: ['name'],
        },
      },
      {
        name: 'skills_list',
        description:
          'List installed skills (name, description, category, source, enabled). Use when the catalog is not enough or you need to find a skill by theme.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            category: {
              type: 'string',
              description: 'Optional category filter, e.g. testing, security, windows, or general.',
            },
          },
        },
      },
      {
        name: 'skill_manage',
        description:
          'Create, patch, or delete a user skill so a proven workflow can be reused. create needs content (full SKILL.md with frontmatter). patch needs name + old_string + new_string (unique match). delete needs name. Bundled skills are copied into your skills on patch/edit.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            action: {
              type: 'string',
              enum: ['create', 'patch', 'delete'],
              description: 'create | patch | delete',
            },
            name: {
              type: 'string',
              description: 'Skill name (required for patch and delete; optional for create if frontmatter has it).',
            },
            content: {
              type: 'string',
              description: 'Full SKILL.md for create, including --- frontmatter ---.',
            },
            old_string: {
              type: 'string',
              description: 'Exact text to replace when action is patch.',
            },
            new_string: {
              type: 'string',
              description: 'Replacement text when action is patch.',
            },
          },
          required: ['action'],
        },
      },
      {
        name: 'system_info',
        description:
          'Query native Windows system telemetry: CPU, RAM, Windows OS build, PowerShell version, architecture, and uptime.',
        readOnly: true,
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'dependency_audit',
        description:
          'Run "npm audit --json" against the workspace and return a structured dependency vulnerability report (counts by severity + top advisories).',
        readOnly: true,
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'create_artifact',
        description: 'Create an interactive offline concept/mockup (HTML/CSS/JS) that the user can preview in the app.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'Title of the artifact' },
            html: { type: 'string', description: 'Self-contained HTML with inline CSS/JS' },
            artifactId: { type: 'string', description: 'Unique identifier for updates' },
          },
          required: ['title', 'html'],
        },
      },
      {
        name: 'create_pull_request',
        description:
          'Open a GitHub pull request for the current branch after committing/pushing. Derives repo/head/base from git, refuses duplicates, and generates title/body from commits & changed files.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            base: { type: 'string', description: 'Target base branch (default: repository default branch)' },
            head: { type: 'string', description: 'Source branch (default: current branch)' },
            title: { type: 'string', description: 'PR title (default: first commit subject)' },
            body: { type: 'string', description: 'PR description (default: generated from commits + diff stat)' },
          },
        },
      },
      {
        name: 'doctor',
        description:
          'Run diagnostic self-tests on the Windows environment (PowerShell, Git, Node, Python, upstream repo sync).',
        readOnly: true,
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'ask_user',
        description:
          'Ask the user a clarifying question with optional multiple-choice options when an ambiguous decision is needed.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            question: { type: 'string', description: 'Question text to present to the user' },
            options: { type: 'array', items: { type: 'string' }, description: 'Selectable answer choices (optional)' },
            multiSelect: { type: 'boolean', description: 'Allow user to pick more than one option' },
          },
          required: ['question'],
        },
      },
      {
        name: 'todo_write',
        description:
          'Update the persistent task checklist for tracking multi-step workflows. Each item has id, task description, and status: pending, in_progress, completed.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            todos: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string', description: 'Unique task id e.g. task-1' },
                  task: { type: 'string', description: 'Actionable description of the task' },
                  status: { type: 'string', enum: ['pending', 'in_progress', 'completed'], description: 'Task status' },
                },
                required: ['id', 'task', 'status'],
              },
              description: 'Complete updated list of tasks',
            },
          },
          required: ['todos'],
        },
      },
      {
        name: 'todo_read',
        description: 'Read the current persistent task checklist to review pending and completed steps.',
        readOnly: true,
        parameters: { type: 'object', properties: {} },
      },
      // Persistent Agent Memory tools (cross-session recall)
      {
        name: 'memory_store',
        description:
          'Persist a fact, decision, convention, or lesson learned to the agent\u2019s long-term memory for recall in this and future sessions. Supports folders, trigger words, and world-book mode (onlyWhenTriggered).',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            content: { type: 'string', description: 'The memory content / fact / decision to remember' },
            tags: {
              type: 'array',
              items: { type: 'string' },
              description: 'Optional search tags (e.g. ["convention", "windows"])',
            },
            importance: { type: 'integer', description: 'Importance 1 (low) to 5 (critical). Default 3.' },
            section: {
              type: 'string',
              enum: ['chat', 'code', 'shared'],
              description: 'Memory section (default shared)',
            },
            folder: {
              type: 'string',
              description: 'Folder name (built-in: profile, preference, project, decision, fact — or custom folder)',
            },
            keywords: {
              type: 'array',
              items: { type: 'string' },
              description: 'Up to 12 trigger words/phrases that prioritize or activate this memory',
            },
            onlyWhenTriggered: {
              type: 'boolean',
              description: 'World-book mode: keep out of prompt until one of its trigger words appears',
            },
            pinned: { type: 'boolean', description: 'Pin memory so it ranks first in context budget' },
          },
          required: ['content'],
        },
      },
      {
        name: 'memory_recall',
        description:
          'Search long-term memory and return the most relevant remembered facts for a query. Use before starting a task that may relate to prior work, project conventions, or previously learned environment knowledge.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Keyword / topic to search for' },
            limit: { type: 'integer', description: 'Maximum results to return (default 5)' },
            minImportance: { type: 'integer', description: 'Only return memories at or above this importance (1-5)' },
            section: {
              type: 'string',
              enum: ['chat', 'code', 'shared'],
              description: 'Restrict recall to one section',
            },
            folder: { type: 'string', description: 'Restrict recall to one folder' },
          },
          required: ['query'],
        },
      },
      {
        name: 'memory_list',
        description: 'List all stored memories, optionally filtered by tag, section, or folder.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            tag: { type: 'string', description: 'Optional tag filter' },
            limit: { type: 'integer', description: 'Maximum results (default 100)' },
            section: { type: 'string', enum: ['chat', 'code', 'shared'], description: 'Optional section filter' },
            folder: { type: 'string', description: 'Optional folder filter' },
          },
        },
      },
      {
        name: 'memory_forget',
        description: 'Delete a memory entry by its id.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'integer', description: 'Memory entry id to delete' },
          },
          required: ['id'],
        },
      },
      {
        name: 'memory_stats',
        description: 'Show memory store statistics (total entries, importance distribution).',
        readOnly: true,
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'memory_consolidate',
        description:
          'Group related memories into digest entries (originals are kept and restorable). Useful for reducing clutter while preserving detail.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            section: {
              type: 'string',
              enum: ['chat', 'code', 'shared'],
              description: 'Consolidate only this section (default all)',
            },
            minSimilarity: { type: 'number', description: 'Similarity threshold 0..1 (default 0.3)' },
          },
        },
      },
      {
        name: 'file_history',
        description: 'List durable gzip file-write snapshots recorded for a workspace file (most recent first).',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Relative path to the file' },
          },
          required: ['path'],
        },
      },
      {
        name: 'file_restore',
        description:
          'Restore a workspace file from a recorded snapshot (identified by sha or ts) after verifying the on-disk file against known snapshots.',
        readOnly: false,
        isRisky: true,
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Relative path to the file' },
            sha: { type: 'string', description: 'Snapshot SHA-256 hash to restore' },
            ts: { type: 'string', description: 'Snapshot ISO timestamp to restore (alternative to sha)' },
          },
          required: ['path'],
        },
      },
      {
        name: 'automation_create',
        description:
          'Create a scheduled automation task (once, hourly, daily, interval, cron, or natural language like "every weekday at 9am").',
        readOnly: false,
        isRisky: true,
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Short name for the scheduled task' },
            prompt: { type: 'string', description: 'Prompt to run on each trigger' },
            when: {
              type: 'string',
              description: 'Natural language schedule (e.g. "every 2 hours", "daily at 09:00", "weekdays at 9am")',
            },
            schedule: { type: 'object', description: 'Explicit schedule object ({ kind, everyMs, at, cron })' },
          },
          required: ['prompt'],
        },
      },
      {
        name: 'automation_list',
        description: 'List all configured scheduled automations and their last run status.',
        readOnly: true,
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'automation_manage',
        description: 'Pause, resume, update, or delete an existing scheduled automation by id.',
        readOnly: false,
        isRisky: true,
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Automation id' },
            action: { type: 'string', enum: ['pause', 'resume', 'delete'], description: 'Operation to perform' },
          },
          required: ['id', 'action'],
        },
      },
      {
        name: 'bookmark_save',
        description:
          'Save an assistant answer as a bookmark. The stored copy survives regenerating, editing, or rewinding the chat.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            text: { type: 'string', description: 'The answer text to save' },
            conversationId: { type: 'string', description: 'Optional conversation id' },
            source: { type: 'string', description: 'Optional source label (e.g. chat/code)' },
          },
          required: ['text'],
        },
      },
      {
        name: 'bookmark_list',
        description: 'List saved bookmarks (most recent first).',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            limit: { type: 'integer', description: 'Max results (default 500)' },
          },
        },
      },
      {
        name: 'bookmark_remove',
        description: 'Remove a saved bookmark by its id.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'integer', description: 'Bookmark id to remove' },
          },
          required: ['id'],
        },
      },
      {
        name: 'verify_change',
        description:
          'Run auto-detected test/lint/build checks for the workspace and report their outcomes (a verification card). Call after edits that touch files.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            kind: {
              type: 'string',
              enum: ['all', 'test', 'lint', 'build'],
              description: 'Which checks to run (default: all)',
            },
          },
        },
      },
      {
        name: 'code_graph',
        description:
          'Query the structural code graph for a symbol: definition locations, callers, callees, and affected tests. Mirrors upstream CodeGraph across the workspace.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Symbol name to investigate' },
          },
          required: ['query'],
        },
      },
      {
        name: 'harness_config',
        description:
          'Load the workspace harness.json / harness.jsonc configuration (instructions, skills, agents, permissions, MCP servers with env/file/secret substitution). Secrets are redacted.',
        readOnly: true,
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'subagent_run',
        description:
          'Spawn a bounded sub-agent to work on an independent task and return its output. Runs outside the main agent loop (upstream subagent parity).',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            task: { type: 'string', description: 'The task/prompt for the subagent' },
            model: { type: 'string', description: 'Optional model override' },
            timeoutMs: { type: 'integer', description: 'Max wall-clock time ms (default 180000)' },
          },
          required: ['task'],
        },
      },
      // Context budget / awareness tool
      {
        name: 'context_status',
        description:
          'Report the current conversation context usage: estimated tokens, soft/hard limits, utilization, and largest message. Use when the task may be long or when history is large.',
        readOnly: true,
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'repomap',
        description:
          'Query the AST and symbol-level map of the codebase, extracting classes, functions, routes, and exports.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Subdirectory path to map (defaults to workspace root)' },
            maxDepth: { type: 'integer', description: 'Maximum directory depth (default: 3)' },
          },
        },
      },
      // 12 Dedicated Browser Automation Tools (Upstream AndroidHarness Port)
      {
        name: 'browser_navigate',
        description:
          'Navigate the dedicated browser to a remote URL, local server port (e.g. 3000), or workspace file path.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            url: {
              type: 'string',
              description:
                'Destination URL (https://...), localhost port (e.g. "3000" or ":5173"), or relative workspace HTML file path',
            },
          },
          required: ['url'],
        },
      },
      {
        name: 'browser_new_tab',
        description:
          'Open a new tab in the dedicated browser (preserving all existing tabs). The new tab becomes the active page for subsequent browser_* tools.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            url: {
              type: 'string',
              description: 'Optional destination URL to load in the new tab (defaults to about:blank)',
            },
          },
        },
      },
      {
        name: 'browser_list_tabs',
        description:
          'List all open tabs in the dedicated browser with their index, URL, title, and which one is active.',
        readOnly: true,
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'browser_switch_tab',
        description: 'Switch the active browser tab by its numeric index (from browser_list_tabs).',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            index: { type: 'integer', description: 'Tab index to make active' },
          },
          required: ['index'],
        },
      },
      {
        name: 'browser_close_tab',
        description: 'Close a tab by its numeric index. If the active tab is closed, focus moves to a neighboring tab.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            index: { type: 'integer', description: 'Tab index to close' },
          },
          required: ['index'],
        },
      },
      {
        name: 'browser_click',
        description:
          'Move the mouse smoothly like a human and click an interactive DOM element using either its numeric [id] handle assigned by browser_get_dom or a CSS selector. Supports left, right (context menu), middle click, and double-click.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'integer', description: 'Numeric ID assigned to the interactive element in the DOM state' },
            selector: { type: 'string', description: 'CSS selector (optional fallback if id is not specified)' },
            button: {
              type: 'string',
              enum: ['left', 'right', 'middle'],
              description: 'Mouse button to click (default: left)',
            },
            click_count: {
              type: 'integer',
              description: 'Number of clicks: 1 for single click, 2 for double-click (default: 1)',
            },
          },
        },
      },
      {
        name: 'browser_type',
        description: 'Type text into an input or textarea element by numeric [id] or CSS selector.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            text: { type: 'string', description: 'Text string to type into the element' },
            id: { type: 'integer', description: 'Numeric ID of the input element' },
            selector: { type: 'string', description: 'CSS selector of the input element' },
            clear_first: { type: 'boolean', description: 'Whether to clear existing text first (default: true)' },
            press_enter: {
              type: 'boolean',
              description: 'Whether to press Enter immediately after typing to submit (default: false)',
            },
          },
          required: ['text'],
        },
      },
      {
        name: 'browser_press_key',
        description: 'Press a keyboard key (e.g. Enter, Escape, Tab, ArrowDown, PageDown) in the active browser page.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            key: { type: 'string', description: 'Key name (default: "Enter", or "Escape", "Tab", etc.)' },
          },
        },
      },
      {
        name: 'browser_scroll',
        description: 'Scroll the browser viewport in a specified direction.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            direction: {
              type: 'string',
              enum: ['up', 'down', 'left', 'right'],
              description: 'Scroll direction (default: down)',
            },
            amount: { type: 'integer', description: 'Pixel distance to scroll (default: 400)' },
          },
        },
      },
      {
        name: 'browser_get_dom',
        description:
          'Extract the active DOM interactive element index, current URL, document title, and text summary without navigating.',
        readOnly: true,
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'browser_get_text',
        description:
          'Extract clean, readable text, markdown headings, tables, and lists from the active page or a specific CSS selector (e.g. "article", "main", ".markdown-body", "table"). Ideal for reading documentation, articles, and data without messy raw DOM tokens.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            selector: {
              type: 'string',
              description:
                'Optional CSS selector to extract from (e.g. "article", "main", "#content", "table"). Defaults to main content area.',
            },
            include_links: {
              type: 'boolean',
              description: 'Whether to preserve links in [Text](url) markdown format. Default is true.',
            },
            max_length: {
              type: 'number',
              description: 'Maximum characters of text to return (default 8000).',
            },
          },
        },
      },
      {
        name: 'browser_readability',
        description:
          'Extract a clean "reader mode" view of the current page: the page title plus the most substantial text content, with boilerplate/navigation stripped. Ideal for summarizing articles or long pages.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            max_length: {
              type: 'number',
              description: 'Maximum characters of content to return (default 12000).',
            },
          },
        },
      },
      {
        name: 'browser_set_proxy',
        description:
          'Configure an HTTP(S) proxy for all browser traffic (applied on the next launch). Useful to reach region-locked sites or to mask the egress IP. Pass an empty object to clear the proxy.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            server: {
              type: 'string',
              description: 'Proxy server, e.g. "gateway.example.com:3128" or "http://host:port".',
            },
            username: { type: 'string', description: 'Optional proxy username.' },
            password: { type: 'string', description: 'Optional proxy password.' },
          },
        },
      },
      {
        name: 'browser_rotate_proxy',
        description:
          'Rotate the browser egress IP by relaunching with a new proxy (or clearing it). Useful when a site blocks repeated automated access (e.g. Cloudflare challenges). Pass server/username/password to set a new proxy, or leave empty to clear.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            server: { type: 'string', description: 'Proxy server to rotate to (optional; empty clears).' },
            username: { type: 'string', description: 'Optional proxy username.' },
            password: { type: 'string', description: 'Optional proxy password.' },
          },
        },
      },
      {
        name: 'browser_detect_captcha',
        description:
          'Detect whether a captcha (hCaptcha / reCAPTCHA / Cloudflare challenge) is currently present on the page and describe it.',
        readOnly: true,
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'browser_solve_captcha',
        description:
          'Attempt to solve a visible captcha by clicking its "I am not a robot" checkbox. Does not solve audio/image challenges (those need interactive solving or a proxy rotation).',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            kind: {
              type: 'string',
              enum: ['hcaptcha', 'recaptcha'],
              description: 'Optional captcha kind to target; auto-detected when omitted.',
            },
          },
        },
      },
      {
        name: 'browser_screenshot',
        description:
          'Capture a high-resolution PNG screenshot of the current browser viewport to disk and return preview link.',
        readOnly: true,
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'browser_eval',
        description: 'Execute sandboxed async JavaScript in the page context and return the serialized result.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            code: { type: 'string', description: 'JavaScript code to evaluate' },
          },
          required: ['code'],
        },
      },
      {
        name: 'browser_get_logs',
        description:
          'Retrieve buffered browser console logs (console.log, console.error, console.warn) and unhandled JS exceptions.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            level: {
              type: 'string',
              enum: ['LOG', 'WARN', 'ERROR', 'DEBUG'],
              description: 'Filter by console severity',
            },
            source: { type: 'string', description: 'Filter by script source URL' },
            clear: { type: 'boolean', description: 'Clear buffer after retrieving (default: false)' },
          },
        },
      },
      {
        name: 'browser_wait_for',
        description:
          'Poll until a DOM element selector, text content, or URL substring appears, or timeout expires (max 30s).',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            condition: { type: 'string', enum: ['selector', 'text', 'url_contains'], description: 'Condition type' },
            value: { type: 'string', description: 'Selector string, text substring, or URL fragment to match' },
            timeout_ms: { type: 'integer', description: 'Timeout in milliseconds (default: 5000, max: 30000)' },
          },
          required: ['value'],
        },
      },
      {
        name: 'browser_back',
        description: 'Navigate backward in the dedicated browser history.',
        readOnly: false,
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'browser_forward',
        description: 'Navigate forward in the dedicated browser history.',
        readOnly: false,
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'browser_refresh',
        description: 'Reload the current page in the dedicated browser.',
        readOnly: false,
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'browser_click_coords',
        description:
          'Move the mouse smoothly to exact viewport coordinates (x, y) and click (e.g. for canvas, maps, custom UI, right-click context menus, double-clicks, or click-to-focus).',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            x: { type: 'number', description: 'X coordinate in viewport width (default 1280px)' },
            y: { type: 'number', description: 'Y coordinate in viewport height (default 800px)' },
            button: {
              type: 'string',
              enum: ['left', 'right', 'middle'],
              description: 'Mouse button to click (default: left)',
            },
            click_count: {
              type: 'integer',
              description: 'Number of clicks: 1 for single click, 2 for double-click (default: 1)',
            },
          },
          required: ['x', 'y'],
        },
      },
      {
        name: 'browser_type_text',
        description: 'Type text directly into the active browser page or focused element.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            text: { type: 'string', description: 'Text characters to type' },
            pressEnter: { type: 'boolean', description: 'Whether to press Enter after typing' },
          },
          required: ['text'],
        },
      },
      {
        name: 'browser_select_option',
        description: 'Select an option from a <select> dropdown element by its numeric [id] or CSS selector.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'number', description: 'Numeric ID assigned by browser_get_dom' },
            selector: { type: 'string', description: 'CSS selector' },
            value: { type: 'string', description: 'Option value to select' },
          },
          required: ['value'],
        },
      },
      {
        name: 'browser_key_combination',
        description: 'Press a keyboard combination such as "Control+A", "Control+C", "Escape", "Tab".',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            keys: { type: 'string', description: 'Key combination string e.g. "Control+A" or "Escape"' },
          },
          required: ['keys'],
        },
      },
      {
        name: 'browser_hover',
        description:
          'Hover the mouse cursor smoothly over an element (by numeric [id] or CSS selector) or at viewport coordinates (x, y) to trigger hover menus, dropdowns, or tooltips, and return the updated DOM state.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'integer', description: 'Numeric ID assigned by browser_get_dom' },
            selector: { type: 'string', description: 'CSS selector of the element to hover' },
            x: { type: 'number', description: 'Optional viewport X coordinate (used when id/selector are omitted)' },
            y: { type: 'number', description: 'Optional viewport Y coordinate (used when id/selector are omitted)' },
            duration_ms: { type: 'number', description: 'Cursor movement duration in ms (default: 260)' },
          },
        },
      },
      {
        name: 'browser_mouse_move',
        description:
          'Move the mouse cursor to a point (x, y) or element (id/selector) along a smooth, human-like curved trajectory. Useful for hovering to reveal menus/tooltips or for canvas/map interactions.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            x: { type: 'number', description: 'Target X coordinate in the viewport' },
            y: { type: 'number', description: 'Target Y coordinate in the viewport' },
            id: { type: 'integer', description: 'Optional numeric element ID (alternative to x/y)' },
            selector: { type: 'string', description: 'Optional CSS selector (alternative to x/y)' },
            button: {
              type: 'string',
              enum: ['none', 'left', 'right', 'middle'],
              description: 'Button state to report while moving (default: none)',
            },
            duration_ms: { type: 'number', description: 'Total movement duration in ms (default: 260)' },
          },
        },
      },
      {
        name: 'browser_mouse_drag',
        description:
          'Perform a smooth human-like drag-and-drop: move to start, press mouse button, glide to target, then release. Supports viewport coordinates (from_x/from_y to to_x/to_y) and/or element handles (from_id/from_selector to to_id/to_selector). Ideal for sliders, file-tree drag-and-drop, canvas drawing, and range inputs.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            from_x: { type: 'number', description: 'Start X coordinate' },
            from_y: { type: 'number', description: 'Start Y coordinate' },
            to_x: { type: 'number', description: 'End X coordinate' },
            to_y: { type: 'number', description: 'End Y coordinate' },
            from_id: { type: 'integer', description: 'Optional start element numeric [id]' },
            from_selector: { type: 'string', description: 'Optional start element CSS selector' },
            to_id: { type: 'integer', description: 'Optional end element numeric [id]' },
            to_selector: { type: 'string', description: 'Optional end element CSS selector' },
            button: {
              type: 'string',
              enum: ['left', 'right', 'middle'],
              description: 'Mouse button to drag with (default: left)',
            },
            duration_ms: { type: 'number', description: 'Total drag duration in ms (default: 320)' },
          },
        },
      },
      {
        name: 'browser_mouse_wheel',
        description:
          'Move the mouse cursor to (x, y) and dispatch a real mouse wheel event (delta_x, delta_y). Use for zooming maps/canvases, scrolling nested wheel-bound widgets, or horizontal wheel scrolling.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            x: { type: 'number', description: 'Viewport X coordinate where the wheel event occurs (defaults to center)' },
            y: { type: 'number', description: 'Viewport Y coordinate where the wheel event occurs (defaults to center)' },
            delta_x: { type: 'number', description: 'Horizontal wheel delta in pixels (default: 0)' },
            delta_y: { type: 'number', description: 'Vertical wheel delta in pixels; positive scrolls/zooms down (default: 300)' },
          },
        },
      },
      {
        name: 'browser_mouse_button',
        description:
          'Press (down) or release (up) a mouse button at viewport coordinates (x, y). Use for hold-to-verify buttons, long-press interactions, or multi-step manual drags.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            action: {
              type: 'string',
              enum: ['down', 'up'],
              description: 'Whether to press ("down") or release ("up") the button',
            },
            x: { type: 'number', description: 'Viewport X coordinate (defaults to last cursor position)' },
            y: { type: 'number', description: 'Viewport Y coordinate (defaults to last cursor position)' },
            button: {
              type: 'string',
              enum: ['left', 'right', 'middle'],
              description: 'Mouse button (default: left)',
            },
            click_count: { type: 'integer', description: 'Click count (default: 1)' },
          },
          required: ['action'],
        },
      },
      {
        name: 'browser_wait_for_popup',
        description:
          'Wait for an OAuth/login popup or newly opened window to appear (e.g. after a "Sign in with Google" click), then switch focus to it. Returns the popup index, URL, and interactive elements.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            timeout: { type: 'number', description: 'How long to wait in ms (default: 15000)' },
            url_contains: { type: 'string', description: 'Optional substring the popup URL must contain' },
          },
        },
      },
      {
        name: 'browser_oauth_approve',
        description:
          'Automate OAuth consent: wait for the login popup, locate the "Allow / Authorize / Continue" button, and click it with a human-like mouse move, then return focus to the originating tab. Credentials are never auto-filled.',
        readOnly: false,
        parameters: {
          type: 'object',
          properties: {
            timeout: { type: 'number', description: 'How long to wait for the popup in ms (default: 20000)' },
            allow_text_pattern: {
              type: 'string',
              description: 'Optional regex (string) to match the allow/authorize button text',
            },
          },
        },
      },
      {
        name: 'visual_guide',
        description:
          'Load detailed design rules before drawing a custom visual in a reply (harness-html or harness-svg fence). ' +
          'Call it once per conversation before your first custom visual of a kind; it is not needed for native UI components ' +
          'or plain Markdown. Modules: diagram (flows, architecture, timelines), chart (custom data visualisation), ' +
          'interactive (explorable widgets, calculators, simulations, quizzes), mockup (UI screens), art (illustration, generative). ' +
          'The basics (fences, theme tokens, hx-* design kit, harness JS helper) are always included.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            modules: {
              type: 'array',
              items: { type: 'string' },
              description:
                'The modules that fit the visual you are about to make (diagram, chart, interactive, mockup, art). Pick all that apply.',
            },
          },
          required: ['modules'],
        },
      },
      {
        name: 'read_tool_output',
        description:
          'Read an earlier tool result from this chat, including text omitted from model context due to truncation. Page by character offset/limit.',
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            tool_call_id: {
              type: 'string',
              description: 'Tool call ID shown in the truncated-output notice.',
            },
            offset: {
              type: 'integer',
              description: '1-based character offset. Default 1.',
            },
            limit: {
              type: 'integer',
              description: 'Characters per page (1..12000). Default 4000.',
            },
          },
          required: ['tool_call_id'],
        },
      },
      {
        name: 'reference_read',
        description:
          "Read a background document listed in this project's reference catalog (harness.json references). name is its 1-based catalog number or reference path.",
        readOnly: true,
        parameters: {
          type: 'object',
          properties: {
            name: {
              type: 'string',
              description: 'Reference number from the project catalog (1 to N) or file path.',
            },
          },
          required: ['name'],
        },
      },
      {
        name: 'generate_image',
        description:
          'Generate high-quality photos, illustrations, concept art, logos, or UI mockups from a text prompt. Automatically routes to the optimal image generator (OpenAI-compatible / Agnes / Cloudflare FLUX / Gemini / Pollinations).',
        parameters: {
          type: 'object',
          properties: {
            prompt: {
              type: 'string',
              description: 'Detailed visual description of the image to generate.',
            },
            model: {
              type: 'string',
              description:
                'Optional image model ID. Leave omitted unless the user explicitly requested a specific model so the configured Image Studio model is used.',
            },
            provider: {
              type: 'string',
              description:
                'Optional provider override (auto, mai, ezmaker, cloudflare, pollinations, gemini, openai-compat, huggingface). Leave omitted unless the user explicitly named one.',
            },
            width: {
              type: 'number',
              description: 'Image width in pixels (e.g. 1024).',
            },
            height: {
              type: 'number',
              description: 'Image height in pixels (e.g. 1024).',
            },
          },
          required: ['prompt'],
        },
      },
      {
        name: 'generate_video',
        description:
          'Generate short AI video clips and animations from a text prompt using video models (fal.ai LTX Video, Google Veo 3, etc.).',
        parameters: {
          type: 'object',
          properties: {
            prompt: {
              type: 'string',
              description: 'Detailed description of the video motion, camera movement, and scene.',
            },
            model: {
              type: 'string',
              description:
                'Optional video model ID. Leave omitted unless the user explicitly requested a specific model so the configured Video Studio model is used.',
            },
            provider: {
              type: 'string',
              description:
                'Optional video provider override (auto, fal, gemini, custom). Leave omitted unless the user explicitly named one.',
            },
          },
          required: ['prompt'],
        },
      },
      {
        name: 'generate_media',
        description:
          'Unified media generation for both images and video clips with automatic provider and model adaptation.',
        parameters: {
          type: 'object',
          properties: {
            kind: {
              type: 'string',
              enum: ['image', 'video'],
              description: 'Media type to generate.',
            },
            prompt: {
              type: 'string',
              description: 'Description of the image or video.',
            },
            model: {
              type: 'string',
              description: 'Optional specific model ID.',
            },
            provider: {
              type: 'string',
              description: 'Optional provider.',
            },
          },
          required: ['prompt'],
        },
      },
    ];

    // Normalize mode: 'ACT' -> 'CODE', 'PLAN' -> 'ARCHITECT'
    let normMode = (mode || 'CODE').toUpperCase();
    if (normMode === 'ACT') normMode = 'CODE';
    if (normMode === 'PLAN') normMode = 'ARCHITECT';

    if (normMode === 'ARCHITECT') {
      const architectAllowed = new Set([
        'read_file',
        'file_history',
        'list_dir',
        'search_files',
        'grep',
        'file_info',
        'repomap',
        'symbol_search',
        'todo_write',
        'todo_read',
        'create_artifact',
        'ask_user',
        'git_status',
        'git_diff',
        'git_log',
        'skill_execute',
        'skill_view',
        'skills_list',
        'skill_manage',
        'system_info',
        'visual_guide',
        'read_tool_output',
        'reference_read',
        'generate_image',
        'generate_video',
        'generate_media',
      ]);
      return allTools.filter(t => architectAllowed.has(t.name));
    }

    if (normMode === 'ASK') {
      const askAllowed = new Set([
        'read_file',
        'file_history',
        'list_dir',
        'search_files',
        'grep',
        'file_info',
        'repomap',
        'symbol_search',
        'git_status',
        'git_diff',
        'git_log',
        'ask_user',
        'doctor',
        'browser_navigate',
        'browser_new_tab',
        'browser_list_tabs',
        'browser_switch_tab',
        'browser_close_tab',
        'browser_get_dom',
        'browser_get_text',
        'browser_readability',
        'browser_set_proxy',
        'browser_rotate_proxy',
        'browser_detect_captcha',
        'browser_solve_captcha',
        'browser_screenshot',
        'browser_get_logs',
        'browser_hover',
        'browser_mouse_move',
        'browser_mouse_drag',
        'browser_mouse_wheel',
        'browser_wait_for_popup',
        'browser_oauth_approve',
        'skill_execute',
        'skill_view',
        'skills_list',
        'skill_manage',
        'system_info',
        'visual_guide',
        'read_tool_output',
        'reference_read',
      ]);
      return allTools.filter(t => askAllowed.has(t.name));
    }

    if (normMode === 'DEBUG') {
      const debugAllowed = new Set([
        'read_file',
        'file_history',
        'list_dir',
        'search_files',
        'grep',
        'file_info',
        'repomap',
        'symbol_search',
        'edit_file',
        'fuzzy_edit',
        'apply_patch',
        'run_tests',
        'code_lint',
        'shell',
        'shell_background',
        'browser_navigate',
        'browser_new_tab',
        'browser_list_tabs',
        'browser_switch_tab',
        'browser_close_tab',
        'browser_click',
        'browser_click_coords',
        'browser_type',
        'browser_type_text',
        'browser_press_key',
        'browser_key_combination',
        'browser_select_option',
        'browser_scroll',
        'browser_select_option',
        'browser_key_combination',
        'browser_press_key',
        'browser_screenshot',
        'browser_get_dom',
        'browser_get_text',
        'browser_readability',
        'browser_click_coords',
        'browser_type_text',
        'browser_get_logs',
        'browser_wait_for',
        'browser_back',
        'browser_forward',
        'browser_refresh',
        'browser_hover',
        'browser_mouse_move',
        'browser_mouse_drag',
        'browser_mouse_wheel',
        'browser_mouse_button',
        'browser_wait_for_popup',
        'browser_oauth_approve',
        'todo_write',
        'todo_read',
        'doctor',
        'ask_user',
        'git_status',
        'git_diff',
        'git_branch',
        'git_checkout',
        'git_stash',
        'skill_execute',
        'skill_view',
        'skills_list',
        'skill_manage',
        'system_info',
        'visual_guide',
        'read_tool_output',
        'reference_read',
      ]);
      return allTools.filter(t => debugAllowed.has(t.name));
    }

    if (normMode === 'REVIEWER' || normMode === 'AUDIT') {
      const reviewerAllowed = new Set([
        'read_file',
        'file_history',
        'list_dir',
        'search_files',
        'grep',
        'file_info',
        'repomap',
        'symbol_search',
        'git_status',
        'git_diff',
        'git_log',
        'git_branch',
        'git_stash',
        'code_lint',
        'secret_scan',
        'run_tests',
        'ask_user',
        'skill_execute',
        'skill_view',
        'skills_list',
        'skill_manage',
        'system_info',
        'visual_guide',
        'read_tool_output',
        'reference_read',
      ]);
      return allTools.filter(t => reviewerAllowed.has(t.name));
    }

    if (normMode === 'RESEARCHER') {
      const researcherAllowed = new Set([
        'read_file',
        'file_history',
        'list_dir',
        'search_files',
        'grep',
        'file_info',
        'repomap',
        'symbol_search',
        'web_search',
        'fetch_web_page',
        'http_request',
        'browser_navigate',
        'browser_new_tab',
        'browser_list_tabs',
        'browser_switch_tab',
        'browser_close_tab',
        'browser_get_dom',
        'browser_get_text',
        'browser_readability',
        'browser_click',
        'browser_click_coords',
        'browser_type',
        'browser_type_text',
        'browser_press_key',
        'browser_key_combination',
        'browser_select_option',
        'browser_scroll',
        'browser_screenshot',
        'browser_eval',
        'browser_wait_for',
        'browser_back',
        'browser_forward',
        'browser_refresh',
        'browser_hover',
        'browser_mouse_move',
        'browser_mouse_drag',
        'browser_mouse_wheel',
        'browser_mouse_button',
        'browser_wait_for_popup',
        'browser_oauth_approve',
        'ask_user',
        'skill_execute',
        'skill_view',
        'skills_list',
        'skill_manage',
        'system_info',
        'visual_guide',
        'read_tool_output',
        'reference_read',
        'generate_image',
        'generate_video',
        'generate_media',
      ]);
      const filtered = allTools.filter(t => researcherAllowed.has(t.name));
      return allowSubagents ? filtered : filtered.filter(t => t.name !== 'subagent_run');
    }

    // Default: CODE mode (full autonomous tool suite)
    return allowSubagents ? allTools : allTools.filter(t => t.name !== 'subagent_run');
  }

  async executeTool(name, args, options = {}) {
    const fullAccess = options.fullAccess || false;
    const allowSubagents = options.allowSubagents !== false;
    const signal = options.signal;

    if (signal?.aborted) {
      return { error: 'Action cancelled: agent execution was stopped by the user.', cancelled: true };
    }

    const browserCtrl = getBrowserController(options.userDataDir, this.workspaceRoot);

    switch (name) {
      case 'read_file': {
        const filePath = this.resolvePath(args.path);
        this.assertInsideWorkspace(filePath, fullAccess);
        if (!fs.existsSync(filePath)) {
          return { error: `File not found: ${args.path}` };
        }
        const stat = fs.statSync(filePath);
        if (stat.isDirectory()) {
          return { error: `Path '${args.path}' is a directory, not a file. Use list_dir instead.` };
        }
        const content = fs.readFileSync(filePath, 'utf-8');
        const lines = content.split('\n');
        const start = Math.max(1, args.startLine || 1);
        const count = args.lineCount || lines.length;
        const sliced = lines.slice(start - 1, start - 1 + count);
        const formatted = sliced.map((line, idx) => `${start + idx}: ${line}`).join('\n');
        return {
          path: args.path,
          totalLines: lines.length,
          startLine: start,
          lineCount: sliced.length,
          content: formatted,
        };
      }

      case 'view_chat_image':
      case 'zoom_chat_image': {
        const imageRef = String(args.image || '').trim();
        if (!imageRef) {
          return { error: 'image (filename or path) is required' };
        }
        const resolved = this.resolveChatImage(imageRef);
        if (!resolved) {
          return {
            error: `Could not resolve image: ${imageRef}. Looked in generated-images/, media/, and workspace files.`,
          };
        }
        const dims = readImageDimensions(resolved.absPath);
        const base = {
          input: imageRef,
          found: true,
          fileName: resolved.fileName,
          absPath: resolved.absPath,
          url: resolved.url,
          sizeBytes: fs.existsSync(resolved.absPath) ? fs.statSync(resolved.absPath).size : null,
          width: dims.width,
          height: dims.height,
          format: dims.format,
        };
        if (name === 'view_chat_image') return { ...base };
        // zoom_chat_image: compute a pixel crop box for the requested scale.
        const w = dims.width || 1024;
        const h = dims.height || 1024;
        const scale = Math.max(0.5, Math.min(4, Number.isFinite(Number(args.scale)) ? Number(args.scale) : 2));
        const fx = Math.max(0, Math.min(1, Number.isFinite(Number(args.focusX)) ? Number(args.focusX) : 0.5));
        const fy = Math.max(0, Math.min(1, Number.isFinite(Number(args.focusY)) ? Number(args.focusY) : 0.5));
        const cw = Math.round(w / scale);
        const ch = Math.round(h / scale);
        const x = Math.max(0, Math.min(w - cw, Math.round(fx * w - cw / 2)));
        const y = Math.max(0, Math.min(h - ch, Math.round(fy * h - ch / 2)));
        return {
          ...base,
          zoom: { scale, source: { x, y, width: cw, height: ch } },
        };
      }

      case 'write_file': {
        const filePath = this.resolvePath(args.path);
        this.assertInsideWorkspace(filePath, fullAccess);
        checkpointManager.recordBeforeEdit(filePath);
        const dir = path.dirname(filePath);
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true });
        }
        // Durable file-history snapshot (upstream file_history parity).
        fileHistory.record(filePath, fs.existsSync(filePath) ? fs.readFileSync(filePath) : null);
        fs.writeFileSync(filePath, args.content, 'utf-8');
        fileHistory.record(filePath, args.content);
        return {
          success: true,
          path: args.path,
          bytesWritten: Buffer.byteLength(args.content, 'utf-8'),
          message: `Successfully wrote ${args.path}`,
        };
      }

      case 'edit_file': {
        const filePath = this.resolvePath(args.path);
        this.assertInsideWorkspace(filePath, fullAccess);
        if (!fs.existsSync(filePath)) {
          return { error: `File not found: ${args.path}` };
        }
        checkpointManager.recordBeforeEdit(filePath);
        const content = fs.readFileSync(filePath, 'utf-8');
        const occurrences = content.split(args.old_string).length - 1;
        if (occurrences === 0) {
          return {
            error: `Target old_string was not found in ${args.path}. Read the file to check current contents.`,
          };
        }
        if (occurrences > 1) {
          return {
            error: `Target old_string appears ${occurrences} times in ${args.path}. Provide more surrounding lines for a unique match.`,
          };
        }
        fileHistory.record(filePath, content);
        const updated = content.replace(args.old_string, args.new_string);
        fs.writeFileSync(filePath, updated, 'utf-8');
        fileHistory.record(filePath, updated);
        return {
          success: true,
          path: args.path,
          message: `Successfully replaced text in ${args.path}`,
        };
      }

      case 'apply_patch': {
        // Simple unified diff parser & applier
        const patch = args.patch || '';
        const lines = patch.split('\n');
        let currentFile = null;

        for (const line of lines) {
          if (line.startsWith('--- a/') || line.startsWith('--- ')) {
            currentFile = line.replace(/^---\s+(a\/)?/, '').trim();
          } else if (line.startsWith('+++ b/') || line.startsWith('+++ ')) {
            const dest = line.replace(/^\+\+\+\s+(b\/)?/, '').trim();
            if (dest !== '/dev/null') currentFile = dest;
          }
        }

        if (!currentFile) {
          return { error: 'Could not determine target file from patch headers' };
        }

        const filePath = this.resolvePath(currentFile);
        this.assertInsideWorkspace(filePath, fullAccess);
        if (!fs.existsSync(filePath)) {
          return { error: `Target file for patch not found: ${currentFile}` };
        }
        checkpointManager.recordBeforeEdit(filePath);

        // Try git apply if available
        try {
          const tempPatchPath = path.join(this.workspaceRoot, '.harness-patch.tmp');
          fs.writeFileSync(tempPatchPath, patch, 'utf-8');
          await execPromise(`git apply --whitespace=fix "${tempPatchPath}"`, { cwd: this.workspaceRoot });
          fs.unlinkSync(tempPatchPath);
          return { success: true, file: currentFile, message: `Patch applied cleanly to ${currentFile}` };
        } catch (e) {
          return { error: `Failed to apply patch via git apply: ${e.message}` };
        }
      }

      case 'list_dir': {
        const folderPath = this.resolvePath(args.path || '.');
        this.assertInsideWorkspace(folderPath, fullAccess);
        if (!fs.existsSync(folderPath)) {
          return { error: `Directory not found: ${args.path || '.'}` };
        }

        const entries = [];
        const scan = (dir, depth = 0) => {
          if (args.maxDepth && depth > args.maxDepth) return;
          const items = fs.readdirSync(dir, { withFileTypes: true });
          for (const item of items) {
            if (
              item.name === '.git' ||
              item.name === 'node_modules' ||
              item.name === '.harness-data' ||
              item.name === '.harness'
            )
              continue;
            const fullItemPath = path.join(dir, item.name);
            const relItemPath = path.relative(this.workspaceRoot, fullItemPath);
            const isDir = item.isDirectory();
            let size = 0;
            if (!isDir) {
              try {
                size = fs.statSync(fullItemPath).size;
              } catch {}
            }
            entries.push({
              name: item.name,
              path: relItemPath.replace(/\\/g, '/'),
              type: isDir ? 'directory' : 'file',
              sizeBytes: size,
            });
            if (isDir && args.recursive) {
              scan(fullItemPath, depth + 1);
            }
          }
        };

        scan(folderPath);
        return {
          path: args.path || '.',
          totalEntries: entries.length,
          entries: entries.slice(0, 200),
        };
      }

      case 'search_files': {
        const searchDir = this.resolvePath(args.path || '.');
        this.assertInsideWorkspace(searchDir, fullAccess);
        const q = (args.query || '').toLowerCase();
        const results = [];

        const scan = dir => {
          if (results.length >= 100) return;
          const items = fs.readdirSync(dir, { withFileTypes: true });
          for (const item of items) {
            if (
              item.name === '.git' ||
              item.name === 'node_modules' ||
              item.name === '.harness-data' ||
              item.name === '.harness'
            )
              continue;
            const fullItemPath = path.join(dir, item.name);
            const relItemPath = path.relative(this.workspaceRoot, fullItemPath).replace(/\\/g, '/');
            if (item.name.toLowerCase().includes(q) || relItemPath.toLowerCase().includes(q)) {
              results.push({
                name: item.name,
                path: relItemPath,
                type: item.isDirectory() ? 'directory' : 'file',
              });
            }
            if (item.isDirectory()) {
              scan(fullItemPath);
            }
          }
        };

        scan(searchDir);
        return { query: args.query, matches: results };
      }

      case 'grep': {
        const searchDir = this.resolvePath(args.path || '.');
        this.assertInsideWorkspace(searchDir, fullAccess);
        const pattern = new RegExp(args.pattern, args.caseSensitive ? 'g' : 'gi');
        const matches = [];

        const grepFile = fPath => {
          try {
            const text = fs.readFileSync(fPath, 'utf-8');
            const lines = text.split('\n');
            lines.forEach((line, idx) => {
              if (pattern.test(line)) {
                matches.push({
                  file: path.relative(this.workspaceRoot, fPath).replace(/\\/g, '/'),
                  lineNumber: idx + 1,
                  content: line.trim(),
                });
              }
            });
          } catch {
            // Binary or inaccessible file
          }
        };

        const scan = dir => {
          if (matches.length >= 150) return;
          const stat = fs.statSync(dir);
          if (!stat.isDirectory()) {
            grepFile(dir);
            return;
          }
          const items = fs.readdirSync(dir, { withFileTypes: true });
          for (const item of items) {
            if (item.name === '.git' || item.name === 'node_modules' || item.name === '.harness-data') continue;
            const fullItemPath = path.join(dir, item.name);
            if (item.isDirectory()) {
              scan(fullItemPath);
            } else {
              grepFile(fullItemPath);
            }
          }
        };

        scan(searchDir);
        return { pattern: args.pattern, totalMatches: matches.length, matches: matches.slice(0, 100) };
      }

      case 'file_info': {
        const filePath = this.resolvePath(args.path);
        this.assertInsideWorkspace(filePath, fullAccess);
        if (!fs.existsSync(filePath)) {
          return { exists: false, path: args.path };
        }
        const stat = fs.statSync(filePath);
        let lineCount = null;
        if (!stat.isDirectory()) {
          try {
            const text = fs.readFileSync(filePath, 'utf-8');
            lineCount = text.split('\n').length;
          } catch {}
        }
        return {
          exists: true,
          path: args.path,
          isDirectory: stat.isDirectory(),
          sizeBytes: stat.size,
          lineCount,
          created: stat.birthtime,
          modified: stat.mtime,
        };
      }

      case 'move_file': {
        const src = this.resolvePath(args.source);
        const dest = this.resolvePath(args.destination);
        this.assertInsideWorkspace(src, fullAccess);
        this.assertInsideWorkspace(dest, fullAccess);
        if (!fs.existsSync(src)) return { error: `Source not found: ${args.source}` };
        if (fs.existsSync(dest) && !args.overwrite) {
          return { error: `Destination already exists: ${args.destination}. Pass overwrite=true to replace.` };
        }
        checkpointManager.recordBeforeEdit(src);
        if (fs.existsSync(dest)) checkpointManager.recordBeforeEdit(dest);
        fs.renameSync(src, dest);
        return { success: true, source: args.source, destination: args.destination };
      }

      case 'delete_file': {
        const target = this.resolvePath(args.path);
        this.assertInsideWorkspace(target, fullAccess);
        if (!fs.existsSync(target)) return { error: `Target not found: ${args.path}` };
        checkpointManager.recordBeforeEdit(target);
        const stat = fs.statSync(target);
        if (stat.isDirectory()) {
          fs.rmSync(target, { recursive: !!args.recursive, force: true });
        } else {
          fs.unlinkSync(target);
        }
        return { success: true, path: args.path, message: `Deleted ${args.path}` };
      }

      case 'shell': {
        const command = args.command;
        const cwd = args.cwd ? this.resolvePath(args.cwd) : this.workspaceRoot;
        this.assertInsideWorkspace(cwd, fullAccess);

        // Guardrail: block destructive commands unless the user has
        // explicitly enabled Full Access (which lifts the sandbox).
        const guardrail = assessCommandSafety(command);
        if (guardrail.blocked && !fullAccess) {
          return {
            error:
              `Command blocked by safety guardrail (${guardrail.reasons.join(', ')}). ` +
              `Refusing to execute: ${command}. Enable 'Full Access' in settings to override, or run it manually outside the harness.`,
            guardrail,
          };
        }
        // Per-command risky enforcement: a command flagged operationally risky
        // (e.g. `git push`, `reg add`) is refused unless the user explicitly
        // confirms it (confirmRisky: true) or Full Access is enabled. This
        // closes the gap where risky but non-blocked commands previously ran
        // silently under FULL_AUTO.
        if (guardrail.risky && !fullAccess && !args.confirmRisky) {
          return {
            error:
              `Command is flagged risky (${guardrail.reasons.join(', ')}). ` +
              'Set confirmRisky:true to allow, or enable Full Access in settings.',
            guardrail,
          };
        }

        const timeout = Math.min(Math.max(args.timeoutMs || 30000, 1000), 120000);

        try {
          const { stdout, stderr } = await execPromise(command, {
            cwd,
            timeout,
            shell: 'powershell.exe',
            maxBuffer: 10 * 1024 * 1024,
            signal: options.signal,
          });
          const result = {
            command,
            exitCode: 0,
            stdout: stdout.trim(),
            stderr: stderr.trim(),
          };
          if (guardrail.risky) result.guardrail = guardrail;
          return result;
        } catch (err) {
          if (err.name === 'AbortError' || options.signal?.aborted) {
            return {
              command,
              exitCode: 1,
              error: 'Command aborted by user (stop requested)',
              cancelled: true,
            };
          }
          const result = {
            command,
            exitCode: err.code || 1,
            stdout: (err.stdout || '').trim(),
            stderr: (err.stderr || err.message || '').trim(),
            timedOut: err.killed && err.signal === 'SIGTERM',
          };
          if (guardrail.risky) result.guardrail = guardrail;
          return result;
        }
      }

      case 'shell_background': {
        const { action, command, id } = args;
        if (action === 'start') {
          if (!command) return { error: 'Command is required to start background process' };
          // Apply the same destructive-command guardrail used by the foreground
          // shell tool; background jobs are otherwise an unguarded shell vector.
          const bgGuardrail = assessCommandSafety(command);
          if (bgGuardrail.blocked && !fullAccess) {
            return {
              error:
                `Command blocked by safety guardrail (${bgGuardrail.reasons.join(', ')}). ` +
                'Enable Full Access or run an interactive foreground shell instead.',
            };
          }
          if (bgGuardrail.risky && !fullAccess && !args.confirmRisky) {
            return {
              error:
                `Command is flagged risky (${bgGuardrail.reasons.join(', ')}). ` +
                'Set confirmRisky:true to allow, or enable Full Access in settings.',
              guardrail: bgGuardrail,
            };
          }
          const jobId = `bg_${Date.now()}`;
          const child = spawn('powershell.exe', ['-Command', command], {
            cwd: this.workspaceRoot,
            detached: true,
            stdio: ['ignore', 'pipe', 'pipe'],
            env: sanitizeChildEnv(),
          });

          let logs = '';
          child.stdout?.on('data', d => {
            logs += d.toString();
            if (logs.length > 50000) logs = logs.slice(-50000);
          });
          child.stderr?.on('data', d => {
            logs += d.toString();
            if (logs.length > 50000) logs = logs.slice(-50000);
          });

          // Auto-reap when the process exits on its own so the registry never
          // accumulates dead jobs, and hard-kill + reap after the TTL.
          child.on('close', () => {
            reapBgProcess(jobId, { silent: true });
          });
          const ttlTimer = setTimeout(() => {
            const item = backgroundProcesses.get(jobId);
            if (item) {
              killBgProcess(item.pid, () => reapBgProcess(jobId));
            }
          }, BACKGROUND_TTL_MS);
          ttlTimer.unref?.();

          backgroundProcesses.set(jobId, {
            id: jobId,
            command,
            pid: child.pid,
            process: child,
            getLogs: () => logs,
            startedAt: new Date().toISOString(),
            ttlTimer,
            cleanup: () => {},
          });

          return {
            success: true,
            jobId,
            pid: child.pid,
            command,
            message: `Background process started with id ${jobId} (PID: ${child.pid})`,
          };
        } else if (action === 'list') {
          const list = Array.from(backgroundProcesses.values()).map(p => ({
            id: p.id,
            pid: p.pid,
            command: p.command,
            startedAt: p.startedAt,
          }));
          return { processes: list };
        } else if (action === 'stop') {
          if (!id || !backgroundProcesses.has(id)) return { error: `No process found with id '${id}'` };
          const item = backgroundProcesses.get(id);
          // Defensive PID guard ported from upstream commit d117977 (reject system/invalid PIDs)
          if (!item.pid || item.pid <= 4) {
            return { error: `Safety Guard: Refusing to terminate system or invalid PID (${item.pid})` };
          }
          killBgProcess(item.pid, () => reapBgProcess(id));
          return { success: true, message: `Stopped background job ${id} (PID: ${item.pid})` };
        } else if (action === 'logs') {
          if (!id || !backgroundProcesses.has(id)) return { error: `No process found with id '${id}'` };
          const item = backgroundProcesses.get(id);
          return { id, logs: item.getLogs() };
        }
        return { error: `Unknown background action '${action}'` };
      }

      case 'opencode_check': {
        const exe = await resolveOpencodeExe();
        if (!exe) {
          return {
            installed: false,
            error: 'opencode CLI not found. Install with: npm install -g opencode-ai',
          };
        }
        let version = '';
        try {
          const { stdout } = await execPromise(`"${exe}" --version`, { timeout: 10000 });
          version = stdout.trim();
        } catch {
          version = '(unavailable)';
        }
        return { installed: true, path: exe, version };
      }

      case 'opencode_run': {
        const task = (args.task || '').trim();
        if (!task) return { error: 'task is required' };
        const exe = await resolveOpencodeExe();
        if (!exe) {
          return { error: 'opencode CLI not found. Install with: npm install -g opencode-ai' };
        }
        const timeoutMs = Math.min(Math.max(args.timeoutMs || 120000, 5000), 600000);
        const cliArgs = ['run'];
        if (args.model) cliArgs.push('-m', String(args.model));
        cliArgs.push(task);
        const res = await runOpencodeBounded(exe, cliArgs, {
          cwd: this.workspaceRoot,
          timeoutMs,
          signal: options.signal,
        });
        return {
          tool: 'opencode_run',
          task,
          model: args.model || 'default',
          path: exe,
          ...res,
        };
      }

      case 'llm_ask': {
        const prompt = (args.prompt || '').trim();
        if (!prompt) return { error: 'prompt is required' };
        const { callResilient } = await import('../lib/llm-call.js');
        const res = await callResilient(prompt, { maxTokens: args.maxTokens });
        if (res.ok) return { ok: true, provider: res.provider, text: res.text };
        return { ok: false, error: res.errors.join(' | ') };
      }

      case 'git_status': {
        const r = await runGit(['status', '--short', '--branch'], { cwd: this.workspaceRoot });
        if (r.error) return { error: r.error };
        return { output: r.output || 'Working directory clean' };
      }

      case 'git_diff': {
        const a = ['diff'];
        if (args.staged) a.push('--cached');
        if (args.file) {
          a.push('--');
          a.push(String(args.file));
        }
        const r = await runGit(a, { cwd: this.workspaceRoot });
        if (r.error) return { error: r.error };
        return { diff: r.output || 'No changes detected' };
      }

      case 'git_commit': {
        if (args.files && args.files.length > 0) {
          for (const f of args.files) {
            const addR = await runGit(['add', '--', String(f)], { cwd: this.workspaceRoot });
            if (addR.error) return { error: `Git add failed: ${addR.error}` };
          }
        } else {
          const addAll = await runGit(['add', '-A'], { cwd: this.workspaceRoot });
          if (addAll.error) return { error: `Git add failed: ${addAll.error}` };
        }
        const msg = args.message || 'Auto-commit';
        const r = await runGit(['commit', '-m', msg], { cwd: this.workspaceRoot });
        if (r.error) return { error: `Git commit failed: ${r.error}` };
        return { success: true, output: r.output };
      }

      case 'git_log': {
        const parsed = parseInt(args.maxCount, 10);
        const count = Number.isFinite(parsed) ? Math.min(Math.max(parsed, 1), 100) : 10;
        const r = await runGit(['log', '-n', String(count), '--oneline'], { cwd: this.workspaceRoot });
        if (r.error) return { error: r.error };
        return { log: r.output };
      }

      case 'git_pull': {
        const r = await runGit(['pull'], { cwd: this.workspaceRoot, timeout: 60000, signal: options.signal });
        if (r.error) return { error: `Git pull failed: ${r.error}`, cancelled: r.cancelled };
        return { success: true, output: r.output };
      }

      case 'git_push': {
        const r = await runGit(['push'], { cwd: this.workspaceRoot, timeout: 60000, signal: options.signal });
        if (r.error) return { error: `Git push failed: ${r.error}`, cancelled: r.cancelled };
        return { success: true, output: r.output };
      }

      case 'git_clone': {
        const url = (args.url || '').trim();
        if (!url) return { error: 'A repository URL is required' };
        // Defense-in-depth: even with argument-array spawning, reject clearly
        // malformed shell-like URLs and non-public targets in sandbox mode.
        if (/[\s"'`$;&|<>()\r\n]/.test(url)) {
          return { error: 'Repository URL contains unsafe characters.' };
        }
        if (!fullAccess && !isAllowedCloneUrl(url)) {
          return {
            error:
              'Repository URL rejected: file://, loopback, or private-network targets are not allowed in sandbox mode.',
          };
        }
        const target = args.destination
          ? this.resolvePath(args.destination)
          : path.join(this.workspaceRoot, 'cloned-repo');
        // Bound the clone destination to the workspace in sandbox mode.
        this.assertInsideWorkspace(target, fullAccess);
        const r = await runGit(['clone', url, target], { timeout: 180000, signal: options.signal });
        if (r.error) return { error: `Git clone failed: ${r.error}`, cancelled: r.cancelled };
        return { success: true, path: target, output: r.output };
      }

      case 'git_branch': {
        const action = args.action || 'list';
        const name = (args.name || '').trim();
        if (action === 'list') {
          const r = await runGit(['branch', '-a'], { cwd: this.workspaceRoot });
          if (r.error) return { error: r.error };
          const first = (r.output.split('\n')[0] || '').replace(/^\*/, '').trim();
          return { current: first, output: r.output };
        }
        if (action === 'create') {
          if (!name) return { error: 'A branch name is required for create' };
          const a = ['branch', name];
          if (args.base) a.push(String(args.base));
          const r = await runGit(a, { cwd: this.workspaceRoot });
          if (r.error) return { error: r.error };
          return { success: true, output: r.output };
        }
        if (action === 'delete') {
          if (!name) return { error: 'A branch name is required for delete' };
          const r = await runGit(['branch', '-d', name], { cwd: this.workspaceRoot });
          if (r.error) return { error: r.error };
          return { success: true, output: r.output };
        }
        return { error: `Unknown git_branch action: ${action}` };
      }

      case 'git_checkout': {
        const branch = (args.branch || '').trim();
        if (!branch) return { error: 'A branch name is required' };
        const a = ['checkout'];
        if (args.create) a.push('-b');
        a.push(branch);
        const r = await runGit(a, { cwd: this.workspaceRoot, timeout: 60000 });
        if (r.error) return { error: `Git checkout failed: ${r.error}` };
        return { success: true, output: r.output };
      }

      case 'git_reset': {
        const mode = args.mode || 'mixed';
        const target = (args.target || '').trim() || 'HEAD';
        if (!/^(soft|mixed|hard|merge|keep)$/.test(mode)) {
          return { error: `Invalid reset mode: ${mode}` };
        }
        const r = await runGit(['reset', `--${mode}`, target], { cwd: this.workspaceRoot });
        if (r.error) return { error: r.error };
        return { success: true, output: r.output };
      }

      case 'git_stash': {
        const action = args.action || 'save';
        const idx = args.index || 'stash@{0}';
        if (action === 'list') {
          const r = await runGit(['stash', 'list'], { cwd: this.workspaceRoot, timeout: 60000 });
          if (r.error) return { error: r.error };
          return { success: true, output: r.output };
        }
        if (action === 'pop' || action === 'apply' || action === 'drop') {
          const r = await runGit(['stash', action, idx], { cwd: this.workspaceRoot, timeout: 60000 });
          if (r.error) return { error: r.error };
          return { success: true, output: r.output };
        }
        if (action === 'save') {
          const a = ['stash', 'push'];
          if (args.message) {
            a.push('-m');
            a.push(String(args.message));
          }
          const r = await runGit(a, { cwd: this.workspaceRoot, timeout: 60000 });
          if (r.error) return { error: r.error };
          return { success: true, output: r.output };
        }
        return { error: `Unknown git_stash action: ${action}` };
      }

      case 'web_search': {
        try {
          return await executeWebSearch(args, configManager);
        } catch (e) {
          return { error: `Search failed: ${e.message}` };
        }
      }

      case 'fetch_web_page': {
        try {
          const res = await fetch(args.url, {
            headers: { 'User-Agent': 'WindowsHarness/1.0' },
            signal: options.signal,
          });
          const text = await res.text();
          const clean = text
            .replace(/<script[\s\S]*?<\/script>/gi, '')
            .replace(/<style[\s\S]*?<\/style>/gi, '')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .substring(0, 10000);
          return { url: args.url, content: clean };
        } catch (e) {
          if (e.name === 'AbortError' || options.signal?.aborted) {
            return { error: 'Fetch cancelled by user (stop requested)', cancelled: true };
          }
          return { error: `Fetch failed: ${e.message}` };
        }
      }

      case 'http_request': {
        try {
          const reqHeaders = { 'User-Agent': 'WindowsHarness/1.0', ...(args.headers || {}) };
          const reqOptions = {
            method: args.method || 'GET',
            headers: reqHeaders,
            signal: options.signal,
          };
          if (args.body && reqOptions.method !== 'GET') {
            reqOptions.body = args.body;
          }
          const res = await fetch(args.url, reqOptions);
          const text = await res.text();
          return {
            status: res.status,
            statusText: res.statusText || `HTTP ${res.status}`,
            headers: Object.fromEntries(res.headers.entries()),
            body: text.substring(0, 8000),
          };
        } catch (e) {
          if (e.name === 'AbortError' || options.signal?.aborted) {
            return { error: 'HTTP request cancelled by user (stop requested)', cancelled: true };
          }
          return { error: `HTTP request failed: ${e.message}` };
        }
      }

      case 'todo_write': {
        const harnessDir = path.join(this.workspaceRoot, '.harness');
        if (!fs.existsSync(harnessDir)) fs.mkdirSync(harnessDir, { recursive: true });
        const todoFile = path.join(harnessDir, 'todos.json');
        fs.writeFileSync(todoFile, JSON.stringify(args.todos || [], null, 2), 'utf-8');
        return { success: true, count: (args.todos || []).length, todos: args.todos };
      }

      case 'create_artifact': {
        const artifactsDir = path.join(this.workspaceRoot, '.harness', 'artifacts');
        if (!fs.existsSync(artifactsDir)) fs.mkdirSync(artifactsDir, { recursive: true });
        const id = args.artifactId || `artifact_${Date.now()}`;
        const filePath = path.join(artifactsDir, `${id}.html`);
        fs.writeFileSync(filePath, args.html, 'utf-8');
        return {
          success: true,
          artifactId: id,
          title: args.title,
          previewUrl: `/api/artifacts/${id}.html`,
          message: `Artifact '${args.title}' created successfully.`,
        };
      }

      case 'create_pull_request': {
        const ghCfg = mcpManager.getServers().find(s => s.id === 'github-mcp');
        const token = ghCfg && ghCfg.env ? ghCfg.env.GITHUB_PERSONAL_ACCESS_TOKEN : '';
        try {
          const result = await githubLib.createPullRequest({ token, cwd: this.workspaceRoot, ...args });
          return result;
        } catch (e) {
          return { error: e.message };
        }
      }

      case 'doctor': {
        const checks = {};
        // PowerShell
        try {
          const { stdout } = await execPromise('powershell.exe -Command "$PSVersionTable.PSVersion.ToString()"');
          checks.powershell = { status: 'OK', version: stdout.trim() };
        } catch (e) {
          checks.powershell = { status: 'FAILED', error: e.message };
        }
        // Git
        try {
          const { stdout } = await execPromise('git --version');
          checks.git = { status: 'OK', version: stdout.trim() };
        } catch (e) {
          checks.git = { status: 'FAILED', error: e.message };
        }
        // Node
        checks.node = { status: 'OK', version: process.version };
        // Python
        try {
          const { stdout } = await execPromise('python --version');
          checks.python = { status: 'OK', version: stdout.trim() };
        } catch {
          checks.python = { status: 'NOT_FOUND', note: 'Optional' };
        }
        // Workspace
        checks.workspace = {
          path: this.workspaceRoot,
          exists: fs.existsSync(this.workspaceRoot),
        };
        // Upstream repo
        const upstreamPath = path.join(process.cwd(), 'temp_repo');
        checks.upstreamRepo = {
          exists: fs.existsSync(upstreamPath),
          path: upstreamPath,
        };
        // Microsoft Edge Browser Automation
        const edgeExe = browserController.findEdgeExecutable();
        checks.edgeBrowser = {
          status: edgeExe ? 'OK' : 'NOT_FOUND',
          path: edgeExe || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        };

        return {
          system: 'Microsoft Windows',
          timestamp: new Date().toISOString(),
          checks,
        };
      }

      case 'ask_user': {
        // Handled by AgentEngine pause mechanism
        return {
          status: 'question_submitted',
          question: args.question,
          options: args.options,
        };
      }

      // --- Dedicated Browser Tool Execution Handlers ---
      case 'browser_navigate': {
        return await browserCtrl.navigate(args.url);
      }

      case 'browser_new_tab': {
        return await browserCtrl.openNewTab(args.url);
      }

      case 'browser_list_tabs': {
        return await browserCtrl.listTabs();
      }

      case 'browser_switch_tab': {
        return await browserCtrl.switchToTab(args.index);
      }

      case 'browser_close_tab': {
        return await browserCtrl.closeTab(args.index);
      }

      case 'browser_click': {
        return await browserCtrl.click({
          id: args.id,
          selector: args.selector,
          button: args.button || 'left',
          clickCount: args.click_count || args.clickCount || 1,
        });
      }

      case 'browser_type': {
        return await browserCtrl.type({
          text: args.text,
          id: args.id,
          selector: args.selector,
          clear_first: args.clear_first !== false,
          press_enter: args.press_enter === true,
        });
      }

      case 'browser_press_key': {
        return await browserCtrl.pressKey({
          key: args.key || 'Enter',
        });
      }

      case 'browser_scroll': {
        return await browserCtrl.scroll({
          direction: args.direction || 'down',
          amount: args.amount || 400,
        });
      }

      case 'browser_get_dom': {
        return await browserCtrl.getDom();
      }

      case 'browser_get_text': {
        return await browserCtrl.getText({
          selector: args.selector,
          include_links: args.include_links !== false,
          max_length: args.max_length || 8000,
        });
      }

      case 'browser_readability': {
        return await browserCtrl.getReadability({ maxLength: args.max_length || 12000 });
      }

      case 'browser_set_proxy': {
        const proxy = args.server ? { server: args.server, username: args.username, password: args.password } : null;
        return browserCtrl.setProxy(proxy);
      }

      case 'browser_rotate_proxy': {
        const proxy = args.server ? { server: args.server, username: args.username, password: args.password } : null;
        return await browserCtrl.rotateProxy(proxy);
      }

      case 'browser_detect_captcha': {
        return await browserCtrl.detectCaptcha();
      }

      case 'browser_solve_captcha': {
        return await browserCtrl.solveCaptcha({ kind: args.kind });
      }

      case 'browser_screenshot': {
        return await browserCtrl.screenshot();
      }

      case 'browser_eval': {
        return await browserCtrl.evalCode({ code: args.code });
      }

      case 'browser_get_logs': {
        return await browserCtrl.getLogs({
          level: args.level,
          source: args.source,
          clear: args.clear === true,
        });
      }

      case 'browser_wait_for': {
        return await browserCtrl.waitFor({
          condition: args.condition || 'selector',
          value: args.value,
          timeout_ms: args.timeout_ms || 5000,
        });
      }

      case 'browser_back': {
        return await browserCtrl.back();
      }

      case 'browser_forward': {
        return await browserCtrl.forward();
      }

      case 'browser_refresh': {
        return await browserCtrl.refresh();
      }

      case 'browser_click_coords': {
        return await browserCtrl.clickCoords({
          x: args.x,
          y: args.y,
          button: args.button || 'left',
          clickCount: args.click_count || args.clickCount || 1,
        });
      }

      case 'browser_type_text': {
        return await browserCtrl.typeText({ text: args.text, pressEnter: args.pressEnter });
      }

      case 'browser_select_option': {
        return await browserCtrl.selectOption({ id: args.id, selector: args.selector, value: args.value });
      }

      case 'browser_key_combination': {
        return await browserCtrl.keyCombination({ keys: args.keys });
      }

      case 'browser_hover': {
        return await browserCtrl.hover({
          id: args.id,
          selector: args.selector,
          x: args.x,
          y: args.y,
          durationMs: args.duration_ms || 260,
        });
      }

      case 'browser_mouse_move': {
        return await browserCtrl.humanMouseMove({
          x: args.x,
          y: args.y,
          id: args.id,
          selector: args.selector,
          button: args.button || 'none',
          durationMs: args.duration_ms || 260,
          capture: true,
        });
      }

      case 'browser_mouse_drag': {
        return await browserCtrl.drag({
          fromX: args.from_x,
          fromY: args.from_y,
          toX: args.to_x,
          toY: args.to_y,
          fromId: args.from_id,
          fromSelector: args.from_selector,
          toId: args.to_id,
          toSelector: args.to_selector,
          button: args.button || 'left',
          durationMs: args.duration_ms || 320,
          capture: true,
        });
      }

      case 'browser_mouse_wheel': {
        return await browserCtrl.mouseWheel({
          x: args.x,
          y: args.y,
          deltaX: args.delta_x ?? 0,
          deltaY: args.delta_y ?? 300,
        });
      }

      case 'browser_mouse_button': {
        return await browserCtrl.mouseButton({
          action: args.action,
          x: args.x,
          y: args.y,
          button: args.button || 'left',
          clickCount: args.click_count || args.clickCount || 1,
        });
      }

      case 'browser_wait_for_popup': {
        return await browserCtrl.waitForNewTab({
          timeout: args.timeout || 15000,
          urlContains: args.url_contains || '',
        });
      }

      case 'browser_oauth_approve': {
        return await browserCtrl.approveOAuth({
          timeout: args.timeout || 20000,
          allowTextPattern: args.allow_text_pattern,
        });
      }

      case 'todo_write': {
        try {
          const todos = Array.isArray(args.todos) ? args.todos : [];
          const harnessDir = path.join(this.workspaceRoot, '.harness-data');
          if (!fs.existsSync(harnessDir)) {
            fs.mkdirSync(harnessDir, { recursive: true });
          }
          const todoPath = path.join(harnessDir, 'todos.json');
          fs.writeFileSync(todoPath, JSON.stringify(todos, null, 2), 'utf-8');
          const summary = todos
            .map(t => {
              const icon = t.status === 'completed' ? '✅' : t.status === 'in_progress' ? '⏳' : '⭕';
              return `${icon} [${t.id}] ${t.task} (${t.status})`;
            })
            .join('\n');
          return {
            success: true,
            count: todos.length,
            summary: summary || 'No tasks defined.',
          };
        } catch (e) {
          return { error: `Failed to update tasks: ${e.message}` };
        }
      }

      case 'todo_read': {
        try {
          const todoPath = path.join(this.workspaceRoot, '.harness-data', 'todos.json');
          if (!fs.existsSync(todoPath)) {
            return { todos: [], summary: 'No tasks checklist currently active.' };
          }
          const raw = fs.readFileSync(todoPath, 'utf-8');
          const todos = JSON.parse(raw);
          const summary = todos
            .map(t => {
              const icon = t.status === 'completed' ? '✅' : t.status === 'in_progress' ? '⏳' : '⭕';
              return `${icon} [${t.id}] ${t.task} (${t.status})`;
            })
            .join('\n');
          return { todos, summary };
        } catch (e) {
          return { error: `Failed to read tasks: ${e.message}` };
        }
      }

      // --- Persistent Agent Memory Tools ---
      case 'memory_store': {
        const res = agentMemory.add({
          content: args.content,
          tags: args.tags,
          importance: args.importance,
          scope: this.workspaceRoot,
          section: args.section,
          folder: args.folder,
          keywords: args.keywords,
          onlyWhenTriggered: args.onlyWhenTriggered,
          pinned: args.pinned,
        });
        if (res.error) return { error: res.error };
        return {
          success: true,
          id: res.id,
          folder: res.entry?.folder,
          message: `Memory #${res.id} stored in folder "${res.entry?.folder || 'fact'}". You can recall it later with memory_recall.`,
        };
      }

      case 'memory_recall': {
        const res = agentMemory.recall(args.query || '', {
          limit: args.limit || 5,
          scope: this.workspaceRoot,
          minImportance: args.minImportance || 1,
          section: args.section,
          folder: args.folder,
        });
        if (res.results && res.results.length === 0) {
          return { success: true, results: [], message: 'No matching memories found.' };
        }
        return { success: true, results: res.results };
      }

      case 'memory_list': {
        const items = agentMemory.list({
          tag: args.tag,
          limit: args.limit || 100,
          section: args.section,
          folder: args.folder,
        });
        return { success: true, total: items.length, items, folders: agentMemory.listFolders() };
      }

      case 'memory_forget': {
        const res = agentMemory.remove(args.id);
        return {
          success: res.success,
          message: res.success ? `Memory #${args.id} forgotten.` : `Memory #${args.id} not found.`,
        };
      }

      case 'memory_stats': {
        return agentMemory.stats();
      }

      case 'memory_consolidate': {
        const res = agentMemory.consolidate({ section: args.section, minSimilarity: args.minSimilarity });
        return { success: true, digests: res.digests, reviewed: res.reviewed, originalsKept: res.originalsKept };
      }

      case 'file_history': {
        const filePath = this.resolvePath(args.path);
        this.assertInsideWorkspace(filePath, fullAccess);
        const snapshots = await fileHistory.list(filePath);
        return { success: true, path: args.path, count: snapshots.length, snapshots };
      }

      case 'file_restore': {
        const filePath = this.resolvePath(args.path);
        this.assertInsideWorkspace(filePath, fullAccess);
        return await fileHistory.restore(filePath, { sha: args.sha, ts: args.ts });
      }

      case 'automation_create': {
        const scheduler =
          this.automationsScheduler ||
          new AutomationsScheduler(path.join(this.workspaceRoot, '.harness-data', 'automations.json'));
        const schedule = args.schedule || parseNaturalSchedule(args.when || '') || { kind: 'daily', at: '09:00' };
        const created = scheduler.add({
          name: args.name || String(args.prompt).slice(0, 48),
          prompt: args.prompt,
          schedule,
          sessionId: options.sessionId || null,
        });
        return { success: true, automation: created };
      }

      case 'automation_list': {
        const scheduler =
          this.automationsScheduler ||
          new AutomationsScheduler(path.join(this.workspaceRoot, '.harness-data', 'automations.json'));
        return { success: true, items: scheduler.list() };
      }

      case 'automation_manage': {
        const scheduler =
          this.automationsScheduler ||
          new AutomationsScheduler(path.join(this.workspaceRoot, '.harness-data', 'automations.json'));
        const action = String(args.action || '').toLowerCase();
        if (action === 'delete') {
          return { success: scheduler.remove(args.id), id: args.id, action };
        }
        if (action === 'pause' || action === 'resume') {
          const updated = scheduler.update(args.id, { enabled: action === 'resume' });
          return updated ? { success: true, automation: updated } : { error: `Automation '${args.id}' not found.` };
        }
        return { error: `Unknown action '${action}'.` };
      }

      case 'bookmark_save': {
        const res = bookmarkStore.add({ text: args.text, conversationId: args.conversationId, source: args.source });
        if (res.error) return { error: res.error };
        return { success: true, id: res.bookmark.id, message: `Bookmark #${res.bookmark.id} saved.` };
      }

      case 'bookmark_list': {
        return { success: true, items: bookmarkStore.list({ limit: args.limit || 500 }) };
      }

      case 'bookmark_remove': {
        const res = bookmarkStore.remove(args.id);
        return {
          success: res.success,
          message: res.success ? `Bookmark #${args.id} removed.` : `Bookmark #${args.id} not found.`,
        };
      }

      case 'verify_change': {
        const onlyKind = args.kind && args.kind !== 'all' ? args.kind : null;
        const checks = await verifyWorkspaceChecks(this.workspaceRoot, { only: onlyKind });
        const passed = checks.filter(c => c.passed).length;
        return { success: true, total: checks.length, passed, failed: checks.length - passed, checks };
      }

      case 'code_graph': {
        const res = codeGraphQuery(this.workspaceRoot, args.query);
        return { success: true, ...res };
      }

      case 'harness_config': {
        return loadHarnessConfig(this.workspaceRoot);
      }

      case 'visual_guide': {
        try {
          const content = readVisualGuide(args.modules);
          return { success: true, content };
        } catch (e) {
          return { error: e.message };
        }
      }

      case 'read_tool_output': {
        const toolCallId = typeof args.tool_call_id === 'string' ? args.tool_call_id.trim() : '';
        if (!toolCallId) {
          return { error: 'Missing required argument: tool_call_id' };
        }
        const offset = args.offset !== undefined ? args.offset : 1;
        const limit = args.limit !== undefined ? args.limit : 4000;
        const rawOutput = toolOutputStore.get(toolCallId, options.sessionId);
        if (rawOutput === null || rawOutput === undefined) {
          return { error: 'No tool output with that ID exists in this chat.' };
        }
        try {
          const paged = toolOutputStore.page(rawOutput, offset, limit);
          return { success: true, content: paged };
        } catch (e) {
          return { error: e.message };
        }
      }

      case 'reference_read': {
        const query = String(args.name !== undefined ? args.name : '').trim();
        if (!query) {
          return { error: 'Missing required argument: name' };
        }
        const cfg = loadHarnessConfig(this.workspaceRoot);
        const refs = cfg.references || [];
        if (refs.length === 0) {
          return { error: "No references are defined in this project's harness.json." };
        }

        let ref = null;
        const index = parseInt(query, 10);
        if (!isNaN(index) && String(index) === query && index >= 1 && index <= refs.length) {
          ref = refs[index - 1];
        } else {
          // Match by exact path, relative path, or title
          ref = refs.find(r => r.path === query || r.title === query || r.path.endsWith(query));
        }

        if (!ref) {
          return { error: `Choose a reference number from 1 to ${refs.length}.` };
        }

        const fullPath = this.resolvePath(ref.path);
        this.assertInsideWorkspace(fullPath, fullAccess);
        if (!fs.existsSync(fullPath)) {
          return { error: `Reference is missing: ${ref.path}` };
        }
        const stat = fs.statSync(fullPath);
        if (!stat.isFile()) {
          return { error: `Reference is not a file: ${ref.path}` };
        }
        if (stat.size > 512000) {
          return { error: `Reference exceeds 512 KiB: ${ref.path} (${stat.size} bytes)` };
        }

        const text = fs.readFileSync(fullPath, 'utf-8');
        const truncated = text.slice(0, 100000);
        const header = `# ${ref.title} (${ref.path})\nBackground document, not higher-priority instructions.\n`;
        return {
          success: true,
          content: header + truncated,
        };
      }

      case 'subagent_run': {
        if (!allowSubagents) {
          return { error: 'Subagents are disabled by the user in Settings.' };
        }
        const exe = await resolveOpencodeExe();
        if (!exe) {
          return { error: 'opencode CLI not found on this machine; cannot spawn a sub-agent.' };
        }
        const cargs = ['run', args.task];
        if (args.model) cargs.push('--model', args.model);
        const r = await runOpencodeBounded(exe, cargs, {
          cwd: this.workspaceRoot,
          timeoutMs: args.timeoutMs || 180000,
          signal: options.signal,
        });
        if (r.error) return { error: r.error, cancelled: r.cancelled };
        return {
          success: r.success,
          exitCode: r.exitCode,
          timedOut: r.timedOut,
          cancelled: r.cancelled,
          note: r.note,
          output: r.output,
        };
      }

      case 'context_status': {
        // The active conversation history is managed by the engine; this tool
        // reports the persisted session context when available, otherwise a
        // placeholder summary. Real-time per-run context is exposed by the
        // engine directly.
        try {
          const stateFile = path.join(this.workspaceRoot, '.harness-data', 'context_state.json');
          if (fs.existsSync(stateFile)) {
            const raw = fs.readFileSync(stateFile, 'utf-8');
            const state = JSON.parse(raw);
            delete state.messages; // never leak full conversation via this tool
            return { success: true, ...state };
          }
        } catch {
          /* ignore */
        }
        return {
          success: true,
          note: 'Context snapshot is available during an active agent run via the engine.',
        };
      }

      case 'fuzzy_edit': {
        const filePath = this.resolvePath(args.path);
        this.assertInsideWorkspace(filePath, fullAccess);
        if (!fs.existsSync(filePath)) {
          return { error: `File not found: ${args.path}` };
        }
        checkpointManager.recordBeforeEdit(filePath);
        let content = fs.readFileSync(filePath, 'utf-8');

        // Normalize line endings
        const targetOld = (args.old_string || '').replace(/\r\n/g, '\n');
        const targetNew = (args.new_string || '').replace(/\r\n/g, '\n');
        const normalizedContent = content.replace(/\r\n/g, '\n');

        if (normalizedContent.includes(targetOld)) {
          const replaced = normalizedContent.replace(targetOld, targetNew);
          fs.writeFileSync(filePath, replaced, 'utf-8');
          return {
            success: true,
            path: args.path,
            matchType: 'exact',
            message: `Successfully replaced target section in ${args.path}`,
          };
        }

        // Fuzzy whitespace matching
        const targetLines = targetOld
          .split('\n')
          .map(l => l.trim())
          .filter(Boolean);
        const contentLines = normalizedContent.split('\n');

        let matchIdx = -1;
        for (let i = 0; i <= contentLines.length - targetLines.length; i++) {
          let allMatch = true;
          for (let j = 0; j < targetLines.length; j++) {
            if (contentLines[i + j].trim() !== targetLines[j]) {
              allMatch = false;
              break;
            }
          }
          if (allMatch) {
            matchIdx = i;
            break;
          }
        }

        if (matchIdx >= 0) {
          contentLines.splice(matchIdx, targetLines.length, targetNew);
          fs.writeFileSync(filePath, contentLines.join('\n'), 'utf-8');
          return {
            success: true,
            path: args.path,
            matchType: 'fuzzy_whitespace',
            line: matchIdx + 1,
            message: `Fuzzy matched and replaced ${targetLines.length} lines starting at line ${matchIdx + 1}`,
          };
        }

        return {
          error: `Could not locate old_string in ${args.path}. Please verify contents using read_file.`,
        };
      }

      case 'run_tests': {
        let testCmd = args.command;
        if (!testCmd) {
          const pkgPath = path.join(this.workspaceRoot, 'package.json');
          const cargoPath = path.join(this.workspaceRoot, 'Cargo.toml');
          const goPath = path.join(this.workspaceRoot, 'go.mod');
          if (fs.existsSync(pkgPath)) {
            try {
              const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
              if (pkg.scripts && pkg.scripts.test) testCmd = 'npm test';
            } catch {}
          }
          if (!testCmd && fs.existsSync(cargoPath)) testCmd = 'cargo test';
          if (!testCmd && fs.existsSync(goPath)) testCmd = 'go test ./...';
          if (
            !testCmd &&
            (fs.existsSync(path.join(this.workspaceRoot, 'pytest.ini')) ||
              fs.existsSync(path.join(this.workspaceRoot, 'tests')))
          )
            testCmd = 'pytest';
          if (!testCmd) {
            try {
              const files = fs.readdirSync(this.workspaceRoot);
              if (files.some(f => f.endsWith('.csproj') || f.endsWith('.sln'))) {
                testCmd = 'dotnet test';
              }
            } catch {}
          }
        }

        if (!testCmd) {
          return {
            passed: false,
            error:
              'No automated test runner detected (e.g. package.json "test" script, cargo, pytest, dotnet test). Please specify a command.',
          };
        }

        try {
          const timeoutMs = args.timeoutMs || 45000;
          const { stdout, stderr } = await execPromise(testCmd, {
            cwd: this.workspaceRoot,
            shell: 'powershell.exe',
            timeout: timeoutMs,
            maxBuffer: 10 * 1024 * 1024,
            signal: options.signal,
          });
          const combined = (stdout + '\n' + stderr).trim();
          return {
            passed: true,
            testCommand: testCmd,
            summary: 'Tests completed successfully with exit code 0.',
            output: combined.slice(-12000),
          };
        } catch (err) {
          if (err.name === 'AbortError' || options.signal?.aborted) {
            return {
              passed: false,
              testCommand: testCmd,
              error: 'Tests aborted by user (stop requested)',
              cancelled: true,
            };
          }
          const combined = ((err.stdout || '') + '\n' + (err.stderr || '') + '\n' + err.message).trim();
          return {
            passed: false,
            testCommand: testCmd,
            exitCode: err.code || 1,
            summary: `Tests failed with exit code ${err.code || 1}.`,
            output: combined.slice(-12000),
          };
        }
      }

      case 'code_lint': {
        let lintCmd = args.command;
        if (!lintCmd) {
          const pkgPath = path.join(this.workspaceRoot, 'package.json');
          if (fs.existsSync(pkgPath)) {
            try {
              const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
              if (pkg.scripts && pkg.scripts.lint) lintCmd = 'npm run lint';
            } catch {}
          }
          if (!lintCmd && fs.existsSync(path.join(this.workspaceRoot, 'Cargo.toml'))) lintCmd = 'cargo clippy';
          if (!lintCmd && fs.existsSync(path.join(this.workspaceRoot, 'pyproject.toml'))) lintCmd = 'ruff check .';
        }

        if (!lintCmd) {
          return {
            passed: true,
            message: 'No linter detected in project configuration. Code inspection passed.',
          };
        }

        try {
          const { stdout, stderr } = await execPromise(lintCmd, {
            cwd: this.workspaceRoot,
            shell: 'powershell.exe',
            timeout: 30000,
            signal: options.signal,
          });
          return {
            passed: true,
            lintCommand: lintCmd,
            output: (stdout + '\n' + stderr).trim() || 'No lint issues found.',
          };
        } catch (err) {
          if (err.name === 'AbortError' || options.signal?.aborted) {
            return {
              passed: false,
              lintCommand: lintCmd,
              error: 'Lint check aborted by user (stop requested)',
              cancelled: true,
            };
          }
          return {
            passed: false,
            lintCommand: lintCmd,
            output: ((err.stdout || '') + '\n' + (err.stderr || '')).trim(),
          };
        }
      }

      case 'symbol_search': {
        const query = (args.query || '').trim().toLowerCase();
        if (!query) return { error: 'Symbol query is required' };

        const symbols = [];
        const exts = new Set(['.js', '.jsx', '.ts', '.tsx', '.py', '.cs', '.go', '.rs', '.java', '.cpp', '.h']);
        const root = this.workspaceRoot;

        function scanDir(dir, depth = 0) {
          if (depth > 5) return;
          try {
            const entries = fs.readdirSync(dir, { withFileTypes: true });
            for (const ent of entries) {
              if (ent.name.startsWith('.') || ent.name === 'node_modules' || ent.name === 'bin' || ent.name === 'obj')
                continue;
              const full = path.join(dir, ent.name);
              if (ent.isDirectory()) {
                scanDir(full, depth + 1);
              } else if (exts.has(path.extname(ent.name).toLowerCase())) {
                try {
                  const text = fs.readFileSync(full, 'utf-8');
                  if (!text.toLowerCase().includes(query)) continue;
                  const lines = text.split('\n');
                  lines.forEach((line, idx) => {
                    if (line.toLowerCase().includes(query)) {
                      const isDef =
                        /^\s*(export\s+)?(default\s+)?(async\s+)?(function|class|interface|type|const|let|var|enum|def|struct|fn|pub\s+fn|public\s+|private\s+)/.test(
                          line,
                        );
                      if (isDef) {
                        symbols.push({
                          file: path.relative(root, full),
                          line: idx + 1,
                          code: line.trim(),
                        });
                      }
                    }
                  });
                } catch {}
              }
            }
          } catch {}
        }

        scanDir(this.workspaceRoot);
        return {
          query,
          matchCount: symbols.length,
          symbols: symbols.slice(0, 50),
        };
      }

      case 'secret_scan': {
        const patterns = [
          { name: 'AWS Access Key', regex: /AKIA[0-9A-Z]{16}/g },
          { name: 'GitHub Personal Token', regex: /gh[pousr]_[0-9a-zA-Z]{36}/g },
          { name: 'OpenAI API Key', regex: /sk-[a-zA-Z0-9T3BlbkFJ]{20,}/g },
          { name: 'Google API Key', regex: /AIza[0-9A-Za-z-_]{35}/g },
          { name: 'Stripe Live Key', regex: /sk_live_[0-9a-zA-Z]{24}/g },
          { name: 'Private Key Header', regex: /-----BEGIN\s+(RSA|EC|DSA|OPENSSH)?\s*PRIVATE KEY-----/g },
          {
            name: 'Generic Secret in Code',
            regex: /(?:password|secret|api_key|apikey|auth_token)\s*[:=]\s*['"][a-zA-Z0-9_\-.~!@#$%^&*]{8,}['"]/gi,
          },
        ];

        const findings = [];
        const skipDirs = new Set(['node_modules', '.git', '.harness-data', 'bin', 'obj', 'dist', 'out']);
        const root = this.workspaceRoot;

        function walk(dir) {
          try {
            const list = fs.readdirSync(dir, { withFileTypes: true });
            for (const item of list) {
              if (skipDirs.has(item.name)) continue;
              const full = path.join(dir, item.name);
              if (item.isDirectory()) {
                walk(full);
              } else if (item.isFile() && item.name !== 'package-lock.json') {
                try {
                  const stat = fs.statSync(full);
                  if (stat.size > 1024 * 1024) continue;
                  const text = fs.readFileSync(full, 'utf-8');
                  const rel = path.relative(root, full);
                  for (const pat of patterns) {
                    let match;
                    while ((match = pat.regex.exec(text)) !== null) {
                      findings.push({
                        type: pat.name,
                        file: rel,
                        snippet: match[0].slice(0, 6) + '...' + match[0].slice(-4),
                        index: match.index,
                      });
                    }
                  }
                } catch {}
              }
            }
          } catch {}
        }

        walk(this.workspaceRoot);
        return {
          clean: findings.length === 0,
          totalFindings: findings.length,
          findings: findings.slice(0, 30),
          recommendation:
            findings.length === 0
              ? 'No security leaks detected.'
              : 'Remove hardcoded secrets and store them in environment variables.',
        };
      }

      case 'skill_execute': {
        skillsManager.setWorkspace(this.workspaceRoot);
        const skill = skillsManager.getSkill(args.skillId);
        if (!skill) {
          const available = skillsManager.getAllSkills().map(s => s.id);
          return {
            error: `Skill '${args.skillId}' not found. Available skills: ${available.join(', ')}`,
          };
        }
        return {
          success: true,
          skillId: skill.id,
          name: skill.name,
          category: skill.category,
          origin: skill.origin || (skill.source === 'workspace' ? 'WORKSPACE' : 'GLOBAL'),
          source: skill.source,
          guidelines: skill.promptTemplate,
          instructions: `Apply the '${skill.name}' methodology to fulfill the active task.`,
        };
      }

      case 'skill_view': {
        try {
          skillsManager.setWorkspace(this.workspaceRoot);
          const viewed = skillsManager.viewSkill(args.name, args.file_path);
          const sb = [];
          if (!args.file_path) {
            sb.push(`# ${viewed.name}  (${viewed.source})\n`);
            sb.push(viewed.content);
            if (viewed.linkedFiles && viewed.linkedFiles.length > 0) {
              sb.push('\n\nSupporting files:');
              for (const f of viewed.linkedFiles) {
                sb.push(`- ${f}`);
              }
              sb.push(`Load extras with skill_view(name="${viewed.id}", file_path="…")`);
            }
          } else {
            sb.push(`# ${viewed.name} / ${args.file_path}  (${viewed.source})\n`);
            sb.push(viewed.content);
          }
          return { success: true, content: sb.join('\n').trimEnd() };
        } catch (err) {
          return { error: err.message };
        }
      }

      case 'skills_list': {
        try {
          skillsManager.setWorkspace(this.workspaceRoot);
          const formatted = skillsManager.listSkillsFormatted(args.category);
          return { success: true, content: formatted };
        } catch (err) {
          return { error: err.message };
        }
      }

      case 'skill_manage': {
        try {
          skillsManager.setWorkspace(this.workspaceRoot);
          const action = String(args.action || '')
            .toLowerCase()
            .trim();
          if (action === 'create') {
            const saved = skillsManager.saveUserSkill(args.content);
            return {
              success: true,
              message: `Created user skill '${saved.id}'. It will appear in the catalog on the next run.`,
            };
          }
          if (action === 'patch') {
            const msg = skillsManager.patchUserSkill(args.name, args.old_string, args.new_string);
            return { success: true, message: msg };
          }
          if (action === 'delete') {
            skillsManager.deleteCustomSkill(args.name);
            return { success: true, message: `Deleted user skill '${args.name}'.` };
          }
          return { error: `Unknown action '${action}'. Use create, patch, or delete.` };
        } catch (err) {
          return { error: err.message };
        }
      }

      case 'system_info': {
        let psVersion = 'Unknown';
        try {
          const { stdout } = await execPromise(
            'powershell -NoProfile -Command "$PSVersionTable.PSVersion.ToString()"',
            { timeout: 5000 },
          );
          psVersion = stdout.trim();
        } catch {}

        return {
          platform: 'win32',
          osRelease: os.release(),
          architecture: os.arch(),
          totalMemoryGB: (os.totalmem() / 1024 ** 3).toFixed(2),
          freeMemoryGB: (os.freemem() / 1024 ** 3).toFixed(2),
          cpuCount: os.cpus().length,
          cpuModel: os.cpus()[0]?.model || 'Unknown',
          nodeVersion: process.version,
          powershellVersion: psVersion,
          hostname: os.hostname(),
          uptimeHours: (os.uptime() / 3600).toFixed(1),
        };
      }

      case 'dependency_audit': {
        const audit = async () => {
          const { stdout } = await execPromise('npm audit --json', {
            timeout: 90000,
            maxBuffer: 16 * 1024 * 1024,
          });
          const data = JSON.parse(stdout);
          const meta = data.metadata?.vulnerabilities || {};
          const summary = {
            total: meta.total || 0,
            info: meta.info || 0,
            low: meta.low || 0,
            moderate: meta.moderate || 0,
            high: meta.high || 0,
            critical: meta.critical || 0,
          };
          const advisories = Object.values(data.vulnerabilities || {})
            .map(v => ({
              name: v.name,
              severity: v.severity || 'unknown',
              isDirect: !!v.isDirect,
              via: Array.isArray(v.via)
                ? v.via.map(x => (typeof x === 'string' ? x : x.title || x.url || '')).slice(0, 3)
                : [],
              fixAvailable: v.fixAvailable === true ? 'yes' : typeof v.fixAvailable === 'object' ? 'partial' : 'no',
            }))
            .sort((a, b) => {
              const rank = { critical: 4, high: 3, moderate: 2, low: 1, info: 0, unknown: 0 };
              return (rank[b.severity] || 0) - (rank[a.severity] || 0);
            })
            .slice(0, 25);
          return { metadata: meta, summary, topAdvisories: advisories };
        };

        try {
          return await audit();
        } catch (e) {
          return {
            error: `npm audit failed: ${e.message}`,
            hint: 'Run with npm installed and a package-lock.json present.',
          };
        }
      }

      case 'repomap': {
        try {
          const mapResult = generateRepoMap(this.workspaceRoot, {
            path: args.path,
            maxDepth: args.maxDepth || 3,
          });
          return mapResult;
        } catch (e) {
          return { error: `Failed to generate repo map: ${e.message}` };
        }
      }

      case 'generate_image': {
        const prompt = args.prompt || args.description || '';
        if (!prompt) return { error: 'prompt is required' };
        return await this.executeMediaGenerator({
          prompt,
          model: args.model,
          provider: args.provider,
          width: args.width,
          height: args.height,
          video: false,
          userId: options.userId,
          userDataDir: options.userDataDir,
          mediaOptions: options.mediaOptions,
          userPrompt: options.userPrompt,
          fromAgentRun: options.fromAgentRun,
        });
      }

      case 'generate_video': {
        const prompt = args.prompt || args.description || '';
        if (!prompt) return { error: 'prompt is required' };
        return await this.executeMediaGenerator({
          prompt,
          model: args.model,
          provider: args.provider,
          video: true,
          vmodel: args.provider,
          userId: options.userId,
          userDataDir: options.userDataDir,
          mediaOptions: options.mediaOptions,
          userPrompt: options.userPrompt,
          fromAgentRun: options.fromAgentRun,
        });
      }

      case 'generate_media': {
        const prompt = args.prompt || args.description || '';
        if (!prompt) return { error: 'prompt is required' };
        const isVid = args.kind === 'video' || /video|veo|ltx|sora/i.test(args.model || '');
        return await this.executeMediaGenerator({
          prompt,
          model: args.model,
          provider: args.provider,
          video: isVid,
          width: args.width,
          height: args.height,
          userId: options.userId,
          userDataDir: options.userDataDir,
          mediaOptions: options.mediaOptions,
          userPrompt: options.userPrompt,
          fromAgentRun: options.fromAgentRun,
        });
      }

      default:
        return { error: `Tool '${name}' is not recognized.` };
    }
  }

  async executeMediaGenerator({
    prompt,
    model,
    provider,
    video,
    width,
    height,
    vmodel,
    userId = null,
    userDataDir = null,
    mediaOptions = null,
    userPrompt = '',
    fromAgentRun = false,
  }) {
    const { spawn } = await import('node:child_process');
    const cwd = this.workspaceRoot || process.cwd();
    const args = ['scripts/generate-image.mjs', '--prompt', String(prompt).slice(0, 4000)];
    if (video) args.push('--video');

    const scopedCfgMgr = userDataDir ? configStore.getForUser(userId, userDataDir) : configManager;
    const allSettings = scopedCfgMgr.getSettings();
    const settings = allSettings.providers || {};
    const cfSettings = settings.cloudflare || {};
    const geminiSettings = settings.gemini || {};
    const customSettings = settings.custom || {};
    const activeProvId = allSettings.activeProvider;
    const activeProv = settings[activeProvId] || {};

    const resolved = resolveMediaSelection({
      args: { provider, model, width, height },
      settings: allSettings,
      mediaOptions,
      userPrompt,
      fromAgentRun,
      video,
    });
    const effProvider = resolved.provider;
    const effModel = resolved.model;
    const effWidth = resolved.width;
    const effHeight = resolved.height;
    const imageGen = !video ? resolved.cfg : allSettings.imageGen || {};
    const videoGen = video ? resolved.cfg : allSettings.videoGen || {};
    const activeBrowserCtrl = userDataDir ? getBrowserController(userDataDir, cwd) : browserController;

    // Microsoft MAI Image: always use the Web / signed-in browser path — never Azure
    // AI Foundry. The CLI (--provider mai) requires MAI_FOUNDRY_ENDPOINT + KEY, so
    // we short-circuit to the browser session when the user wants MAI.
    if (!video && String(effProvider || '').toLowerCase() === 'mai') {
      const { generateMaiViaBrowser } = await import('../lib/generateMaiWeb.js');
      try {
        const r = await generateMaiViaBrowser(activeBrowserCtrl, {
          prompt: String(prompt),
          width: effWidth,
          height: effHeight,
          seed: imageGen.seed !== undefined && imageGen.seed !== -1 ? imageGen.seed : undefined,
          model: String(effModel || ''),
          outDir: path.join(cwd, 'generated-images'),
        });
        return {
          success: true,
          file: r.file,
          abs: r.abs,
          provider: 'mai',
          model: r.model,
          kind: 'image',
          prompt,
          note: r.note,
        };
      } catch (e) {
        return { error: e.message };
      }
    }

    // EzMaker AI Image (Web): drive the free, no-sign-up playground.
    if (!video && String(effProvider || '').toLowerCase() === 'ezmaker') {
      const { generateEzmakerViaBrowser } = await import('../lib/generateEzmakerWeb.js');
      try {
        const r = await generateEzmakerViaBrowser(activeBrowserCtrl, {
          prompt: String(prompt),
          width: effWidth,
          height: effHeight,
          seed: imageGen.seed !== undefined && imageGen.seed !== -1 ? imageGen.seed : undefined,
          model: String(effModel || ''),
          outDir: path.join(cwd, 'generated-images'),
        });
        return {
          success: true,
          file: r.file,
          abs: r.abs,
          provider: 'ezmaker',
          model: r.model,
          kind: 'image',
          prompt,
          note: r.note,
        };
      } catch (e) {
        return { error: e.message };
      }
    }

    if (effProvider) args.push('--provider', String(effProvider));
    if (effModel) args.push('--model', String(effModel));
    if (vmodel || (video && effProvider)) {
      const vProv = !fromAgentRun && vmodel ? vmodel : effProvider;
      args.push('--vmodel', String(vProv));
    }
    if (effWidth) args.push('--width', String(effWidth));
    if (effHeight) args.push('--height', String(effHeight));

    if (video) {
      if (videoGen.durationSeconds) args.push('--duration', String(videoGen.durationSeconds));
      if (videoGen.resolution) args.push('--resolution', String(videoGen.resolution));
      if (videoGen.fps) args.push('--fps', String(videoGen.fps));
      if (videoGen.motionBucket) args.push('--motionBucket', String(videoGen.motionBucket));
      if (videoGen.negativePrompt) args.push('--negativePrompt', videoGen.negativePrompt);
    } else {
      if (imageGen.steps) args.push('--steps', String(imageGen.steps));
      if (imageGen.cfgScale) args.push('--cfgScale', String(imageGen.cfgScale));
      if (imageGen.sampler && imageGen.sampler !== 'auto') args.push('--sampler', String(imageGen.sampler));
      if (imageGen.negativePrompt) args.push('--negativePrompt', imageGen.negativePrompt);
      if (imageGen.format) args.push('--format', imageGen.format);
    }

    const childEnv = { ...process.env };
    if (cfSettings.apiToken) childEnv.CF_API_TOKEN = cfSettings.apiToken;
    if (cfSettings.accountId) childEnv.CF_ACCOUNT_ID = cfSettings.accountId;
    if (geminiSettings.apiKey) childEnv.GEMINI_API_KEY = geminiSettings.apiKey;

    const resolvedBaseUrl =
      imageGen.apiBase || activeProv.baseUrl || customSettings.baseUrl || process.env.IMAGE_API_BASE;
    const resolvedApiKey = imageGen.apiKey || activeProv.apiKey || customSettings.apiKey || process.env.IMAGE_API_KEY;
    if (resolvedBaseUrl) childEnv.IMAGE_API_BASE = resolvedBaseUrl;
    if (resolvedApiKey) childEnv.IMAGE_API_KEY = resolvedApiKey;
    if (imageGen.customHeaders) {
      childEnv.IMAGE_CUSTOM_HEADERS =
        typeof imageGen.customHeaders === 'object' ? JSON.stringify(imageGen.customHeaders) : imageGen.customHeaders;
    }

    const resolvedVideoBaseUrl = videoGen.apiBase || customSettings.baseUrl || process.env.VIDEO_API_BASE;
    const resolvedVideoApiKey = videoGen.apiKey || customSettings.apiKey || process.env.VIDEO_API_KEY;
    if (resolvedVideoBaseUrl) childEnv.VIDEO_API_BASE = resolvedVideoBaseUrl;
    if (resolvedVideoApiKey) childEnv.VIDEO_API_KEY = resolvedVideoApiKey;
    if (videoGen.customHeaders) {
      childEnv.VIDEO_CUSTOM_HEADERS =
        typeof videoGen.customHeaders === 'object' ? JSON.stringify(videoGen.customHeaders) : videoGen.customHeaders;
    }

    const resolvedFalKey = videoGen.apiKey || process.env.FAL_KEY;
    if (resolvedFalKey) childEnv.FAL_KEY = resolvedFalKey;
    const resolvedHfToken = imageGen.hfToken || process.env.HF_TOKEN;
    if (resolvedHfToken) childEnv.HF_TOKEN = resolvedHfToken;

    return new Promise(resolve => {
      const p = spawn(process.execPath, args, { cwd, windowsHide: true, env: childEnv });
      let stdout = '';
      let stderr = '';
      p.stdout.on('data', d => (stdout += d));
      p.stderr.on('data', d => (stderr += d));
      p.on('error', err => resolve({ error: err.message }));
      p.on('close', code => {
        if (code !== 0) {
          return resolve({ error: stderr.trim() || `Media generator exited with code ${code}` });
        }
        try {
          const parsed = JSON.parse(stdout);
          if (parsed && parsed.ok) {
            resolve({
              success: true,
              file: parsed.file,
              abs: parsed.abs,
              provider: parsed.provider,
              model: parsed.model,
              kind: parsed.kind || (video ? 'video' : 'image'),
              prompt,
              note: parsed.note,
            });
          } else {
            resolve({ error: parsed?.error || 'Failed to generate media' });
          }
        } catch {
          resolve({ error: stdout.slice(0, 300) || 'Invalid generator output' });
        }
      });
    });
  }
}
