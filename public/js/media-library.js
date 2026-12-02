// ── Media Library — browse all generated media on disk ──
(function () {
  const state = { items: [] };

  const esc = s =>
    String(s == null ? '' : s).replace(
      /[&<>"']/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );

  const fmtSize = n => {
    if (!n && n !== 0) return '';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  };

  const fmtDate = ms => {
    if (!ms) return '';
    const d = new Date(ms);
    const p = x => String(x).padStart(2, '0');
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
    const providers = [...new Set(state.items.map(i => i.provider))].sort();
    sel.innerHTML =
      '<option value="all">All providers</option>' +
      providers.map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
    sel.value = providers.includes(cur) ? cur : 'all';
  }

  function filters() {
    const q = (document.getElementById('mediaLibSearch') || {}).value || '';
    const type = (document.getElementById('mediaLibTypeFilter') || {}).value || 'all';
    const prov = (document.getElementById('mediaLibProviderFilter') || {}).value || 'all';
    const sort = (document.getElementById('mediaLibSort') || {}).value || 'newest';
    let out = state.items.filter(i => {
      if (type !== 'all' && i.type !== type) return false;
      if (prov !== 'all' && i.provider !== prov) return false;
      if (q && !i.name.toLowerCase().includes(q.toLowerCase())) return false;
      return true;
    });
    const cmp =
      {
        newest: (a, b) => b.mtime - a.mtime,
        oldest: (a, b) => a.mtime - b.mtime,
        name: (a, b) => a.name.localeCompare(b.name),
        size: (a, b) => b.size - a.size,
      }[sort] || ((a, b) => b.mtime - a.mtime);
    out.sort(cmp);
    return out;
  }

  function itemHtml(item) {
    const typeChip =
      item.type === 'image'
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
      media = `<img class="media-lib-thumb" src="${esc(item.url)}" alt="${esc(item.name)}" loading="lazy" data-action="open-image-lightbox" data-src="${esc(item.url)}" data-alt="${esc(item.name)}" />`;
    }
    return `
      <div class="media-lib-item" data-type="${esc(item.type)}" data-provider="${esc(item.provider)}">
        ${media}
        <div class="media-lib-actions">
          <a href="${esc(item.url)}" download="${esc(item.name)}" title="Download">⬇️</a>
          ${item.type === 'image' ? `<button type="button" title="Open" data-action="open-image-lightbox" data-src="${esc(item.url)}" data-alt="${esc(item.name)}">🔍</button>` : ''}
          <button type="button" title="Delete" data-action="delete-media-asset" data-path="${esc(item.path)}" data-name="${esc(item.name)}">🗑️</button>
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
      grid.innerHTML =
        '<p class="empty-hint media-lib-empty">No generated media found yet. Generate an image or video and it will appear here.</p>';
      return;
    }
    if (!list.length) {
      grid.innerHTML = '<p class="empty-hint media-lib-empty">No items match your filters.</p>';
      return;
    }
    grid.innerHTML = list.map(itemHtml).join('');
  }

  async function deleteAsset(relPath, displayName) {
    const ok =
      typeof window.showConfirm === 'function'
        ? await window.showConfirm(`Delete "${displayName || relPath}" from disk? This cannot be undone.`, {
            title: 'Delete Media Asset',
            confirmText: 'Delete',
            danger: true,
          })
        : true;
    if (!ok) return;
    try {
      const res = await fetch(`/api/media/${encodeURIComponent(relPath)}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        if (typeof window.showToast === 'function') window.showToast(data.error || 'Delete failed', 'error');
        return;
      }
      if (typeof window.showToast === 'function') window.showToast(`Deleted ${displayName || relPath}`, 'success');
      await refresh();
      if (typeof window.refreshGalleryBadge === 'function') {
        Promise.resolve(window.refreshGalleryBadge()).catch(() => {});
      }
    } catch (err) {
      if (typeof window.showToast === 'function') window.showToast(`Delete failed: ${err.message}`, 'error');
    }
  }

  async function refresh() {
    const grid = document.getElementById('mediaLibraryGrid');
    if (grid) grid.innerHTML = '<p class="empty-hint">Loading…</p>';
    await loadLibrary();
    providerOptions();
    render();
  }

  function openTab() {
    if (typeof window.activateTab === 'function') {
      window.activateTab('library');
    } else {
      document.querySelector('.nav-tab[data-tab="library"]')?.click();
    }
  }

  function setup() {
    const panel = document.getElementById('panel-library');
    if (!panel) return;
    const openBtn = document.getElementById('openMediaLibraryBtn');
    if (openBtn) openBtn.addEventListener('click', openTab);
    const openStudioBtn = document.getElementById('openMediaStudioFromLibBtn');
    if (openStudioBtn) {
      openStudioBtn.addEventListener('click', () => {
        if (typeof window.activateTab === 'function') window.activateTab('studio');
      });
    }
    const refreshBtn = document.getElementById('mediaLibRefreshBtn');
    if (refreshBtn) refreshBtn.addEventListener('click', refresh);
    ['mediaLibSearch', 'mediaLibTypeFilter', 'mediaLibProviderFilter', 'mediaLibSort'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('input', render);
      if (el && el.tagName === 'SELECT') el.addEventListener('change', render);
    });
    const grid = document.getElementById('mediaLibraryGrid');
    if (grid) {
      grid.addEventListener('click', e => {
        const delBtn = e.target.closest('[data-action="delete-media-asset"]');
        if (delBtn) {
          e.preventDefault();
          e.stopPropagation();
          deleteAsset(delBtn.dataset.path || '', delBtn.dataset.name || '');
          return;
        }
        const openTrigger = e.target.closest('[data-action="open-image-lightbox"]');
        if (openTrigger) {
          e.preventDefault();
          e.stopPropagation();
          const clickedSrc =
            openTrigger.dataset.src ||
            (openTrigger.tagName === 'IMG' ? openTrigger.getAttribute('src') || openTrigger.src : '');
          const title = openTrigger.dataset.title || openTrigger.dataset.alt || openTrigger.getAttribute('alt') || '';
          const imageItems = filters()
            .filter(i => i.type === 'image')
            .map(i => ({
              src: i.url,
              fileName: i.name,
              alt: i.name,
              meta: i.provider || '',
            }));
          const index = imageItems.findIndex(i => i.src === clickedSrc);
          if (typeof window.openImageLightbox === 'function') {
            window.openImageLightbox(clickedSrc, title, {
              items: imageItems,
              index: index >= 0 ? index : 0,
            });
          }
        }
      });
    }
    window.refreshMediaLibrary = refresh;
  }

  setup();
})();
