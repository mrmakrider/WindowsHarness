let chatImageOverride = null; // per-chat override: { provider, model, video } | null
const imgModelCacheMap = new Map();
let videoModelCache = null;
let audioModelCache = null;

async function fetchImageModels(force, provider, extraParams) {
  try {
    const prov = provider || document.getElementById('imgSettingProviderSelect')?.value || 'auto';
    const q = new URLSearchParams({ provider: prov });
    if (force) q.set('refresh', '1');
    if (extraParams && typeof extraParams === 'object') {
      for (const [k, v] of Object.entries(extraParams)) {
        if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
      }
    }
    const r = await fetch('/api/img-models?' + q.toString());
    const j = await r.json();
    const list = (j && j.imageModels) || [];
    imgModelCacheMap.set(prov, list);
    return list;
  } catch (err) {
    console.warn('fetchImageModels error:', err.message);
    const prov = provider || 'auto';
    return imgModelCacheMap.get(prov) || [];
  }
}

function populateModelPresetDropdown(
  selectEl,
  datalistEl,
  models,
  currentVal,
  inputEl,
  defaultPlaceholder,
  opts = {},
) {
  const selectFirstIfUnmatched = Boolean(opts && opts.selectFirstIfUnmatched);
  if (selectEl) {
    selectEl.innerHTML = '';
    const placeholder =
      defaultPlaceholder ||
      (models && models.length ? `-- Choose from ${models.length} Models --` : '-- No Models Discovered --');
    const defaultOpt = document.createElement('option');
    defaultOpt.value = '';
    defaultOpt.textContent = placeholder;
    selectEl.appendChild(defaultOpt);

    let matched = false;
    for (const m of models || []) {
      const val = m && (m.id || m.name);
      if (!val) continue;
      const opt = document.createElement('option');
      opt.value = val;
      const label = m.name || val;
      const note = m.note || (m.author ? `by ${m.author}` : '');
      opt.textContent = `${label}${note ? ` · ${note}` : ''}`;
      if (val === currentVal) {
        opt.selected = true;
        matched = true;
      }
      selectEl.appendChild(opt);
    }

    if (!matched && models && models.length > 0 && inputEl && (!currentVal || !currentVal.trim() || selectFirstIfUnmatched)) {
      inputEl.value = models[0].id || models[0].name;
      selectEl.value = inputEl.value;
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    }

    selectEl.onchange = () => {
      if (selectEl.value && inputEl) {
        inputEl.value = selectEl.value;
        inputEl.dispatchEvent(new Event('input', { bubbles: true }));
        inputEl.dispatchEvent(new Event('change', { bubbles: true }));
      }
    };
  }

  if (datalistEl) {
    datalistEl.innerHTML = '';
    const seen = new Set();
    for (const m of models || []) {
      const val = m && (m.id || m.name);
      if (val && !seen.has(val)) {
        seen.add(val);
        const o = document.createElement('option');
        o.value = val;
        if (m.name) o.label = (m.name || val) + (m.author ? ' · ' + m.author : '');
        datalistEl.appendChild(o);
      }
    }
  }

  if (inputEl && (!inputEl.value || !inputEl.value.trim()) && models && models.length > 0) {
    inputEl.value = models[0].id || models[0].name;
    if (selectEl) selectEl.value = inputEl.value;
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

/**
 * Resolve a custom provider's own saved models (from its provider config).
 * Used as a fallback when live discovery returns nothing — so a custom provider
 * still shows ONLY its own models, never the global built-in catalog.
 */
function getCustomSavedModels(provider) {
  if (!provider) return [];
  const providers =
    (typeof modalDraftSettings !== 'undefined' && modalDraftSettings && modalDraftSettings.providers) ||
    (typeof currentSettings !== 'undefined' && currentSettings && currentSettings.providers) ||
    {};
  const p = providers[provider];
  if (!p) return [];
  return (Array.isArray(p.models) ? p.models : []).filter(m => m && m.id);
}

async function refreshImgModels(targetDl, btnEl, specificProvider, opts = {}) {
  const isPicker = targetDl === 'imgPickerDatalist' || (!targetDl && btnEl && btnEl.id === 'imgPickerRefreshBtn');
  const btn =
    btnEl || (isPicker ? document.getElementById('imgPickerRefreshBtn') : document.getElementById('imgRefreshBtn'));

  const selectEl = isPicker
    ? document.getElementById('imgPickerModelPresetSelect')
    : document.getElementById('imgSettingModelPresetSelect');

  const inputEl = isPicker
    ? document.getElementById('imgPickerModelInput')
    : document.getElementById('imgSettingModelInput');

  const datalistEl = document.getElementById(targetDl || (isPicker ? 'imgPickerDatalist' : 'imgSettingDatalist'));

  const providerSelect = isPicker
    ? document.getElementById('imgPickerProviderSelect')
    : document.getElementById('imgSettingProviderSelect');

  const provider = specificProvider || (providerSelect ? providerSelect.value : 'auto');

  const origText = btn ? btn.textContent : '🔄 Refresh Models';
  if (btn) {
    btn.textContent = '⏳ Refreshing...';
    btn.disabled = true;
  }

  try {
    const extra = {};
    if (!isPicker) {
      const apiKey = document.getElementById('imgSettingApiKeyInput')?.value.trim();
      const baseUrl = document.getElementById('imgSettingBaseUrlInput')?.value.trim();
      const customHeaders = document.getElementById('imgSettingCustomHeadersInput')?.value.trim();
      if (apiKey) extra.apiKey = apiKey;
      if (baseUrl) extra.baseUrl = baseUrl;
      if (customHeaders) extra.customHeaders = customHeaders;
    }

    let models = await fetchImageModels(true, provider, extra);

    // Custom providers show only their own models. If live discovery returns
    // nothing (e.g. endpoint doesn't expose /v1/models), fall back to the
    // provider's saved models — never the global built-in catalog.
    if (!models || models.length === 0) {
      models = getCustomSavedModels(provider);
    }
    const populated = models || [];

    populateModelPresetDropdown(
      selectEl,
      datalistEl,
      populated,
      inputEl?.value?.trim(),
      inputEl,
      populated.length ? `-- ${populated.length} Model(s) (${provider}) --` : `-- No Models for ${provider} --`,
      opts,
    );

    if (btn) {
      btn.textContent = populated.length ? `✓ Refreshed (${populated.length})` : '✓ Refreshed';
    }
    return populated;
  } catch (err) {
    if (btn) btn.textContent = '⚠️ Refresh Failed';
    console.error('refreshImgModels error:', err);
  } finally {
    if (btn) {
      setTimeout(() => {
        btn.textContent = origText;
        btn.disabled = false;
      }, 2500);
    }
  }
}

async function fetchVideoModels(force, provider, extraParams) {
  try {
    const prov = provider || document.getElementById('videoSettingProviderSelect')?.value || 'auto';
    const q = new URLSearchParams({ provider: prov });
    if (force) q.set('refresh', '1');
    if (extraParams && typeof extraParams === 'object') {
      if (extraParams.baseUrl) q.set('baseUrl', extraParams.baseUrl);
      if (extraParams.apiKey) q.set('apiKey', extraParams.apiKey);
      if (extraParams.customHeaders) {
        q.set(
          'customHeaders',
          typeof extraParams.customHeaders === 'object'
            ? JSON.stringify(extraParams.customHeaders)
            : extraParams.customHeaders,
        );
      }
    }
    const r = await fetch('/api/video-models?' + q.toString());
    const j = await r.json();
    videoModelCache = (j && j.videoModels) || [];
    return videoModelCache;
  } catch (err) {
    console.warn('fetchVideoModels error:', err.message);
    return videoModelCache || [];
  }
}

async function refreshVideoModels(btnEl, specificProvider) {
  const btn = btnEl || document.getElementById('videoRefreshBtn');
  const selectEl = document.getElementById('videoSettingModelPresetSelect');
  const inputEl = document.getElementById('videoSettingModelInput');
  const datalistEl = document.getElementById('videoSettingDatalist');
  const provider = specificProvider || document.getElementById('videoSettingProviderSelect')?.value || 'auto';

  const origText = btn ? btn.textContent : '🔄 Refresh Models';
  if (btn) {
    btn.textContent = '⏳ Refreshing...';
    btn.disabled = true;
  }

  try {
    const extra = {};
    const baseUrl = document.getElementById('videoSettingBaseUrlInput')?.value.trim();
    const apiKey = document.getElementById('videoSettingApiKeyInput')?.value.trim();
    const customHeaders = document.getElementById('videoSettingCustomHeadersInput')?.value.trim();
    if (baseUrl) extra.baseUrl = baseUrl;
    if (apiKey) extra.apiKey = apiKey;
    if (customHeaders) extra.customHeaders = customHeaders;

    let models = await fetchVideoModels(true, provider, extra);
    if (!models || models.length === 0) {
      models = getCustomSavedModels(provider);
    }
    const populated = models || [];

    populateModelPresetDropdown(
      selectEl,
      datalistEl,
      populated,
      inputEl?.value?.trim(),
      inputEl,
      populated.length ? `-- ${populated.length} Model(s) (${provider}) --` : `-- No Models for ${provider} --`,
    );
    if (btn) {
      btn.textContent = populated.length ? `✓ Refreshed (${populated.length})` : '✓ Refreshed';
    }
    return populated;
  } catch (err) {
    if (btn) btn.textContent = '⚠️ Refresh Failed';
  } finally {
    if (btn) {
      setTimeout(() => {
        btn.textContent = origText;
        btn.disabled = false;
      }, 2500);
    }
  }
}

async function fetchAudioModels(force, provider, type, extraParams) {
  try {
    const kind = type === 'stt' ? 'stt' : 'tts';
    const prov =
      provider ||
      (kind === 'stt'
        ? document.getElementById('audioSettingSttProviderSelect')?.value
        : document.getElementById('audioSettingProviderSelect')?.value) ||
      'browser';
    const q = new URLSearchParams({ provider: prov, type: kind });
    if (force) q.set('refresh', '1');
    if (extraParams && typeof extraParams === 'object') {
      if (extraParams.baseUrl) q.set('baseUrl', extraParams.baseUrl);
      if (extraParams.apiKey) q.set('apiKey', extraParams.apiKey);
      if (extraParams.customHeaders) {
        q.set(
          'customHeaders',
          typeof extraParams.customHeaders === 'object'
            ? JSON.stringify(extraParams.customHeaders)
            : extraParams.customHeaders,
        );
      }
    }
    const r = await fetch('/api/audio-models?' + q.toString());
    const j = await r.json();
    return (j && j.audioModels) || [];
  } catch (err) {
    console.warn('fetchAudioModels error:', err.message);
    return [];
  }
}

async function refreshAudioModels(btnEl) {
  const btn = btnEl || document.getElementById('audioRefreshBtn');
  const ttsSelect = document.getElementById('audioSettingModelPresetSelect');
  const ttsInput = document.getElementById('audioSettingModelInput');
  const ttsDatalist = document.getElementById('audioSettingDatalist');
  const ttsProv = document.getElementById('audioSettingProviderSelect')?.value || 'browser';

  const sttSelect = document.getElementById('audioSettingSttModelPresetSelect');
  const sttInput = document.getElementById('audioSettingSttModelInput');
  const sttDatalist = document.getElementById('audioSettingSttDatalist');
  const sttProv = document.getElementById('audioSettingSttProviderSelect')?.value || 'browser';

  const origText = btn ? btn.textContent : '🔄 Refresh Models';
  if (btn) {
    btn.textContent = '⏳ Refreshing...';
    btn.disabled = true;
  }

  try {
    const ttsExtra = {};
    const ttsBase = document.getElementById('audioSettingBaseUrlInput')?.value.trim();
    const ttsKey = document.getElementById('audioSettingApiKeyInput')?.value.trim();
    const ttsHeaders = document.getElementById('audioSettingCustomHeadersInput')?.value.trim();
    if (ttsBase) ttsExtra.baseUrl = ttsBase;
    if (ttsKey) ttsExtra.apiKey = ttsKey;
    if (ttsHeaders) ttsExtra.customHeaders = ttsHeaders;

    const sttExtra = {};
    const sttBase = document.getElementById('audioSettingSttBaseUrlInput')?.value.trim();
    const sttKey = document.getElementById('audioSettingSttApiKeyInput')?.value.trim();
    if (sttBase) sttExtra.baseUrl = sttBase;
    if (sttKey) sttExtra.apiKey = sttKey;

    let [ttsModels, sttModels] = await Promise.all([
      fetchAudioModels(true, ttsProv, 'tts', ttsExtra),
      fetchAudioModels(true, sttProv, 'stt', sttExtra),
    ]);

    if (!ttsModels || ttsModels.length === 0) ttsModels = getCustomSavedModels(ttsProv);
    if (!sttModels || sttModels.length === 0) sttModels = getCustomSavedModels(sttProv);
    const ttsPopulated = ttsModels || [];
    const sttPopulated = sttModels || [];

    populateModelPresetDropdown(
      ttsSelect,
      ttsDatalist,
      ttsPopulated,
      ttsInput?.value?.trim(),
      ttsInput,
      ttsPopulated.length
        ? `-- ${ttsPopulated.length} Model(s) (${ttsProv}) --`
        : `-- No Models for ${ttsProv} --`,
    );

    populateModelPresetDropdown(
      sttSelect,
      sttDatalist,
      sttPopulated,
      sttInput?.value?.trim(),
      sttInput,
      sttPopulated.length
        ? `-- ${sttPopulated.length} Model(s) (${sttProv}) --`
        : `-- No Models for ${sttProv} --`,
    );

    if (btn) {
      btn.textContent = `✓ Refreshed (${ttsPopulated.length + sttPopulated.length})`;
    }
  } catch (err) {
    if (btn) btn.textContent = '⚠️ Refresh Failed';
  } finally {
    if (btn) {
      setTimeout(() => {
        btn.textContent = origText;
        btn.disabled = false;
      }, 2500);
    }
  }
}

function getImageDraft() {
  const ig = (typeof currentSettings !== 'undefined' && currentSettings && currentSettings.imageGen) || {};
  const ov = chatImageOverride;
  return {
    provider: (ov && ov.provider) || ig.provider || 'pollinations',
    model: (ov && ov.model) || ig.model || '',
  };
}

async function runGenerateImage(prompt, provider, model, video, extraOpts = {}) {
  const container = document.getElementById('chatMessages');
  const row = document.createElement('div');
  row.className = 'chatgpt-message assistant';
  const busyText = video ? '🎬 Generating video…' : '🖼️ Generating image…';
  row.innerHTML = `<div class="chatgpt-bubble"><div class="chatgpt-bubble-content">${busyText}</div></div>`;
  container.appendChild(row);
  container.scrollTop = container.scrollHeight;
  try {
    const payload = {
      prompt,
      provider,
      model,
      video: !!video,
      vmodel: video ? provider : undefined,
      ...extraOpts,
    };
    const res = await fetch('/api/generate-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (data.ok) {
      const resolved = resolveMediaUrl(data.file);
      const fn = String(data.file).split(/[/\\]/).pop() || (video ? 'generated_video.mp4' : 'generated_image.png');
      const isVideo = video || data.kind === 'video';
      const icon = isVideo ? '🎬' : '🖼️';
      const mediaHtml = isVideo
        ? `<video src="${escapeHtml(resolved)}" controls class="chat-image-element" style="max-width:100%;border-radius:10px;background:#000;"></video>`
        : `<img src="${escapeHtml(resolved)}" alt="${escapeHtml(prompt || 'generated image')}" data-original-src="${escapeHtml(data.file)}" class="chat-image-element" data-action="open-image-lightbox" data-alt="${escapeHtml(fn)}" />`;
      row.querySelector('.chatgpt-bubble-content').innerHTML = `
        <div class="chat-image-card">
          <div class="chat-image-header">
            <div class="chat-image-title">
              <span>${icon}</span>
              <span>${escapeHtml(prompt || fn)}</span>
            </div>
            <div class="chat-image-actions">
              <a class="table-action-btn" href="${escapeHtml(resolved)}" download="${escapeHtml(fn)}" target="_blank">
                <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                <span>Download</span>
              </a>
            </div>
          </div>
          <p style="font-size:12px;color:#94a3b8;margin:6px 12px 4px;">Generated · ${escapeHtml(data.provider)}${data.model ? ' · ' + escapeHtml(data.model) : ''}</p>
          <div class="chat-image-preview-wrapper">${mediaHtml}</div>
        </div>`;
    } else {
      row.querySelector('.chatgpt-bubble-content').innerHTML =
        `<p style="color:#ef4444;">Generation failed: ${escapeHtml(data.error || 'unknown error')}</p>`;
    }
  } catch (err) {
    row.querySelector('.chatgpt-bubble-content').innerHTML =
      `<p style="color:#ef4444;">Error: ${escapeHtml(err.message)}</p>`;
  }
  if (typeof updateContextStats === 'function') updateContextStats();
  if (typeof refreshImageGallery === 'function') refreshImageGallery();
}

function applyProviderHint(provider) {
  const hint = document.getElementById('imgPickerHint');
  if (!hint) return;
  hint.textContent =
    provider === 'mai'
      ? 'Microsoft MAI Image (Web) generates through your signed-in Microsoft account in the Harness browser — no API key needed.'
      : provider === 'ezmaker'
        ? 'EzMaker AI Image (Web) is free with no sign-up — it opens the EzMaker playground in the Harness browser and captures the result. Note: after frequent use it may ask for a Cloudflare "Security verification" once.'
        : provider === 'custom'
          ? 'Custom / Local endpoint uses your own OpenAI-compatible server (ComfyUI, Automatic1111, vLLM, or Ollama).'
          : 'Defaults come from Settings & Configuration; choosing here overrides for this chat only. A new chat returns to the configured defaults. Video works with fal.ai or Google Gemini (Veo 3).';
}

function setupImageGen() {
  const genBtn = document.getElementById('genImageBtn');
  const modal = document.getElementById('imgPickerModal');
  if (!genBtn || !modal) return;

  const updateCustomVisibility = p => {
    const customPanel = document.getElementById('imgPickerCustomConfig');
    if (!customPanel) return;
    if (p === 'custom' || p === 'openai-compat') {
      customPanel.classList.remove('hidden');
    } else {
      customPanel.classList.add('hidden');
    }
  };

  const open = async () => {
    const composer = document.getElementById('composerInput');
    const promptEl = document.getElementById('imgPromptInput');
    if (promptEl && composer && composer.value.trim()) promptEl.value = composer.value.trim();
    const draft = getImageDraft();
    const ps = document.getElementById('imgPickerProviderSelect');
    if (ps) {
      ps.value = draft.provider || 'auto';
      refreshImgModels('imgPickerDatalist', null, ps.value);
      applyProviderHint(ps.value);
      updateCustomVisibility(ps.value);
    }
    const mi = document.getElementById('imgPickerModelInput');
    if (mi && draft.model) mi.value = draft.model;

    // Load defaults from current settings
    const settings = typeof currentSettings !== 'undefined' ? currentSettings : window.currentSettings || {};
    const ig = settings.imageGen || {};
    const bu = document.getElementById('imgPickerBaseUrlInput');
    if (bu && !bu.value) bu.value = ig.apiBase || '';
    const ak = document.getElementById('imgPickerApiKeyInput');
    if (ak && !ak.value && ig.apiKey && ig.apiKey !== '•••set•••') ak.value = ig.apiKey;
    const as = document.getElementById('imgPickerAspectSelect');
    if (as && ig.aspectRatio) as.value = ig.aspectRatio;

    modal.classList.remove('hidden');
  };

  genBtn.addEventListener('click', open);
  const close = () => modal.classList.add('hidden');
  if (window.ModalManager) {
    window.ModalManager.registerModal('imgPickerModal', close);
  }
  document.getElementById('imgPickerClose').onclick = close;
  document.getElementById('imgPickerCancel').onclick = close;
  document.getElementById('imgPickerRefreshBtn').onclick = e => refreshImgModels('imgPickerDatalist', e.currentTarget);

  const psSel = document.getElementById('imgPickerProviderSelect');
  if (psSel) {
    psSel.addEventListener('change', () => {
      refreshImgModels('imgPickerDatalist', null, psSel.value);
      applyProviderHint(psSel.value);
      updateCustomVisibility(psSel.value);
    });
  }

  // Quick chips for local endpoints
  document.querySelectorAll('[data-fill-modal-img-url]').forEach(btn => {
    btn.onclick = () => {
      const url = btn.getAttribute('data-fill-modal-img-url');
      const bu = document.getElementById('imgPickerBaseUrlInput');
      if (bu) bu.value = url;
      if (psSel) {
        psSel.value = 'custom';
        refreshImgModels('imgPickerDatalist', null, 'custom');
        updateCustomVisibility('custom');
      }
    };
  });

  const toggleCustomBtn = document.getElementById('btnToggleCustomImgConfig');
  if (toggleCustomBtn) {
    toggleCustomBtn.onclick = () => {
      const panel = document.getElementById('imgPickerCustomConfig');
      if (panel) panel.classList.toggle('hidden');
    };
  }

  const openSettingsBtn = document.getElementById('btnOpenFullImgSettings');
  if (openSettingsBtn) {
    openSettingsBtn.onclick = () => {
      close();
      if (typeof openSettingsModal === 'function') {
        openSettingsModal('image');
      } else {
        const settingsModal = document.getElementById('settingsModal');
        if (settingsModal) {
          settingsModal.classList.remove('hidden');
          const imgTab = document.querySelector('.ws-subtab[data-tab="image"]');
          if (imgTab) imgTab.click();
        }
      }
    };
  }

  document.getElementById('imgPickerGenerate').onclick = async () => {
    const prompt = document.getElementById('imgPromptInput').value.trim();
    if (!prompt) {
      showToast('Please describe an image first', 'error');
      return;
    }
    const provider = document.getElementById('imgPickerProviderSelect').value;
    const model = document.getElementById('imgPickerModelInput').value.trim();
    const video = document.getElementById('imgPickerVideoCheck')?.checked === true;
    const apiBase = document.getElementById('imgPickerBaseUrlInput')?.value.trim();
    const apiKey = document.getElementById('imgPickerApiKeyInput')?.value.trim();
    const aspect = document.getElementById('imgPickerAspectSelect')?.value || '1:1';

    let width = 1024,
      height = 1024;
    if (aspect === '16:9') {
      width = 1792;
      height = 1024;
    } else if (aspect === '9:16') {
      width = 1024;
      height = 1792;
    } else if (aspect === '4:3') {
      width = 1152;
      height = 864;
    } else if (aspect === '3:4') {
      width = 864;
      height = 1152;
    }

    const extraOpts = {};
    if (apiBase) extraOpts.apiBase = apiBase;
    if (apiKey) extraOpts.apiKey = apiKey;
    if (width && height) {
      extraOpts.width = width;
      extraOpts.height = height;
    }

    chatImageOverride = { provider, model, video, ...extraOpts }; // override for THIS chat
    close();
    await runGenerateImage(prompt, provider, model, video, extraOpts);
  };

  const genBtn2 = document.getElementById('imgPickerGenerate');
  const videoCheck = document.getElementById('imgPickerVideoCheck');
  if (genBtn2 && videoCheck) {
    const updateLabel = () => {
      genBtn2.textContent = videoCheck.checked ? 'Generate 🎬' : 'Generate 🖼️';
    };
    videoCheck.addEventListener('change', updateLabel);
    updateLabel();
  }

  // Settings modal media listeners are managed by setupSettingsModal() in settings.js.
}

// Attach utilities to window for cross-module calls in settings.js & agent.js
window.getChatImageOverride = () => chatImageOverride;
window.clearChatImageOverride = () => {
  chatImageOverride = null;
};
window.fetchImageModels = fetchImageModels;
window.populateModelPresetDropdown = populateModelPresetDropdown;
window.populateImgDatalist = populateImgDatalist;
window.refreshImgModels = refreshImgModels;
window.fetchVideoModels = fetchVideoModels;
window.refreshVideoModels = refreshVideoModels;
window.fetchAudioModels = fetchAudioModels;
window.refreshAudioModels = refreshAudioModels;
window.setupImageGen = setupImageGen;
