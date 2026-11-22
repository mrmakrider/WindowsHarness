// ── Media Library — browse all generated media on disk ──
(function () {
  const state = { items: [] };

  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
    );

  const fmtSize = (n) => {
    if (!n && n !== 0) return '';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  };

  const fmtDate = (ms) => {
    if (!ms) return '';
    const d = new Date(ms);
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  };

  async function loadLibrary() {
    try {
      const r = await fetch('/api/media/library');
      const j = await r.json();
      state.items = (j && j.items) || [];
      return true;
    } catch (e) {
      console.warn('media library load error:', e.message);
      state.items = [];
      return false;
    }
  }

  function providerOptions() {
    const sel = document.getElementById('mediaLibProviderFilter');
    if (!sel) return;
    const cur = sel.value;
    const providers = [...new Set(state.items.map((i) => i.provider))].sort();
    sel.innerHTML = '<option value="all">All providers</option>' +
      providers.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
    sel.value = providers.includes(cur) ? cur : 'all';
  }

  function filters() {
    const q = (document.getElementById('mediaLibSearch') || {}).value || '';
    const type = (document.getElementById('mediaLibTypeFilter') || {}).value || 'all';
    const prov = (document.getElementById('mediaLibProviderFilter') || {}).value || 'all';
    const sort = (document.getElementById('mediaLibSort') || {}).value || 'newest';
    let out = state.items.filter((i) => {
      if (type !== 'all' && i.type !== type) return false;
      if (prov !== 'all' && i.provider !== prov) return false;
      if (q && !i.name.toLowerCase().includes(q.toLowerCase())) return false;
      return true;
    });
    const cmp = {
      newest: (a, b) => b.mtime - a.mtime,
      oldest: (a, b) => a.mtime - b.mtime,
      name: (a, b) => a.name.localeCompare(b.name),
      size: (a, b) => b.size - a.size,
    }[sort] || ((a, b) => b.mtime - a.mtime);
    out.sort(cmp);
    return out;
  }

  function itemHtml(item) {
    const typeChip = item.type === 'image'
      ? '<span class="media-lib-chip">Image</span>'
      : item.type === 'video'
        ? '<span class="media-lib-chip type-video">Video</span>'
        : '<span class="media-lib-chip type-audio">Audio</span>';
    const provChip = item.provider ? `<span class="media-lib-chip provider">${esc(item.provider)}</span>` : '';
    let media;
    if (item.type === 'video') {
      media = `<div class="media-lib-video-wrap"><video class="media-lib-video" src="${esc(item.url)}" controls preload="metadata" muted></video></div>`;
    } else if (item.type === 'audio') {
      media = `<div class="media-lib-audio">🎵</div>`;
    } else {
      media = `<img class="media-lib-thumb" src="${esc(item.url)}" alt="${esc(item.name)}" loading="lazy" onclick="openImageLightbox('${esc(item.url)}', '${esc(item.name)}')" />`;
    }
    return `
      <div class="media-lib-item" data-type="${esc(item.type)}" data-provider="${esc(item.provider)}">
        ${media}
        <div class="media-lib-actions">
          <a href="${esc(item.url)}" download="${esc(item.name)}" title="Download">⬇️</a>
          ${item.type !== 'audio' ? `<button type="button" title="Open" onclick="openImageLightbox('${esc(item.url)}', '${esc(item.name)}')">🔍</button>` : ''}
        </div>
        <div class="media-lib-meta">
          <span class="media-lib-name">${esc(item.name)}</span>
          <div class="media-lib-badges">${typeChip}${provChip}</div>
          <div class="media-lib-sub">
            <span class="media-lib-size">${fmtSize(item.size)}</span>
            <span class="media-lib-size">${esc(fmtDate(item.mtime))}</span>
          </div>
        </div>
      </div>`;
  }

  function render() {
    const grid = document.getElementById('mediaLibraryGrid');
    const badge = document.getElementById('mediaLibTotalBadge');
    if (!grid) return;
    const list = filters();
    if (badge) badge.textContent = `${list.length} file${list.length === 1 ? '' : 's'}`;
    if (!state.items.length) {
      grid.innerHTML = '<p class="empty-hint media-lib-empty">No generated media found yet. Generate an image or video and it will appear here.</p>';
      return;
    }
    if (!list.length) {
      grid.innerHTML = '<p class="empty-hint media-lib-empty">No items match your filters.</p>';
      return;
    }
    grid.innerHTML = list.map(itemHtml).join('');
  }

  async function refresh() {
    const grid = document.getElementById('mediaLibraryGrid');
    if (grid) grid.innerHTML = '<p class="empty-hint">Loading…</p>';
    await loadLibrary();
    providerOptions();
    render();
  }

  function open() {
    const modal = document.getElementById('mediaLibraryModal');
    if (!modal) return;
    modal.classList.remove('hidden');
    refresh();
  }

  function close() {
    const modal = document.getElementById('mediaLibraryModal');
    if (modal) modal.classList.add('hidden');
  }

  function setup() {
    const modal = document.getElementById('mediaLibraryModal');
    if (!modal) return;
    const openBtn = document.getElementById('openMediaLibraryBtn');
    if (openBtn) openBtn.addEventListener('click', open);
    const openNavBtn = document.getElementById('openMediaLibraryNavBtn');
    if (openNavBtn) openNavBtn.addEventListener('click', open);
    const closeBtns = ['closeMediaLibraryBtn', 'closeMediaLibraryFooterBtn']
      .map((id) => document.getElementById(id)).filter(Boolean);
    closeBtns.forEach((b) => b.addEventListener('click', close));
    ['mediaLibRefreshBtn', 'mediaLibraryRefreshFooterBtn'].forEach((id) => {
      const b = document.getElementById(id);
      if (b) b.addEventListener('click', refresh);
    });
    ['mediaLibSearch', 'mediaLibTypeFilter', 'mediaLibProviderFilter', 'mediaLibSort'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('input', render);
      if (el && el.tagName === 'SELECT') el.addEventListener('change', render);
    });
    if (window.ModalManager) window.ModalManager.registerModal('mediaLibraryModal', close);
  }

  setup();
})();
