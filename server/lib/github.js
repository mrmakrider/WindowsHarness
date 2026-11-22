import { exec } from 'child_process';
import util from 'util';

const execPromise = util.promisify(exec);

const GITHUB_API = 'https://api.github.com';

/**
 * Parse owner/repo from a GitHub remote URL (https or git@).
 * Returns { owner, repo } or null if it is not a GitHub remote.
 */
export function parseGitHubRemote(url = '') {
  let m = url.match(/github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?\/?$/);
  if (!m) return null;
  return { owner: m[1], repo: m[2] };
}

async function ghFetch(pathname, { token, method = 'GET', body } = {}) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(`${GITHUB_API}${pathname}`, {
      method,
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'WindowsHarness-Agent/1.0',
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!res.ok) {
      const msg = json && json.message ? json.message : `HTTP ${res.status}`;
      throw new Error(`GitHub API ${method} ${pathname} -> ${res.status}: ${msg}`);
    }
    return json;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function execGit(args, cwd) {
  const { stdout } = await execPromise(`git ${args}`, { cwd, maxBuffer: 1024 * 1024 });
  return stdout.trim();
}

/**
 * Discover the git context for a repo: remote owner/repo, current branch,
 * default base branch, and commits ahead of base.
 */
export async function getGitContext(cwd = process.cwd()) {
  const remoteUrl = await execGit('remote get-url origin', cwd).catch(() => '');
  const gh = parseGitHubRemote(remoteUrl);
  const head = await execGit('rev-parse --abbrev-ref HEAD', cwd).catch(() => 'HEAD');
  let base = '';
  try {
    const sym = await execGit('symbolic-ref --short refs/remotes/origin/HEAD', cwd);
    base = sym.replace(/^origin\//, '');
  } catch {
    for (const cand of ['main', 'master']) {
      try {
        await execGit(`show-ref --verify refs/remotes/origin/${cand}`, cwd);
        base = cand;
        break;
      } catch {
        /* try next */
      }
    }
  }
  let commits = [];
  if (base && head && base !== head) {
    commits = (await execGit(`log --oneline ${base}..${head}`, cwd).catch(() => ''))
      .split(/\r?\n/)
      .filter(Boolean)
      .slice(0, 50);
  }
  return { remoteUrl, owner: gh ? gh.owner : null, repo: gh ? gh.repo : null, head, base, commits };
}

/**
 * Open a pull request for the current branch against base.
 * Fails safely if there is nothing to push / no GitHub remote / already open PR.
 */
export async function createPullRequest({ token, cwd = process.cwd(), base, head, title, body } = {}) {
  if (!token) {
    return { error: 'GitHub token not configured. Enter it via scripts/secret-box-github.mjs first.' };
  }
  const ctx = await getGitContext(cwd);
  if (!ctx.owner || !ctx.repo) {
    return { error: `No GitHub remote detected at ${cwd}. Remote: ${ctx.remoteUrl || '(none)'}` };
  }
  const baseBranch = (base || ctx.base || 'main').replace(/^origin\//, '');
  const headBranch = (head || ctx.head || 'HEAD').replace(/^origin\//, '');
  if (baseBranch === headBranch) {
    return { error: `head (${headBranch}) and base (${baseBranch}) are the same branch — nothing to merge.` };
  }
  if (ctx.commits.length === 0) {
    return { error: `Branch '${headBranch}' has no commits ahead of '${baseBranch}'. Push your commits first.` };
  }

  // Avoid duplicates: return an already-open PR for this head if one exists.
  const existing = await ghFetch(
    `/repos/${ctx.owner}/${ctx.repo}/pulls?state=open&head=${encodeURIComponent(`${ctx.owner}:${headBranch}`)}`,
    {
      token,
    },
  );
  if (Array.isArray(existing) && existing.length > 0) {
    const pr = existing[0];
    return {
      success: true,
      existing: true,
      number: pr.number,
      url: pr.html_url,
      title: pr.title,
      message: `Pull request already open for ${headBranch}: #${pr.number}`,
    };
  }

  const defaultTitle =
    title || (ctx.commits[0] ? ctx.commits[0].replace(/^\w+\s+/, '') : `Merge ${headBranch} into ${baseBranch}`);
  let defaultBody = body;
  if (!defaultBody) {
    const lines = [...ctx.commits.map(c => `- ${c.replace(/^\w+\s+/, '')}`)];
    const stat = await execGit(`diff --stat ${baseBranch}...${headBranch}`, cwd).catch(() => '');
    if (stat) {
      lines.push('', '## Changed files', '```', stat, '```');
    }
    defaultBody = lines.join('\n').slice(0, 12000);
  }

  const created = await ghFetch(`/repos/${ctx.owner}/${ctx.repo}/pulls`, {
    token,
    method: 'POST',
    body: { title: defaultTitle, head: headBranch, base: baseBranch, body: defaultBody },
  });

  return {
    success: true,
    number: created.number,
    url: created.html_url,
    title: created.title,
    head: headBranch,
    base: baseBranch,
    owner: ctx.owner,
    repo: ctx.repo,
    message: `Opened PR #${created.number} for ${headBranch} → ${baseBranch}`,
  };
}
