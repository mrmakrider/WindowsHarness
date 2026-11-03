import fs from 'fs';
import path from 'path';

/**
 * Aider-inspired AST and Symbol-level Codebase Repo Map Generator.
 * Extracts classes, functions, exported endpoints, and signatures into a concise,
 * token-efficient symbol map of the repository.
 */

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '.harness-data',
  '.harness',
  'dist',
  'build',
  'out',
  'coverage',
  '.next',
  '.nuxt',
  '__pycache__',
  '.pytest_cache',
  '.idea',
  '.vscode',
  'bin',
  'obj',
]);

const SUPPORTED_EXTS = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.py', '.cs', '.json', '.html']);

/**
 * Extract key symbols from file content based on file extension.
 * @param {string} ext - File extension (e.g. '.js')
 * @param {string} content - Raw file content
 * @returns {string[]} List of extracted symbol signatures
 */
export function extractSymbols(ext, content) {
  const symbols = [];
  const lines = content.split(/\r?\n/);
  const maxLinesToScan = Math.min(lines.length, 1200);

  if (ext === '.js' || ext === '.mjs' || ext === '.cjs' || ext === '.jsx' || ext === '.ts' || ext === '.tsx') {
    for (let i = 0; i < maxLinesToScan; i++) {
      const line = lines[i].trim();
      if (!line || line.startsWith('//') || line.startsWith('/*') || line.startsWith('*')) continue;

      // Classes
      const classMatch = line.match(
        /^export\s+(?:default\s+)?class\s+([A-Za-z0-9_]+)(?:\s+extends\s+([A-Za-z0-9_]+))?/,
      );
      if (classMatch) {
        symbols.push(`class ${classMatch[1]}${classMatch[2] ? ` extends ${classMatch[2]}` : ''}`);
        continue;
      }
      const plainClassMatch = line.match(/^class\s+([A-Za-z0-9_]+)(?:\s+extends\s+([A-Za-z0-9_]+))?/);
      if (plainClassMatch) {
        symbols.push(`class ${plainClassMatch[1]}${plainClassMatch[2] ? ` extends ${plainClassMatch[2]}` : ''}`);
        continue;
      }

      // Exported functions
      const exportFuncMatch = line.match(/^export\s+(?:async\s+)?function\s+([A-Za-z0-9_]+)\s*\(([^)]*)\)/);
      if (exportFuncMatch) {
        const params = exportFuncMatch[2].replace(/\s+/g, ' ').slice(0, 45);
        symbols.push(`export func ${exportFuncMatch[1]}(${params}${params.length === 45 ? '...' : ''})`);
        continue;
      }

      // Top-level / Exported const functions
      const exportConstMatch = line.match(/^export\s+const\s+([A-Za-z0-9_]+)\s*=\s*(?:async\s*)?\(([^)]*)\)\s*=>/);
      if (exportConstMatch) {
        const params = exportConstMatch[2].replace(/\s+/g, ' ').slice(0, 45);
        symbols.push(`export ${exportConstMatch[1]}(${params}${params.length === 45 ? '...' : ''})`);
        continue;
      }

      // Express / Router Endpoints
      const routeMatch = line.match(/^(?:app|router)\.(get|post|put|delete|patch)\s*\(\s*['"`]([^'"`]+)['"`]/);
      if (routeMatch) {
        symbols.push(`route ${routeMatch[1].toUpperCase()} ${routeMatch[2]}`);
        continue;
      }

      // TypeScript Interfaces & Types
      const tsMatch = line.match(/^export\s+(interface|type)\s+([A-Za-z0-9_]+)/);
      if (tsMatch) {
        symbols.push(`${tsMatch[1]} ${tsMatch[2]}`);
        continue;
      }
    }
  } else if (ext === '.py') {
    for (let i = 0; i < maxLinesToScan; i++) {
      const line = lines[i].trim();
      if (!line || line.startsWith('#')) continue;

      const classMatch = line.match(/^class\s+([A-Za-z0-9_]+)(?:\(([^)]*)\))?:/);
      if (classMatch) {
        symbols.push(`class ${classMatch[1]}${classMatch[2] ? `(${classMatch[2]})` : ''}`);
        continue;
      }

      const funcMatch = line.match(/^(?:async\s+)?def\s+([A-Za-z0-9_]+)\s*\(([^)]*)\):/);
      if (funcMatch) {
        const params = funcMatch[2].replace(/\s+/g, ' ').slice(0, 40);
        symbols.push(`def ${funcMatch[1]}(${params})`);
        continue;
      }
    }
  } else if (ext === '.cs') {
    for (let i = 0; i < maxLinesToScan; i++) {
      const line = lines[i].trim();
      const classMatch = line.match(/(?:public|internal)\s+(?:static\s+)?class\s+([A-Za-z0-9_]+)/);
      if (classMatch) {
        symbols.push(`class ${classMatch[1]}`);
        continue;
      }
      const methodMatch = line.match(
        /(?:public|protected)\s+(?:async\s+)?(?:[\w<>[\],]+)\s+([A-Za-z0-9_]+)\s*\(([^)]*)\)/,
      );
      if (methodMatch) {
        symbols.push(`method ${methodMatch[1]}(...)`);
        continue;
      }
    }
  } else if (ext === '.json') {
    if (lines.length < 150) {
      try {
        const parsed = JSON.parse(content);
        if (parsed.name && parsed.version) {
          symbols.push(`pkg: ${parsed.name}@${parsed.version}`);
        }
        if (parsed.scripts) {
          const scriptKeys = Object.keys(parsed.scripts).slice(0, 6).join(', ');
          symbols.push(`scripts: [${scriptKeys}]`);
        }
      } catch (e) {}
    }
  }

  return symbols.slice(0, 8); // Top symbols per file to avoid context bloat
}

/**
 * Generate a concise symbol-level repository map.
 * @param {string} workspaceRoot - Absolute path to workspace root
 * @param {object} options - Configuration options
 * @returns {object} { tree: string, fileCount: number, symbolCount: number }
 */
export function generateRepoMap(workspaceRoot, options = {}) {
  const maxDepth = options.maxDepth || 3;
  const maxTotalFiles = options.maxTotalFiles || 60;
  const targetSubdir = options.path ? path.resolve(workspaceRoot, options.path) : workspaceRoot;

  let totalFilesScanned = 0;
  let totalSymbolsFound = 0;
  const treeLines = [];

  function walk(currentDir, prefix = '', depth = 0) {
    if (depth > maxDepth || totalFilesScanned >= maxTotalFiles) return;

    let entries = [];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch (e) {
      return;
    }

    entries = entries.filter(e => !IGNORED_DIRS.has(e.name));
    entries.sort((a, b) => {
      if (a.isDirectory() === b.isDirectory()) return a.name.localeCompare(b.name);
      return a.isDirectory() ? -1 : 1;
    });

    entries.forEach((ent, idx) => {
      if (totalFilesScanned >= maxTotalFiles) return;

      const isLast = idx === entries.length - 1;
      const pointer = isLast ? '└── ' : '├── ';
      const subPrefix = prefix + (isLast ? '    ' : '│   ');
      const fullPath = path.join(currentDir, ent.name);

      if (ent.isDirectory()) {
        treeLines.push(`${prefix}${pointer}${ent.name}/`);
        walk(fullPath, subPrefix, depth + 1);
      } else {
        totalFilesScanned++;
        const ext = path.extname(ent.name).toLowerCase();
        let symbolList = [];

        if (SUPPORTED_EXTS.has(ext)) {
          try {
            const stats = fs.statSync(fullPath);
            if (stats.size < 120000) {
              // Skip files > 120KB
              const content = fs.readFileSync(fullPath, 'utf-8');
              symbolList = extractSymbols(ext, content);
              totalSymbolsFound += symbolList.length;
            }
          } catch (e) {}
        }

        treeLines.push(`${prefix}${pointer}${ent.name}`);
        if (symbolList.length > 0) {
          symbolList.forEach((sym, sIdx) => {
            const symPointer = sIdx === symbolList.length - 1 ? '    └── ' : '    ├── ';
            treeLines.push(`${subPrefix}${symPointer}${sym}`);
          });
        }
      }
    });
  }

  const rootName = path.basename(targetSubdir) || 'workspace';
  treeLines.push(`${rootName}/`);
  walk(targetSubdir, '', 0);

  return {
    workspace: workspaceRoot,
    targetPath: options.path || '.',
    fileCount: totalFilesScanned,
    symbolCount: totalSymbolsFound,
    repomap: treeLines.join('\n'),
  };
}
