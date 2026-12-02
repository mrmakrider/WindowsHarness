// Global Image Lightbox Controls
let currentLightboxZoom = 1;

let currentLightboxSrc = '';
let activeLightboxList = [];
let activeLightboxIndex = -1;

function normalizeLightboxUrl(raw) {
  if (!raw) return '';
  try {
    const u = new URL(String(raw), window.location.origin);
    return u.origin === window.location.origin ? u.pathname + u.search : u.href;
  } catch {
    return String(raw).trim();
  }
}

function findLightboxIndex(list, src) {
  if (!Array.isArray(list) || list.length === 0 || !src) return -1;
  const targetNorm = normalizeLightboxUrl(src);
  return list.findIndex(item => item && (item.src === src || normalizeLightboxUrl(item.src) === targetNorm));
}

function updateLightboxNavControls() {
  const prevBtn = document.getElementById('lightboxPrevBtn');
  const nextBtn = document.getElementById('lightboxNextBtn');
  const counterEl = document.getElementById('lightboxCounter');
  const total = activeLightboxList.length;
  const hasMultiple = total > 1;

  if (prevBtn) prevBtn.classList.toggle('hidden', !hasMultiple);
  if (nextBtn) nextBtn.classList.toggle('hidden', !hasMultiple);

  if (counterEl) {
    if (total > 1 && activeLightboxIndex >= 0) {
      counterEl.textContent = `${activeLightboxIndex + 1} / ${total}`;
      counterEl.classList.remove('hidden');
    } else {
      counterEl.textContent = '';
      counterEl.classList.add('hidden');
    }
  }
}

function openImageLightbox(src, title, opts = {}) {
  const modal = document.getElementById('imageLightboxModal');
  const img = document.getElementById('lightboxImg');
  const titleEl = document.getElementById('lightboxTitle');
  const downloadBtn = document.getElementById('lightboxDownloadBtn');
  if (!modal || !img) return;

  if (Array.isArray(opts.items) && opts.items.length > 0) {
    activeLightboxList = opts.items;
    activeLightboxIndex =
      typeof opts.index === 'number' && opts.index >= 0 && opts.index < activeLightboxList.length
        ? opts.index
        : findLightboxIndex(activeLightboxList, src);
  } else if (opts.preserveList && activeLightboxList.length > 0) {
    activeLightboxIndex =
      typeof opts.index === 'number' && opts.index >= 0 && opts.index < activeLightboxList.length
        ? opts.index
        : findLightboxIndex(activeLightboxList, src);
  } else {
    const defaultList = galleryImagesCache.length ? galleryImagesCache : collectChatImages();
    activeLightboxList = defaultList.length ? defaultList : [{ src, fileName: title || 'Image Preview' }];
    const idx = findLightboxIndex(activeLightboxList, src);
    activeLightboxIndex = idx !== -1 ? idx : 0;
  }

  currentLightboxSrc = src;
  img.src = src;
  currentLightboxZoom = 1;
  img.style.transform = 'scale(1)';

  if (titleEl) titleEl.textContent = title || 'Image Preview';
  if (downloadBtn) {
    downloadBtn.href = src;
    downloadBtn.download = (title || 'image').replace(/[^a-zA-Z0-9._-]/g, '_');
  }

  updateLightboxNavControls();
  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function stepImageLightbox(dir) {
  const modal = document.getElementById('imageLightboxModal');
  if (!modal || modal.classList.contains('hidden')) return;
  const list =
    activeLightboxList.length > 0
      ? activeLightboxList
      : galleryImagesCache.length
        ? galleryImagesCache
        : collectChatImages();
  if (!list.length) return;
  if (activeLightboxList.length === 0) activeLightboxList = list;
  const idx =
    activeLightboxIndex >= 0 && activeLightboxIndex < list.length
      ? activeLightboxIndex
      : findLightboxIndex(list, currentLightboxSrc);
  const nextIdx = idx === -1 ? 0 : (idx + dir + list.length) % list.length;
  const next = list[nextIdx];
  if (next) {
    openImageLightbox(next.src, next.fileName || next.name || next.title || next.alt || 'Image Preview', {
      preserveList: true,
      index: nextIdx,
    });
  }
}

function closeImageLightbox() {
  const modal = document.getElementById('imageLightboxModal');
  if (modal) modal.classList.add('hidden');
  document.body.style.overflow = '';
}
if (window.ModalManager) {
  window.ModalManager.registerModal('imageLightboxModal', closeImageLightbox);
}

function zoomLightbox(delta) {
  currentLightboxZoom = Math.max(0.4, Math.min(4, currentLightboxZoom + delta));
  const img = document.getElementById('lightboxImg');
  if (img) img.style.transform = `scale(${currentLightboxZoom})`;
}

function resetLightboxZoom() {
  currentLightboxZoom = 1;
  const img = document.getElementById('lightboxImg');
  if (img) img.style.transform = 'scale(1)';
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('lightboxPrevBtn')?.addEventListener('click', () => stepImageLightbox(-1));
  document.getElementById('lightboxNextBtn')?.addEventListener('click', () => stepImageLightbox(1));
  document.getElementById('lightboxZoomInBtn')?.addEventListener('click', () => zoomLightbox(0.2));
  document.getElementById('lightboxZoomOutBtn')?.addEventListener('click', () => zoomLightbox(-0.2));
  document.getElementById('lightboxZoomResetBtn')?.addEventListener('click', () => resetLightboxZoom());
  document.getElementById('lightboxCloseBtn')?.addEventListener('click', () => closeImageLightbox());
  document.querySelector('.lightbox-backdrop')?.addEventListener('click', () => closeImageLightbox());
  const modalEl = document.getElementById('imageLightboxModal');
  modalEl?.addEventListener(
    'wheel',
    e => {
      if (modalEl.classList.contains('hidden')) return;
      e.preventDefault();
      zoomLightbox(e.deltaY < 0 ? 0.15 : -0.15);
    },
    { passive: false },
  );
  document.addEventListener('keydown', e => {
    const m = document.getElementById('imageLightboxModal');
    if (!m || m.classList.contains('hidden')) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      stepImageLightbox(1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      stepImageLightbox(-1);
    }
  });
});

// ==========================================================================
// CONVERSATION IMAGE GALLERY
// ==========================================================================
let galleryImagesCache = [];
let galleryOpen = false;

function collectChatImages() {
  const found = [];
  const seen = new Set();

  function addImage(rawSrc, altText, meta) {
    if (!isImageCandidate(rawSrc)) return;
    rawSrc = rawSrc.trim();

    // Extract clean filename and deduplication key
    let fileName = '';
    try {
      const cleanPath = rawSrc.split('?')[0].split('#')[0];
      fileName = cleanPath.split(/[/\\]/).pop() || 'image';
    } catch (_) {
      fileName = 'image';
    }

    const dedupKey = fileName.toLowerCase();
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);

    // Resolve URL to a guaranteed loadable endpoint
    const resolved = resolveMediaUrl(rawSrc);
    if (!resolved) return;

    const alt = altText || fileName;
    found.push({
      src: resolved,
      originalSrc: rawSrc,
      fileName,
      alt,
      meta: meta || '',
    });
  }

  // 1. Scan DOM #chatMessages for all images
  const container = document.getElementById('chatMessages');
  if (container) {
    container.querySelectorAll('img').forEach(img => {
      if (img.classList.contains('icon-img')) return;
      const rawSrc = img.getAttribute('data-original-src') || img.getAttribute('src') || '';
      addImage(rawSrc, img.alt, 'Chat image');
    });
  }

  // 2. Scan chatHistory messages for any images (markdown, html, tool outputs, bare paths)
  if (Array.isArray(chatHistory)) {
    chatHistory.forEach((m, idx) => {
      if (!m) return;

      // Check text / markdown content
      if (typeof m.content === 'string') {
        // Strip code blocks so code snippets like `<img src="${e.data_url}">` are not treated as images to load
        const contentWithoutCode = m.content.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]+`/g, '');

        // Markdown ![alt](url)
        const mdImgRegex = /!\[([^\]]*)\]\(([^)]+)\)/g;
        let match;
        while ((match = mdImgRegex.exec(contentWithoutCode)) !== null) {
          addImage(match[2], match[1], `Message #${idx + 1}`);
        }

        // HTML <img src="...">
        const htmlImgRegex = /<img[^>]+src=["']([^"']+)["'][^>]*>/gi;
        while ((match = htmlImgRegex.exec(contentWithoutCode)) !== null) {
          const altMatch = /alt=["']([^"']*)["']/i.exec(match[0]);
          addImage(match[1], altMatch ? altMatch[1] : '', `Message #${idx + 1}`);
        }
      }

      // Check tool call arguments and results
      if (m.role === 'tool' && m.content) {
        try {
          const parsed = typeof m.content === 'string' ? JSON.parse(m.content) : m.content;
          if (parsed && typeof parsed === 'object') {
            const candKeys = ['relativePath', 'file', 'path', 'screenshot', 'abs', 'image', 'url'];
            for (const key of candKeys) {
              const val = parsed[key];
              if (isImageCandidate(val)) {
                addImage(val, parsed.name || '', m.toolName || 'Tool output');
                break; // Found primary image for this tool output
              }
            }
          }
        } catch (_) {}
      }
    });
  }

  // Reverse so newest images appear first
  return found.reverse();
}

function updateGalleryBadge() {
  const badge = document.getElementById('galleryCountBadge');
  const totalBadge = document.getElementById('galleryTotalBadge');
  const count = collectChatImages().length;
  if (badge) {
    if (count > 0) {
      badge.textContent = count;
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  }
  if (totalBadge) totalBadge.textContent = `${count} image${count === 1 ? '' : 's'}`;
  return count;
}

function refreshGalleryGrid() {
  const grid = document.getElementById('imageGalleryGrid');
  const totalBadge = document.getElementById('galleryTotalBadge');
  if (!grid) return;
  galleryImagesCache = collectChatImages();
  if (totalBadge)
    totalBadge.textContent = `${galleryImagesCache.length} image${galleryImagesCache.length === 1 ? '' : 's'}`;

  if (galleryImagesCache.length === 0) {
    grid.innerHTML =
      '<p class="empty-hint" style="grid-column: 1 / -1;">No images in this conversation yet. Ask the agent to create or show images and they will appear here.</p>';
    return;
  }

  grid.innerHTML = '';
  galleryImagesCache.forEach((img, idx) => {
    const item = document.createElement('div');
    item.className = 'gallery-image-item';
    item.title = `${img.fileName}${img.alt && img.alt !== img.fileName ? ` — ${img.alt}` : ''}`;
    const resolvedSrc = resolveMediaUrl(img.src);
    item.innerHTML = `
      <span class="gallery-image-index">${idx + 1}</span>
      <img src="${escapeHtml(resolvedSrc)}" alt="${escapeHtml(img.alt)}">
      <button class="gallery-image-zoom" title="Zoom image">🔍</button>
      <div class="gallery-image-overlay">
        <span class="gallery-image-name">${escapeHtml(img.fileName)}</span>
      </div>
    `;

    const imgEl = item.querySelector('img');
    imgEl.onerror = () => {
      item.classList.add('gallery-item-error');
      item.innerHTML = `
        <span class="gallery-image-index">${idx + 1}</span>
        <div class="gallery-image-placeholder">
          <span>🖼️</span>
          <span class="gallery-placeholder-name">${escapeHtml(img.fileName)}</span>
          <span class="gallery-placeholder-err">Failed to load</span>
        </div>
      `;
    };

    const zoomBtn = item.querySelector('.gallery-image-zoom');
    if (zoomBtn) {
      zoomBtn.addEventListener('click', e => {
        e.stopPropagation();
        openImageLightbox(resolvedSrc, img.fileName);
      });
    }
    item.addEventListener('click', () => {
      openImageLightbox(resolvedSrc, img.fileName);
    });
    grid.appendChild(item);
  });
}

function openImageGallery() {
  const modal = document.getElementById('imageGalleryModal');
  if (!modal) return;
  galleryOpen = true;
  modal.classList.remove('hidden');
  refreshGalleryGrid();
}

function closeImageGallery() {
  const modal = document.getElementById('imageGalleryModal');
  if (modal) modal.classList.add('hidden');
  galleryOpen = false;
}
if (window.ModalManager) {
  window.ModalManager.registerModal('imageGalleryModal', closeImageGallery);
}

function setupImageGallery() {
  const openBtn = document.getElementById('openImageGalleryBtn');
  if (openBtn) openBtn.addEventListener('click', openImageGallery);
  const closeBtn = document.getElementById('closeImageGalleryBtn');
  if (closeBtn) closeBtn.addEventListener('click', closeImageGallery);
  const closeFooterBtn = document.getElementById('closeImageGalleryFooterBtn');
  if (closeFooterBtn) closeFooterBtn.addEventListener('click', closeImageGallery);
  const refreshBtn = document.getElementById('imageGalleryRefreshBtn');
  if (refreshBtn) refreshBtn.addEventListener('click', refreshGalleryGrid);

  window.refreshGalleryBadge = () => {
    updateGalleryBadge();
    if (galleryOpen) refreshGalleryGrid();
  };

  updateGalleryBadge();
}

// ==========================================================================
// CONVERSATION IMAGE GALLERY END
// ==========================================================================

function handleChatImageError(img, alt) {
  const card = img.closest('.chat-image-card');
  if (card) {
    img.style.display = 'none';
    const fallback = document.createElement('div');
    fallback.className = 'image-fallback-badge';
    fallback.innerHTML = `
      <div class="fallback-icon">⚠️</div>
      <div class="fallback-text">
        <span class="fallback-title">Image could not be loaded</span>
        <span class="fallback-path font-mono">${escapeHtml(img.getAttribute('data-original-src') || img.src)}</span>
      </div>
    `;
    card.querySelector('.chat-image-preview-wrapper')?.appendChild(fallback);
  }
}

function exportTableToCsv(btn) {
  const card = btn.closest('.table-card');
  if (!card) return;
  const table = card.querySelector('table');
  if (!table) return;

  const rows = Array.from(table.querySelectorAll('tr'));
  const csvContent = rows
    .map(r => {
      const cells = Array.from(r.querySelectorAll('th, td'));
      return cells
        .map(c => {
          let text = c.innerText.replace(/"/g, '""').trim();
          return `"${text}"`;
        })
        .join(',');
    })
    .join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'table_export_' + Date.now() + '.csv';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function copyTableMarkdown(btn) {
  const card = btn.closest('.table-card');
  if (!card) return;
  const table = card.querySelector('table');
  const raw = table ? decodeURIComponent(table.getAttribute('data-raw') || '') : '';
  if (raw) {
    navigator.clipboard.writeText(raw).then(() => {
      const orig = btn.innerHTML;
      btn.innerHTML = '<span>✅ Copied!</span>';
      setTimeout(() => {
        btn.innerHTML = orig;
      }, 1500);
    });
  }
}

function exportChartSvg(btn) {
  const card = btn.closest('.chart-card');
  if (!card) return;
  const svg = card.querySelector('svg');
  if (!svg) return;
  const svgData = new XMLSerializer().serializeToString(svg);
  const blob = new Blob([svgData], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'chart_export_' + Date.now() + '.svg';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function copyChartData(btn) {
  const card = btn.closest('.chart-card');
  if (!card) return;
  const raw = decodeURIComponent(card.getAttribute('data-raw') || '');
  if (raw) {
    navigator.clipboard.writeText(raw).then(() => {
      const orig = btn.innerHTML;
      btn.innerHTML = '<span>✅ Copied!</span>';
      setTimeout(() => {
        btn.innerHTML = orig;
      }, 1500);
    });
  }
}

// Explicit window exports for delegated event dispatch and external callers
window.openImageLightbox = openImageLightbox;
window.stepImageLightbox = stepImageLightbox;
window.closeImageLightbox = closeImageLightbox;
window.zoomLightbox = zoomLightbox;
window.resetLightboxZoom = resetLightboxZoom;
window.handleChatImageError = handleChatImageError;
window.exportTableToCsv = exportTableToCsv;
window.copyTableMarkdown = copyTableMarkdown;
window.exportChartSvg = exportChartSvg;
window.copyChartData = copyChartData;
window.openImageGallery = openImageGallery;
window.closeImageGallery = closeImageGallery;
