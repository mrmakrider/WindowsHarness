// Workspace Diff Tab
function setupDiffTab() {
  document.getElementById('refreshDiffBtn').onclick = loadWorkspaceDiff;
  const stageAllBtn = document.getElementById('gitStageAllBtn');
  if (stageAllBtn) stageAllBtn.onclick = () => runGitStageAction('/api/git/stage', { all: true }, 'Staged all changes');
  const unstageAllBtn = document.getElementById('gitUnstageAllBtn');
  if (unstageAllBtn)
    unstageAllBtn.onclick = () => runGitStageAction('/api/git/unstage', { all: true }, 'Unstaged all changes');
  const commitBtn = document.getElementById('gitCommitBtn');
  if (commitBtn) commitBtn.onclick = commitStagedChanges;
  const autoCommitBtn = document.getElementById('gitAutoCommitBtn');
  if (autoCommitBtn) autoCommitBtn.onclick = runAutoCommit;
}

function unquoteGitPath(rawPath) {
  let p = String(rawPath || '').trim();
  if (p.startsWith('"') && p.endsWith('"')) {
    p = p.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  return p;
}

function parseGitDiff(raw) {
  const files = [];
  let sectionLabel = '';
  const cleaned = String(raw || '').replace(/^\s*===\s*(STAGED|UNSTAGED) CHANGES\s*===\s*$/gm, (_, kind) => {
    sectionLabel = kind;
    return `\n__DIFF_SECTION__=${kind}`;
  });
  const blocks = cleaned.split(/\n(?=diff --git )/);
  let currentSection = sectionLabel || '';
  for (const block of blocks) {
    const secMatch = block.match(/__DIFF_SECTION__=(STAGED|UNSTAGED)/);
    if (secMatch && !/^diff --git /m.test(block)) {
      currentSection = secMatch[1];
      continue;
    }
    const headerLine = block.split('\n').find(l => l.startsWith('diff --git '));
    if (!headerLine) continue;
    let filePath = '';
    const m = headerLine.match(/^diff --git (?:"a\/(.+?)"|a\/(.+?)) (?:"b\/(.+?)"|b\/(.+?))$/);
    if (m) {
      filePath = unquoteGitPath(m[3] || m[4] || m[1] || m[2] || '');
    } else {
      filePath = unquoteGitPath(headerLine.replace(/^diff --git /, ''));
    }
    const file = {
      path: filePath,
      section: currentSection || '',
      added: 0,
      deleted: 0,
      groups: [],
    };
    const lines = block
      .split('\n')
      .filter(
        l =>
          !/^(diff --git|index |new file mode|deleted file mode|rename from|rename to|similarity|dissimilarity|old mode|new mode|__DIFF_SECTION__=)\b/.test(
            l,
          ),
      );
    let cur = null;
    for (const line of lines) {
      if (/^@@ /.test(line)) {
        cur = { header: line, lines: [] };
        file.groups.push(cur);
      } else if (cur) {
        if (line.startsWith('+')) file.added++;
        else if (line.startsWith('-')) file.deleted++;
        cur.lines.push(line);
      }
    }
    files.push(file);
    if (secMatch) currentSection = secMatch[1];
  }
  return files;
}

function renderDiffLine(line) {
  let cls = 'diff-line diff-context';
  if (line.startsWith('+')) cls = 'diff-line diff-add';
  else if (line.startsWith('-')) cls = 'diff-line diff-del';
  else if (line.startsWith('@@')) cls = 'diff-line diff-hunk';
  return `<div class="${cls}"><span class="diff-line-code">${escapeHtml(line)}</span></div>`;
}

async function runGitStageAction(url, body, okMsg) {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) {
      showToast(data.error || 'Git action failed', 'error');
      return;
    }
    if (okMsg) showToast(okMsg, 'success');
    await loadWorkspaceDiff();
  } catch (err) {
    showToast(`Git error: ${err.message}`, 'error');
  }
}

async function commitStagedChanges() {
  const input = document.getElementById('gitCommitMessageInput');
  const message = input ? input.value.trim() : '';
  if (!message) {
    showToast('Enter a commit message or click AI Auto-Commit.', 'warning');
    if (input) input.focus();
    return;
  }
  try {
    const res = await fetch('/api/git/commit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) {
      showToast(data.error || 'Commit failed', 'error');
      return;
    }
    if (input) input.value = '';
    showToast(`Committed: ${data.commitMessage}`, 'success');
    await loadWorkspaceDiff();
  } catch (err) {
    showToast(`Commit error: ${err.message}`, 'error');
  }
}

async function runAutoCommit() {
  const input = document.getElementById('gitCommitMessageInput');
  const message = input ? input.value.trim() : '';
  try {
    const res = await fetch('/api/git/commit/auto', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(message ? { message } : {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error || data.success === false) {
      showToast(data.error || data.message || 'Auto-commit failed', 'warning');
      return;
    }
    if (input) input.value = '';
    showToast(`Auto-committed: ${data.commitMessage}`, 'success');
    await loadWorkspaceDiff();
  } catch (err) {
    showToast(`Auto-commit error: ${err.message}`, 'error');
  }
}

function renderGitStatusList(statusFiles, container) {
  if (!container) return;
  if (!Array.isArray(statusFiles) || statusFiles.length === 0) {
    container.innerHTML = '';
    container.classList.add('hidden');
    return;
  }
  container.classList.remove('hidden');
  const staged = statusFiles.filter(f => f.staged);
  const unstaged = statusFiles.filter(f => !f.staged);
  const renderRows = (items, isStaged) =>
    items
      .map(f => {
        const badge = isStaged
          ? '<span class="diff-status-badge staged">STAGED</span>'
          : f.untracked
            ? '<span class="diff-status-badge untracked">UNTRACKED</span>'
            : '<span class="diff-status-badge unstaged">MODIFIED</span>';
        const actions = isStaged
          ? `<button type="button" class="btn-text-micro" data-git-act="unstage" data-file="${escapeHtml(f.path)}">Unstage</button>`
          : `<button type="button" class="btn-text-micro" data-git-act="stage" data-file="${escapeHtml(f.path)}">Stage</button>
             <button type="button" class="btn-text-micro" data-git-act="discard" data-file="${escapeHtml(f.path)}">Discard</button>`;
        return `<div class="diff-status-row">${badge}<span class="diff-status-path font-mono">${escapeHtml(f.path)}</span><span class="diff-status-actions">${actions}</span></div>`;
      })
      .join('');

  container.innerHTML =
    (staged.length
      ? `<div class="diff-status-group"><div class="diff-status-group-title">Staged Changes (${staged.length})</div>${renderRows(staged, true)}</div>`
      : '') +
    (unstaged.length
      ? `<div class="diff-status-group"><div class="diff-status-group-title">Unstaged &amp; Untracked (${unstaged.length})</div>${renderRows(unstaged, false)}</div>`
      : '');

  container.querySelectorAll('[data-git-act]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const act = btn.dataset.gitAct;
      const file = btn.dataset.file;
      if (act === 'stage') await runGitStageAction('/api/git/stage', { file });
      else if (act === 'unstage') await runGitStageAction('/api/git/unstage', { file });
      else if (act === 'discard') {
        const ok = await showConfirm(`Discard local changes to "${file}"? This cannot be undone.`, {
          title: 'Discard Changes',
          confirmText: 'Discard',
          danger: true,
        });
        if (ok) await runGitStageAction('/api/git/discard', { file }, `Discarded ${file}`);
      }
    });
  });
}

function renderDiffHTML(raw) {
  const files = parseGitDiff(raw);
  if (!files.length) return `<div class="diff-empty-state">${escapeHtml(raw)}</div>`;
  const cards = files
    .map(f => {
      const sectionTag = f.section
        ? `<span class="diff-status-badge ${f.section === 'STAGED' ? 'staged' : 'unstaged'}">${escapeHtml(f.section)}</span>`
        : '';
      const stat = `<span class="diff-stat"><span class="stat-add">+${f.added}</span> <span class="stat-del">−${f.deleted}</span></span>`;
      const body = f.groups
        .map(
          g =>
            `<div class="diff-hunk-group">` +
            `<div class="diff-hunk-header">${escapeHtml(g.header)}</div>` +
            g.lines.map(renderDiffLine).join('') +
            `</div>`,
        )
        .join('');
      return `
      <div class="diff-file-card">
        <div class="diff-file-header" data-toggle-diff>
          <span class="diff-file-caret">▾</span>
          ${sectionTag}
          <span class="diff-file-name">${escapeHtml(f.path)}</span>
          ${stat}
        </div>
        <div class="diff-file-body">${body}</div>
      </div>`;
    })
    .join('');
  setTimeout(() => {
    const c = document.getElementById('diffViewer');
    if (!c) return;
    c.querySelectorAll('[data-toggle-diff]').forEach(h => {
      h.onclick = () => {
        const card = h.closest('.diff-file-card');
        const body = card.querySelector('.diff-file-body');
        const caret = h.querySelector('.diff-file-caret');
        const collapsed = body.style.display === 'none';
        body.style.display = collapsed ? '' : 'none';
        caret.textContent = collapsed ? '▾' : '▸';
      };
    });
  }, 0);
  return `<div class="diff-files">${cards}</div>`;
}

async function loadWorkspaceDiff() {
  const viewer = document.getElementById('diffViewer');
  const statusList = document.getElementById('diffStatusList');
  const branchBadge = document.getElementById('diffBranchBadge');
  if (!viewer) return;
  viewer.innerHTML = '<div class="loading-spinner">Loading diffs...</div>';
  try {
    const [statusRes, diffRes] = await Promise.all([
      fetch('/api/git/status').catch(() => null),
      fetch('/api/git/diff').catch(() => null),
    ]);
    let statusData = {};
    if (statusRes && statusRes.ok) {
      statusData = await statusRes.json().catch(() => ({}));
      if (branchBadge) {
        const firstLine = String(statusData.status || '').split(/\r?\n/)[0] || '';
        branchBadge.textContent = firstLine.replace(/^##\s*/, '') || 'clean';
      }
      renderGitStatusList(statusData.files || [], statusList);
    }

    let raw = '';
    if (diffRes && diffRes.ok) {
      const d = await diffRes.json().catch(() => ({}));
      raw = d.diff || '';
    }
    if (!raw || raw === 'No changes detected in workspace.') {
      const fallbackRes = await fetch('/api/diff').catch(() => null);
      if (fallbackRes && fallbackRes.ok) {
        const fb = await fallbackRes.json().catch(() => ({}));
        raw = fb.diff || '';
      }
    }

    if (!raw.trim() || raw === 'No changes detected in workspace.') {
      const hasUntracked = Array.isArray(statusData.files) && statusData.files.length > 0;
      viewer.innerHTML = hasUntracked
        ? '<div class="diff-empty-state">Stage untracked files above to inspect their diff or commit.</div>'
        : '<div class="diff-empty-state">✔ Working tree clean. No changes detected.</div>';
      return;
    }
    viewer.innerHTML = renderDiffHTML(raw);
  } catch (err) {
    viewer.innerHTML = `<div class="diff-empty-state">Error loading diff: ${escapeHtml(err.message)}</div>`;
  }
}
