import { exec } from 'child_process';
import util from 'util';
import fs from 'fs';
import path from 'path';

const execPromise = util.promisify(exec);

/**
 * Auto-detect and run the workspace's test/lint/build checks.
 * Mirrors upstream's "verification cards": after edits that touch files, the
 * agent can run all available checks and report their outcomes.
 */
export async function autoVerify(cwd = process.cwd(), { only = null, timeoutMs = 150000 } = {}) {
  const checks = [];
  const has = (p) => fs.existsSync(path.join(cwd, p));

  const run = async (kind, command, opts = {}) => {
    try {
      const r = await execPromise(command, {
        cwd,
        timeout: opts.timeoutMs || timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      });
      return { kind, command, passed: true, output: (r.stdout || '').trim().slice(-4000) };
    } catch (e) {
      const out = `${e.stdout || ''}\n${e.stderr || ''}`;
      return { kind, command, passed: false, exitCode: e.code ?? null, output: out.trim().slice(-4000) };
    }
  };

  if (!only || only === 'test') {
    if (has('package.json')) {
      checks.push(await run('test', 'npm test --if-present'));
    } else if (has('pyproject.toml') || has('tox.ini') || has('setup.py') || has('requirements.txt')) {
      checks.push(await run('test', 'python -m pytest -q'));
    } else if (has('go.mod')) {
      checks.push(await run('test', 'go test ./...'));
    } else if (fs.readdirSync(cwd).some((f) => f.endsWith('.sln') || f.endsWith('.csproj'))) {
      checks.push(await run('test', 'dotnet test'));
    }
  }

  if (!only || only === 'lint') {
    if (has('package.json')) {
      checks.push(await run('lint', 'npm run lint --if-present'));
    } else if (has('pyproject.toml')) {
      checks.push(await run('lint', 'python -m ruff check .'));
    } else if (has('.ruff.toml') || has('ruff.toml')) {
      checks.push(await run('lint', 'python -m ruff check .'));
    }
  }

  if (!only || only === 'build') {
    if (has('package.json')) {
      checks.push(await run('build', 'npm run build --if-present'));
    } else if (has('go.mod')) {
      checks.push(await run('build', 'go build ./...'));
    }
  }

  return checks;
}
