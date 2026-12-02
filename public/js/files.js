let fileEditorDirty = false;
let fileEditorSavedValue = '';

function updateActiveFileHeader() {
  const pathEl = document.getElementById('activeFilePath');
  if (!pathEl) return;
  if (!activeOpenFilePath) {
    pathEl.textContent = 'No file selected';
    return;
  }
  pathEl.textContent = fileEditorDirty ? `${activeOpenFilePath} *` : activeOpenFilePath;
}

function setEditorDirty(dirty) {
  fileEditorDirty = Boolean(dirty);
  updateActiveFileHeader();
}

function isBinaryOrImagePath(relPath) {
  return /\.(png|jpe?g|gif|webp|bmp|ico|pdf|mp4|webm|mov|mp3|wav|ogg|m4a|zip|tar|gz|7z|exe|dll|woff2?|ttf|eot|bin)$/i.test(
    relPath || '',
  );
}

function isImagePreviewPath(relPath) {
  return /\.(png|jpe?g|gif|webp|bmp|ico)$/i.test(relPath || '');
}

function setupFilesTab() {
  document.getElementById('refreshFilesBtn').onclick = loadFilesTree;
  document.getElementById('saveFileBtn').onclick = saveActiveFile;
  const newFileBtn = document.getElementById('newFileBtn');
  if (newFileBtn) newFileBtn.onclick = createNewFileInWorkspace;
  const newFolderBtn = document.getElementById('newFolderBtn');
  if (newFolderBtn) newFolderBtn.onclick = createNewFolderInWorkspace;
  const historyBtn = document.getElementById('fileHistoryBtn');
  if (historyBtn) historyBtn.onclick = toggleFileHistoryDrawer;
  const previewBtn = document.getElementById('markdownPreviewBtn');
  if (previewBtn) previewBtn.onclick = toggleMarkdownPreview;

  const editor = document.getElementById('fileEditorContent');
  if (editor) {
    editor.addEventListener('input', () => {
      if (activeOpenFilePath && editor.value !== fileEditorSavedValue) setEditorDirty(true);
      else setEditorDirty(false);
    });
  }

  const filesPanel = document.getElementById('panel-files');
  if (filesPanel) {
    filesPanel.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (activeOpenFilePath && !document.getElementById('saveFileBtn')?.disabled) {
          saveActiveFile();
        }
      }
    });
  }
}

async function createNewFolderInWorkspace() {
  const rel = await showPrompt('Enter new folder name (relative to workspace):', {
    title: 'New Folder',
    placeholder: 'e.g. src/components',
  });
  if (!rel || !rel.trim()) return;
  const clean = rel.trim().replace(/^[/\\]+/, '');
  try {
    const parentPath = (typeof currentSettings !== 'undefined' && currentSettings.currentWorkspace) || '.';
    const res = await fetch('/api/mkdir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parentPath, folderName: clean }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) {
      throw new Error(data.error || 'Failed to create folder');
    }
    showToast(`Created folder: ${clean}`, 'success');
    await loadFilesTree();
  } catch (e) {
    showToast(e.message, 'error');
  }
}

// ── File tree actions: create / rename / delete ────────────────
async function callTool(tool, args) {
  const res = await fetch('/api/tools/execute', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tool, args }),
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.error || 'Tool failed');
  return data.result;
}

async function createNewFileInWorkspace() {
  const rel = await showPrompt('Enter new file path (relative to workspace):', {
    title: 'New File',
    placeholder: 'e.g. notes.txt or src/app.js',
  });
  if (!rel || !rel.trim()) return;
  try {
    await callTool('write_file', { path: rel.trim(), content: '' });
    showToast('Created file', 'success');
    await loadFilesTree();
    openFileInEditor(rel.trim());
  } catch (e) {
    showToast(e.message, 'error');
  }
}

async function renameWorkspaceItem(path, isDir) {
  const name = String(path).split(/[\\/]/).pop();
  const newName = await showPrompt(`Rename "${name}"`, {
    title: 'Rename',
    placeholder: name,
    defaultValue: name,
  });
  if (!newName || newName === name) return;
  const parent = path.slice(0, path.length - name.length);
  try {
    await callTool('move_file', { source: path, destination: parent + newName });
    showToast('Renamed', 'success');
    await loadFilesTree();
  } catch (e) {
    showToast(e.message, 'error');
  }
}

async function deleteWorkspaceItem(path, isDir) {
  const ok = await showConfirm(`Delete ${isDir ? 'folder' : 'file'} "${path}"? This cannot be undone.`);
  if (!ok) return;
  try {
    await callTool('delete_file', { path, recursive: isDir });
    if (activeOpenFilePath === path) {
      activeOpenFilePath = null;
      const af = document.getElementById('activeFilePath');
      if (af) af.textContent = 'No file selected';
      const saveBtn = document.getElementById('saveFileBtn');
      if (saveBtn) saveBtn.disabled = true;
    }
    showToast('Deleted', 'success');
    await loadFilesTree();
  } catch (e) {
    showToast(e.message, 'error');
  }
}

let mdPreviewActive = false;

// Explicitly set which view is shown: true = markdown preview (default for .md
// files), false = source editor. Re-renders the preview when it becomes active.
function setMarkdownView(showPreview) {
  const editor = document.getElementById('fileEditorContent');
  const previewPane = document.getElementById('markdownPreviewPane');
  const previewBtn = document.getElementById('markdownPreviewBtn');
  if (!editor || !previewPane || !previewBtn) return;
  const src = getEditorContent();
  const cmWrap = cmEditor ? cmEditor.getWrapperElement() : null;

  if (showPreview) {
    previewPane.innerHTML = renderMarkdown(src);
    editor.hidden = true;
    if (cmWrap) cmWrap.style.display = 'none';
    previewPane.hidden = false;
    previewBtn.textContent = 'Edit Source';
    mdPreviewActive = true;
  } else {
    editor.hidden = false;
    previewPane.hidden = true;
    if (cmWrap) {
      cmWrap.style.display = '';
      cmEditor.refresh();
    }
    previewBtn.textContent = 'Preview MD';
    mdPreviewActive = false;
  }
}

function toggleMarkdownPreview() {
  setMarkdownView(!mdPreviewActive);
}

let activeOpenFilePath = null;

async function loadFilesTree() {
  const list = document.getElementById('fileTreeList');
  list.innerHTML = '<div class="loading-spinner">Scanning directory...</div>';
  try {
    const res = await fetch('/api/files');
    const data = await res.json();
    if (!data.entries) {
      list.innerHTML = '<div style="padding:10px; color:var(--text-dim)">No files found</div>';
      return;
    }
    list.innerHTML = '';
    renderFileRows(data.entries, list);
  } catch (err) {
    list.innerHTML = `<div style="color:var(--danger); padding:10px;">Error: ${err.message}</div>`;
  }
}

function renderFileRows(entries, container) {
  for (const item of entries) {
    const { row, childrenBox } = createFileRow(item);
    container.appendChild(row);
    // Keep each folder's children container as the next sibling of its row so
    // expand/collapse nests correctly under the folder.
    if (childrenBox) container.appendChild(childrenBox);
  }
}

function createFileRow(item) {
  const el = document.createElement('div');
  el.className = 'file-item';
  el.title = item.path;
  const isDir = item.type === 'directory';
  const icon = isDir ? '📁' : '📄';
  const displayName =
    String(item.path || '')
      .split(/[\\/]/)
      .filter(Boolean)
      .pop() || item.path;
  el.innerHTML =
    `<span class="file-icon">${icon}</span><span class="file-name">${escapeHtml(displayName)}</span>` +
    `<span class="file-item-actions">` +
    `<button class="file-action" data-act="rename" title="Rename">✎</button>` +
    `<button class="file-action" data-act="delete" title="Delete">🗑</button>` +
    `</span>`;
  let childrenBox = null;

  // Handle rename/delete actions without triggering open/navigate (same element).
  el.addEventListener('click', e => {
    const actBtn = e.target.closest('[data-act]');
    if (!actBtn) return;
    e.stopImmediatePropagation();
    const act = actBtn.dataset.act;
    if (act === 'rename') renameWorkspaceItem(item.path, isDir);
    else if (act === 'delete') deleteWorkspaceItem(item.path, isDir);
  });

  if (isDir) {
    // A hidden container that holds this folder's children, rendered lazily.
    childrenBox = document.createElement('div');
    childrenBox.className = 'file-children';
    childrenBox.hidden = true;

    el.onclick = async () => {
      if (childrenBox.hidden) {
        if (!childrenBox.dataset.loaded) {
          childrenBox.innerHTML = '<div class="loading-spinner">Loading...</div>';
          try {
            const res = await fetch(`/api/files?path=${encodeURIComponent(item.path)}`);
            const data = await res.json();
            childrenBox.innerHTML = '';
            if (data.entries && data.entries.length) {
              renderFileRows(data.entries, childrenBox);
            } else {
              childrenBox.innerHTML = '<div class="file-empty">Empty folder</div>';
            }
            childrenBox.dataset.loaded = '1';
          } catch (e) {
            childrenBox.innerHTML = '<div class="file-empty" style="color:var(--danger)">Failed to load folder</div>';
          }
        }
        childrenBox.hidden = false;
        const iconEl = el.querySelector('.file-icon');
        if (iconEl) iconEl.textContent = '📂';
      } else {
        childrenBox.hidden = true;
        const iconEl = el.querySelector('.file-icon');
        if (iconEl) iconEl.textContent = '📁';
      }
    };
  } else {
    el.onclick = () => openFileInEditor(item.path);
  }

  return { row: el, childrenBox };
}

// ── CodeMirror editor support (lazy-loaded) ────────────────────
let cmEditor = null;
let _cmReady = null;
function ensureCodeMirrorLoaded() {
  if (!_cmReady) {
    _cmReady = new Promise(resolve => {
      if (window.CodeMirror) {
        resolve(true);
        return;
      }
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = 'vendor/codemirror/codemirror.css';
      document.head.appendChild(link);
      const theme = document.createElement('link');
      theme.rel = 'stylesheet';
      theme.href = 'vendor/codemirror/theme/material-darker.css';
      document.head.appendChild(theme);
      const core = document.createElement('script');
      core.src = 'vendor/codemirror/codemirror.min.js';
      core.onload = () => {
        const paths = ['xml', 'javascript', 'css', 'htmlmixed', 'python', 'markdown'];
        const modes = paths.map(m => {
          const s = document.createElement('script');
          s.src = 'vendor/codemirror/mode/' + m + '/' + m + '.min.js';
          return s;
        });
        let remaining = modes.length;
        const done = () => {
          if (--remaining <= 0) resolve(true);
        };
        modes.forEach(s => {
          s.onload = done;
          s.onerror = done;
          document.body.appendChild(s);
        });
      };
      core.onerror = () => resolve(false);
      document.body.appendChild(core);
    });
  }
  return _cmReady;
}

function cmModeForPath(p) {
  const n = String(p || '').toLowerCase();
  if (/\.(js|mjs|cjs|jsx)$/.test(n)) return 'javascript';
  if (/\.(json|webmanifest)$/.test(n)) return { name: 'javascript', json: true };
  if (/\.(css|scss|less)$/.test(n)) return 'css';
  if (/\.(html|htm)$/.test(n)) return 'htmlmixed';
  if (/\.py$/.test(n)) return 'python';
  if (/\.(md|markdown|mdown|mdx)$/.test(n)) return 'markdown';
  if (/\.(xml|svg)$/.test(n)) return 'xml';
  return '';
}

function getEditorContent() {
  if (cmEditor) return cmEditor.getValue();
  const editor = document.getElementById('fileEditorContent');
  return editor ? editor.value : '';
}

async function applyCodeMirrorToEditor(relPath, content, isMd) {
  const editor = document.getElementById('fileEditorContent');
  const binPane = document.getElementById('binaryPreviewPane');
  if (binPane) {
    binPane.classList.add('hidden');
    binPane.innerHTML = '';
  }
  let ready = false;
  try {
    ready = await ensureCodeMirrorLoaded();
  } catch (e) {
    ready = false;
  }
  if (ready && window.CodeMirror) {
    const previewPane = document.getElementById('markdownPreviewPane');
    if (previewPane) previewPane.hidden = true;
    if (!cmEditor) {
      cmEditor = CodeMirror.fromTextArea(editor, {
        lineNumbers: true,
        theme: 'material-darker',
        indentUnit: 2,
        tabSize: 2,
        lineWrapping: false,
      });
    }
    if (!cmEditor.__dirtyHooked) {
      cmEditor.__dirtyHooked = true;
      cmEditor.on('change', () => {
        if (!activeOpenFilePath) return;
        setEditorDirty(cmEditor.getValue() !== fileEditorSavedValue);
      });
    }
    cmEditor.setValue(content);
    cmEditor.setOption('mode', cmModeForPath(relPath));
    const wrap = cmEditor.getWrapperElement();
    if (wrap) wrap.style.display = '';
    cmEditor.refresh();
    setMarkdownView(isMd);
  } else {
    editor.value = content;
    setMarkdownView(isMd);
  }
}

async function openFileInEditor(relPath) {
  if (fileEditorDirty && activeOpenFilePath && activeOpenFilePath !== relPath) {
    const ok = await showConfirm(`Discard unsaved changes to "${activeOpenFilePath}" and open "${relPath}"?`, {
      title: 'Unsaved Changes',
      confirmText: 'Discard & Open',
      danger: true,
    });
    if (!ok) return;
  }

  activeOpenFilePath = relPath;
  fileEditorDirty = false;
  fileEditorSavedValue = '';
  updateActiveFileHeader();

  const drawer = document.getElementById('fileHistoryDrawer');
  if (drawer) drawer.classList.add('hidden');
  const historyBtn = document.getElementById('fileHistoryBtn');
  if (historyBtn) historyBtn.disabled = !relPath;

  const editor = document.getElementById('fileEditorContent');
  const binPane = document.getElementById('binaryPreviewPane');
  const previewPane = document.getElementById('markdownPreviewPane');
  const saveBtn = document.getElementById('saveFileBtn');
  const previewBtn = document.getElementById('markdownPreviewBtn');

  if (isBinaryOrImagePath(relPath)) {
    if (previewBtn) previewBtn.disabled = true;
    if (saveBtn) saveBtn.disabled = true;
    if (previewPane) previewPane.hidden = true;
    if (editor) editor.hidden = true;
    if (cmEditor && cmEditor.getWrapperElement()) cmEditor.getWrapperElement().style.display = 'none';
    if (binPane) {
      const rawUrl = `/api/file/raw?path=${encodeURIComponent(relPath)}`;
      binPane.classList.remove('hidden');
      if (isImagePreviewPath(relPath)) {
        binPane.innerHTML = `<img src="${escapeHtml(rawUrl)}" alt="${escapeHtml(relPath)}" /><div><a class="btn-secondary-sm" href="${escapeHtml(rawUrl)}" download="${escapeHtml(relPath.split(/[\\/]/).pop())}">Download Image</a></div>`;
      } else {
        binPane.innerHTML = `<div>Binary / media file preview is read-only.</div><div><a class="btn-primary-sm" href="${escapeHtml(rawUrl)}" download="${escapeHtml(relPath.split(/[\\/]/).pop())}">Download File</a></div>`;
      }
    }
    return;
  }

  if (binPane) {
    binPane.classList.add('hidden');
    binPane.innerHTML = '';
  }
  editor.value = 'Loading...';

  const isMd = /\.(md|markdown|mdown|mdx)$/i.test(relPath || '');
  if (previewBtn) previewBtn.disabled = !isMd;

  try {
    const res = await fetch(`/api/file?path=${encodeURIComponent(relPath)}`);
    const data = await res.json();
    const content = data.content || '';
    fileEditorSavedValue = content;
    fileEditorDirty = false;
    updateActiveFileHeader();
    if (saveBtn) saveBtn.disabled = false;
    await applyCodeMirrorToEditor(relPath, content, isMd);
  } catch (err) {
    editor.value = `Failed to load file: ${err.message}`;
    setMarkdownView(false);
  }
}

async function saveActiveFile() {
  if (!activeOpenFilePath) return;
  const content = getEditorContent();
  try {
    const res = await fetch('/api/file', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: activeOpenFilePath, content }),
    });
    const result = await res.json();
    if (result.success) {
      fileEditorSavedValue = content;
      setEditorDirty(false);
      showToast(`File saved successfully: ${activeOpenFilePath}`, 'success');
    } else {
      showToast(`Save failed: ${result.error}`, 'error');
    }
  } catch (err) {
    showToast(`Save error: ${err.message}`, 'error');
  }
}

async function toggleFileHistoryDrawer() {
  const drawer = document.getElementById('fileHistoryDrawer');
  if (!drawer || !activeOpenFilePath) return;
  if (!drawer.classList.contains('hidden')) {
    drawer.classList.add('hidden');
    return;
  }
  drawer.classList.remove('hidden');
  drawer.innerHTML = '<div class="empty-hint">Loading file snapshots...</div>';
  try {
    const res = await fetch(`/api/file-history?path=${encodeURIComponent(activeOpenFilePath)}`);
    const data = await res.json().catch(() => ({}));
    const snaps = Array.isArray(data.snapshots) ? data.snapshots : [];
    if (!snaps.length) {
      drawer.innerHTML = '<div class="empty-hint">No saved snapshots yet for this file.</div>';
      return;
    }
    drawer.innerHTML = snaps
      .map((s, idx) => {
        const tsLabel = s.ts ? new Date(s.ts).toLocaleString() : s.sha || `Snapshot #${idx + 1}`;
        const info = s.size != null ? `${s.size} B` : '';
        return `<div class="file-history-row"><span><strong>${escapeHtml(tsLabel)}</strong> ${escapeHtml(info)}</span><button type="button" class="btn-secondary-sm" data-snap-idx="${idx}">Restore</button></div>`;
      })
      .join('');
    drawer.querySelectorAll('[data-snap-idx]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const snap = snaps[Number(btn.dataset.snapIdx)];
        if (!snap) return;
        const ok = await showConfirm(
          `Restore "${activeOpenFilePath}" to snapshot from ${snap.ts ? new Date(snap.ts).toLocaleString() : snap.sha}?`,
          {
            title: 'Restore File Snapshot',
            confirmText: 'Restore',
          },
        );
        if (!ok) return;
        const r = await fetch('/api/file-history/restore', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: activeOpenFilePath, sha: snap.sha, ts: snap.ts }),
        });
        const rData = await r.json().catch(() => ({}));
        if (!r.ok || !rData.success) {
          showToast(rData.error || 'Restore failed', 'error');
          return;
        }
        drawer.classList.add('hidden');
        fileEditorDirty = false;
        showToast('Snapshot restored', 'success');
        await openFileInEditor(activeOpenFilePath);
      });
    });
  } catch (err) {
    drawer.innerHTML = `<div class="empty-hint">Failed to load history: ${escapeHtml(err.message)}</div>`;
  }
}
