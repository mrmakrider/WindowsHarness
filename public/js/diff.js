// Workspace Diff Tab
function setupDiffTab() {
  document.getElementById('refreshDiffBtn').onclick = loadWorkspaceDiff;
}

function parseGitDiff(raw) {
  const files = [];
  const blocks = raw.split(/\n(?=diff --git )/);
  for (const block of blocks) {
    const m = block.match(/^diff --git a\/\S+ b\/(.+)$/m);
    if (!m) continue;
    const file = { path: m[1], added: 0, deleted: 0, groups: [] };
    const lines = block
      .split('\n')
      .filter(
        l =>
          !/^(diff --git|index |new file mode|deleted file mode|rename from|rename to|similarity|dissimilarity|old mode|new mode)\b/.test(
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

function renderDiffHTML(raw) {
  const files = parseGitDiff(raw);
  if (!files.length) return `<div class="diff-empty-state">${escapeHtml(raw)}</div>`;
  const cards = files
    .map(f => {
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
          <span class="diff-file-caret">▸</span>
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
  if (!viewer) return;
  viewer.innerHTML = '<div class="loading-spinner">Loading diffs...</div>';
  try {
    const res = await fetch('/api/diff');
    const data = await res.json();
    const raw = data.diff || '';
    if (!raw.trim()) {
      viewer.innerHTML = '<div class="diff-empty-state">✔ Working tree clean. No changes detected.</div>';
      return;
    }
    viewer.innerHTML = renderDiffHTML(raw);
  } catch (err) {
    viewer.innerHTML = `<div class="diff-empty-state">Error loading diff: ${escapeHtml(err.message)}</div>`;
  }
}
