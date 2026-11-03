let chatImageOverride = null; // per-chat override: { provider, model } | null
let imgModelCache = null;

async function fetchImageModels(force) {
  try {
    const q = force ? '?refresh=1' : '';
    const r = await fetch('/api/img-models' + q);
    const j = await r.json();
    imgModelCache = (j && j.imageModels) || [];
    return imgModelCache;
  } catch {
    return imgModelCache || [];
  }
}

function populateImgDatalist(dlId, models) {
  const dl = document.getElementById(dlId);
  if (!dl) return;
  dl.innerHTML = '';
  const seen = new Set();
  for (const m of models || []) {
    const val = m && (m.id || m.name);
    if (val && !seen.has(val)) {
      seen.add(val);
      const o = document.createElement('option');
      o.value = val;
      if (m.name) o.label = (m.name || val) + (m.author ? ' · ' + m.author : '');
      dl.appendChild(o);
    }
  }
}

async function refreshImgModels(targetDl) {
  const models = await fetchImageModels(true);
  if (targetDl) populateImgDatalist(targetDl, models);
  return models;
}

function getImageDraft() {
  const ig = (currentSettings && currentSettings.imageGen) || {};
  const ov = chatImageOverride;
  return {
    provider: (ov && ov.provider) || ig.provider || 'pollinations',
    model: (ov && ov.model) || ig.model || '',
  };
}

async function runGenerateImage(prompt, provider, model) {
  const container = document.getElementById('chatMessages');
  const row = document.createElement('div');
  row.className = 'message-row message-assistant';
  row.innerHTML = `<div class="bubble-body"><div class="bubble-text">🖼️ Generating image…</div></div>`;
  container.appendChild(row);
  container.scrollTop = container.scrollHeight;
  try {
    const res = await fetch('/api/generate-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, provider, model }),
    });
    const data = await res.json();
    if (data.ok) {
      const resolved = resolveMediaUrl(data.file);
      const fn = String(data.file).split(/[/\\]/).pop() || 'generated_image.png';
      row.querySelector('.bubble-text').innerHTML = `
        <div class="chat-image-card">
          <div class="chat-image-header">
            <div class="chat-image-title">
              <span>🖼️</span>
              <span>${escapeHtml(prompt || fn)}</span>
            </div>
            <div class="chat-image-actions">
              <button class="table-action-btn" onclick="openImageLightbox('${escapeJs(resolved)}', '${escapeJs(fn)}')">
                <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/></svg>
                <span>Zoom</span>
              </button>
              <a class="table-action-btn" href="${escapeHtml(resolved)}" download="${escapeHtml(fn)}" target="_blank">
                <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                <span>Download</span>
              </a>
            </div>
          </div>
          <p style="font-size:12px;color:#94a3b8;margin:6px 12px 4px;">Generated · ${escapeHtml(data.provider)}${data.model ? ' · ' + escapeHtml(data.model) : ''}</p>
          <div class="chat-image-preview-wrapper">
            <img src="${escapeHtml(resolved)}" alt="${escapeHtml(prompt || 'generated image')}" data-original-src="${escapeHtml(data.file)}" class="chat-image-element" onclick="openImageLightbox(this.src, '${escapeJs(fn)}')" onerror="handleChatImageError(this, '${escapeJs(fn)}')" />
          </div>
        </div>`;
    } else {
      row.querySelector('.bubble-text').innerHTML =
        `<p style="color:#ef4444;">Generation failed: ${escapeHtml(data.error || 'unknown error')}</p>`;
    }
  } catch (err) {
    row.querySelector('.bubble-text').innerHTML = `<p style="color:#ef4444;">Error: ${escapeHtml(err.message)}</p>`;
  }
  if (typeof updateContextStats === 'function') updateContextStats();
  if (typeof refreshImageGallery === 'function') refreshImageGallery();
}

function setupImageGen() {
  const genBtn = document.getElementById('genImageBtn');
  const modal = document.getElementById('imgPickerModal');
  if (!genBtn || !modal) return;

  const open = async () => {
    const composer = document.getElementById('composerInput');
    const promptEl = document.getElementById('imgPromptInput');
    if (promptEl && composer && composer.value.trim()) promptEl.value = composer.value.trim();
    const draft = getImageDraft();
    const ps = document.getElementById('imgPickerProviderSelect');
    if (ps) {
      ps.value = draft.provider;
      if (draft.provider === 'cloudflare') {
        refreshImgModels('imgPickerDatalist');
      } else {
        populateImgDatalist('imgPickerDatalist', imgModelCache || []);
      }
    }
    const mi = document.getElementById('imgPickerModelInput');
    if (mi) mi.value = draft.model || '';
    modal.classList.remove('hidden');
  };

  genBtn.addEventListener('click', open);
  const close = () => modal.classList.add('hidden');
  document.getElementById('imgPickerClose').onclick = close;
  document.getElementById('imgPickerCancel').onclick = close;
  document.getElementById('imgPickerRefreshBtn').onclick = () => refreshImgModels('imgPickerDatalist');
  const psSel = document.getElementById('imgPickerProviderSelect');
  if (psSel) {
    psSel.addEventListener('change', () => {
      if (psSel.value === 'cloudflare') {
        refreshImgModels('imgPickerDatalist');
      } else {
        populateImgDatalist('imgPickerDatalist', imgModelCache || []);
      }
    });
  }
  document.getElementById('imgPickerGenerate').onclick = async () => {
    const prompt = document.getElementById('imgPromptInput').value.trim();
    if (!prompt) {
      showToast('Please describe an image first', 'error');
      return;
    }
    const provider = document.getElementById('imgPickerProviderSelect').value;
    const model = document.getElementById('imgPickerModelInput').value.trim();
    chatImageOverride = { provider, model }; // override for THIS chat
    close();
    await runGenerateImage(prompt, provider, model);
  };

  // Settings modal: load image-defaults + live model list when opened
  const setProv = document.getElementById('imgSettingProviderSelect');
  const setModel = document.getElementById('imgSettingModelInput');
  const refreshBtn = document.getElementById('imgRefreshBtn');
  if (refreshBtn) refreshBtn.onclick = () => refreshImgModels('imgSettingDatalist');
  if (setProv) {
    setProv.addEventListener('change', () => {
      if (setProv.value === 'cloudflare') {
        refreshImgModels('imgSettingDatalist');
      } else {
        populateImgDatalist('imgSettingDatalist', imgModelCache || []);
      }
    });
  }
  const origOpenSettingsModal = openSettingsModal;
  openSettingsModal = function () {
    const ig =
      (modalDraftSettings && modalDraftSettings.imageGen) || (currentSettings && currentSettings.imageGen) || {};
    if (setProv) setProv.value = ig.provider || 'pollinations';
    if (setModel) setModel.value = ig.model || '';
    fetchImageModels(false).then(models => populateImgDatalist('imgSettingDatalist', models));
    return origOpenSettingsModal.apply(this, arguments);
  };
}

