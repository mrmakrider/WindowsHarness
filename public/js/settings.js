let modalDraftSettings = null;
let currentModalProviderId = null;
let activeSettingsTab = 'chat';
let isSettingsDirty = false;
let chatModelPresetCatalog = [];

// The server redacts stored secrets to this placeholder; it is never a real key.
const REDACTED_SECRET = '•••set•••';
// Track which secret fields the user actually edited, so saving preserves the
// stored value when the user leaves a field untouched (instead of clobbering it
// with the redaction filler or an empty string).
const editedApiKeys = new Set(); // providerIds whose API key/token field was edited
const editedSearchKeys = new Set(); // 'brave' | 'tavily' whose key list was edited
let editedImageApiKey = false;
let editedVideoApiKey = false;
let editedAudioApiKey = false;
let editedSttApiKey = false;

// Cached original <select> options/optgroups so mode switching rebuilds options
// cleanly instead of relying on unsupported option.style.display = 'none'.
const cachedMediaProviderOptions = new Map();
let cachedChatOptgroups = null;

const BUILTIN_PROVIDER_IDS = new Set([
  'harness',
  'kilo',
  'openrouter',
  'pollinations',
  'ollama',
  'lmstudio',
  'groq',
  'deepseek',
  'openai',
  'anthropic',
  'gemini',
  'cloudflare',
  'microsoftMai',
  'uncensored',
]);

const DEFAULT_HARNESS_MODEL_IDS = new Set([
  'kilo-auto/free',
  'openai-fast',
  'deepseek/deepseek-chat',
  'deepseek/deepseek-r1',
  'qwen/qwen-2.5-coder-32b-instruct',
  'meta-llama/llama-3.3-70b-instruct',
  'custom-model',
]);

const SETTINGS_TAB_ORDER = ['chat', 'image', 'video', 'audio', 'adaptive', 'general'];
const SETTINGS_PANE_IDS = {
  chat: 'settingsPaneChat',
  image: 'settingsPaneImage',
  video: 'settingsPaneVideo',
  audio: 'settingsPaneAudio',
  adaptive: 'settingsPaneAdaptive',
  general: 'settingsPaneGeneral',
};

function parseNum(raw, fallback, { min = -Infinity, max = Infinity, integer = false } = {}) {
  const n = integer ? parseInt(raw, 10) : parseFloat(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function parseHeadersInput(raw, label) {
  const trimmed = (raw || '').trim();
  if (!trimmed) return { ok: true, value: '' };
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: `${label} must be a JSON object (e.g. {"Authorization": "Bearer ..."}).` };
    }
    return { ok: true, value: parsed };
  } catch (err) {
    return { ok: false, error: `Invalid JSON in ${label}: ${err.message}` };
  }
}

function setSelectOptions(selectEl, items, emptyText) {
  if (!selectEl) return;
  selectEl.replaceChildren();
  if (!items || items.length === 0) {
    if (emptyText) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = emptyText;
      selectEl.appendChild(opt);
    }
    return;
  }
  for (const item of items) {
    const opt = document.createElement('option');
    opt.value = item.value;
    opt.textContent = item.text;
    if (item.selected) opt.selected = true;
    selectEl.appendChild(opt);
  }
}

function setSettingsDirty(dirty) {
  isSettingsDirty = Boolean(dirty);
  const badge = document.getElementById('settingsDirtyBadge');
  if (badge) badge.classList.toggle('hidden', !isSettingsDirty);
}

function isCustomProvider(provId) {
  if (!provId) return false;
  if (provId === 'custom' || provId.startsWith('custom_') || provId.startsWith('custom-')) return true;
  const prov = (modalDraftSettings?.providers || currentSettings.providers)?.[provId];
  if (prov) {
    if (prov.isCustom) return true;
    if (prov.type === 'OPENAI_COMPAT' && !BUILTIN_PROVIDER_IDS.has(provId)) return true;
  }
  return false;
}

function getCatalogButtonText(provId) {
  return provId === 'harness' || provId === 'kilo' ? '⚡ Fetch Live Catalog' : '⚡ Refresh Models';
}

function renderBannerText(textEl, provName, model) {
  if (!textEl) return;
  textEl.replaceChildren();
  textEl.appendChild(document.createTextNode('Active Engine: '));
  const strong = document.createElement('strong');
  strong.textContent = provName;
  textEl.appendChild(strong);
  textEl.appendChild(document.createTextNode(' · '));
  const span = document.createElement('span');
  span.className = 'active-model-name';
  span.textContent = model;
  textEl.appendChild(span);
}

function renderProviderSelectOptions(selectedProvId) {
  const optgroup = document.getElementById('settingCustomOptgroup') || cachedChatOptgroups?.custom;
  if (!optgroup) return;
  const providers = modalDraftSettings?.providers || currentSettings.providers || {};
  const customEntries = Object.entries(providers).filter(([id]) => isCustomProvider(id) || id === 'custom');

  if (customEntries.length === 0) {
    customEntries.push(['custom', { name: 'Custom OpenAI-Compatible Provider', isCustom: true }]);
  }

  optgroup.replaceChildren();
  customEntries.forEach(([id, p]) => {
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = p.name ? `⚙️ ${p.name}` : `⚙️ Custom Provider (${id})`;
    if (id === selectedProvId) opt.selected = true;
    optgroup.appendChild(opt);
  });

  const select = document.getElementById('settingProviderSelect');
  if (select && selectedProvId && Array.from(select.options).some(o => o.value === selectedProvId)) {
    select.value = selectedProvId;
  }
}

// Inject chat-added custom providers (custom_…) into a media provider <select> so
// they become selectable for that media type. Options are tagged with
// data-chat-custom so re-runs replace them instead of duplicating, and the
// cached option list for that select is invalidated afterwards.
function appendCustomProvidersToMediaSelect(selectId) {
  const selectEl = document.getElementById(selectId);
  if (!selectEl) return;
  const providers = modalDraftSettings?.providers || currentSettings.providers || {};

  Array.from(selectEl.options).forEach(o => {
    if (o.dataset && o.dataset.chatCustom === '1') o.remove();
  });

  Object.entries(providers).forEach(([id, p]) => {
    if (id === 'custom' || id === 'openai-compat') return;
    if (!isCustomProvider(id)) return;
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = p && p.name ? `⚙️ ${p.name}` : `⚙️ Custom (${id})`;
    opt.dataset.chatCustom = '1';
    selectEl.appendChild(opt);
  });

  cachedMediaProviderOptions.delete(selectId);
}

function updateActiveEngineBanner(tabKey) {
  if (tabKey === 'chat') {
    const textEl = document.getElementById('chatActiveEngineText');
    const tagEl = document.getElementById('chatActiveEngineTag');
    const dotEl = document.getElementById('chatActiveEngineDot');
    if (!textEl || !tagEl) return;

    const provId =
      currentModalProviderId ||
      document.getElementById('settingProviderSelect')?.value ||
      modalDraftSettings?.activeProvider ||
      'harness';
    const model = document.getElementById('settingModelInput')?.value?.trim() || 'default';
    const custom = isCustomProvider(provId);
    const prov = (modalDraftSettings?.providers || currentSettings.providers)?.[provId];
    const provName = prov?.name || (custom ? `Custom (${provId})` : provId.toUpperCase());

    renderBannerText(textEl, provName, model);
    if (custom) {
      tagEl.textContent = 'Custom Endpoint';
      tagEl.className = 'active-engine-tag custom-tag';
      if (dotEl) dotEl.className = 'status-dot custom-dot';
    } else if (provId === 'microsoftMai') {
      tagEl.textContent = 'Microsoft AI / Foundry';
      tagEl.className = 'active-engine-tag';
      if (dotEl) dotEl.className = 'status-dot';
    } else {
      const isFree = ['harness', 'pollinations', 'kilo', 'openrouter', 'ollama', 'lmstudio'].includes(provId);
      tagEl.textContent = isFree ? 'Free / Keyless Cloud' : 'Official Cloud';
      tagEl.className = 'active-engine-tag';
      if (dotEl) dotEl.className = 'status-dot';
    }
  } else if (tabKey === 'image') {
    const textEl = document.getElementById('imageActiveEngineText');
    const tagEl = document.getElementById('imageActiveEngineTag');
    const dotEl = document.getElementById('imageActiveEngineDot');
    if (!textEl || !tagEl) return;

    const prov = document.getElementById('imgSettingProviderSelect')?.value || 'auto';
    const model = document.getElementById('imgSettingModelInput')?.value?.trim() || 'agnes-image-2.5-flash';
    const custom = prov === 'custom' || prov === 'openai-compat' || prov.startsWith('custom_') || prov.startsWith('custom-');
    const provMap = {
      auto: '✨ Auto Adaptive (MAI / Agnes)',
      pollinations: 'Pollinations AI (100% Free)',
      gemini: 'Google Imagen',
      mai: 'Microsoft MAI Image (Web)',
      agnes: 'Agnes AI (Image)',
      ezmaker: 'EzMaker AI Image (Web)',
      cloudflare: 'Cloudflare Workers AI',
      huggingface: 'Hugging Face',
      custom: 'Custom / Local Image Endpoint',
      'openai-compat': 'OpenAI-Compatible Gateway',
    };
    let displayName = provMap[prov] || prov;
    if (prov.startsWith('custom_') || prov.startsWith('custom-')) {
      const p = (modalDraftSettings?.providers || currentSettings.providers)?.[prov];
      if (p && p.name) displayName = `⚙️ ${p.name}`;
    }
    renderBannerText(textEl, displayName, model);
    if (custom) {
      tagEl.textContent = 'Custom Endpoint';
      tagEl.className = 'active-engine-tag custom-tag';
      if (dotEl) dotEl.className = 'status-dot custom-dot';
    } else if (prov === 'mai') {
      tagEl.textContent = 'Keyless Web Automation';
      tagEl.className = 'active-engine-tag';
      if (dotEl) dotEl.className = 'status-dot';
    } else {
      tagEl.textContent = prov === 'auto' || prov === 'pollinations' ? 'Free / Keyless' : 'Official Cloud';
      tagEl.className = 'active-engine-tag';
      if (dotEl) dotEl.className = 'status-dot';
    }
  } else if (tabKey === 'video') {
    const textEl = document.getElementById('videoActiveEngineText');
    const tagEl = document.getElementById('videoActiveEngineTag');
    const dotEl = document.getElementById('videoActiveEngineDot');
    if (!textEl || !tagEl) return;

    const prov = document.getElementById('videoSettingProviderSelect')?.value || 'auto';
    const model = document.getElementById('videoSettingModelInput')?.value?.trim() || 'veo-3.0-generate-001';
    const custom = prov === 'custom';
    const provMap = {
      auto: '✨ Auto Adaptive Video',
      fal: 'fal.ai (LTX Video)',
      gemini: 'Google DeepMind (Veo)',
      agnes: 'Agnes AI (Video)',
      replicate: 'Replicate Video',
      custom: 'Custom Video Endpoint',
    };
    renderBannerText(textEl, provMap[prov] || prov, model);
    if (custom) {
      tagEl.textContent = 'Custom Endpoint';
      tagEl.className = 'active-engine-tag custom-tag';
      if (dotEl) dotEl.className = 'status-dot custom-dot';
    } else {
      tagEl.textContent = 'Standard Cloud';
      tagEl.className = 'active-engine-tag';
      if (dotEl) dotEl.className = 'status-dot';
    }
  } else if (tabKey === 'audio') {
    const textEl = document.getElementById('audioActiveEngineText');
    const tagEl = document.getElementById('audioActiveEngineTag');
    const dotEl = document.getElementById('audioActiveEngineDot');
    if (!textEl || !tagEl) return;

    const prov = document.getElementById('audioSettingProviderSelect')?.value || 'browser';
    const model = document.getElementById('audioSettingModelInput')?.value?.trim() || 'tts-1';
    const custom = prov === 'custom';
    const provMap = {
      browser: 'Native Web Speech (Local & Offline)',
      mai: 'Microsoft MAI Voice / Speech',
      openai: 'OpenAI TTS',
      gemini: 'Google Gemini Audio',
      elevenlabs: 'ElevenLabs Voice',
      custom: 'Custom OpenAI-Compatible TTS',
    };
    renderBannerText(textEl, provMap[prov] || prov, model);
    if (custom) {
      tagEl.textContent = 'Custom Endpoint';
      tagEl.className = 'active-engine-tag custom-tag';
      if (dotEl) dotEl.className = 'status-dot custom-dot';
    } else if (prov === 'mai') {
      tagEl.textContent = 'Microsoft AI Audio';
      tagEl.className = 'active-engine-tag';
      if (dotEl) dotEl.className = 'status-dot';
    } else {
      tagEl.textContent = prov === 'browser' ? 'Browser Local' : 'Official Cloud';
      tagEl.className = 'active-engine-tag';
      if (dotEl) dotEl.className = 'status-dot';
    }
  }
}

function updateAllActiveEngineBanners() {
  ['chat', 'image', 'video', 'audio'].forEach(tabKey => updateActiveEngineBanner(tabKey));
}

function cacheChatOptgroups() {
  if (cachedChatOptgroups) return cachedChatOptgroups;
  const provSelect = document.getElementById('settingProviderSelect');
  if (!provSelect) return null;
  const custom = document.getElementById('settingCustomOptgroup');
  const presets = Array.from(provSelect.querySelectorAll('optgroup:not(#settingCustomOptgroup)'));
  cachedChatOptgroups = { custom, presets };
  return cachedChatOptgroups;
}

function cacheMediaProviderSelect(selectId, isCustomPred) {
  if (cachedMediaProviderOptions.has(selectId)) return cachedMediaProviderOptions.get(selectId);
  const el = document.getElementById(selectId);
  if (!el) return [];
  const entries = Array.from(el.options).map(o => ({
    value: o.value,
    text: o.textContent,
    isCustom: isCustomPred(o.value),
  }));
  cachedMediaProviderOptions.set(selectId, entries);
  return entries;
}

function filterMediaSelect(selectId, mode, isCustomPred, defaultPresetValue, defaultCustomValue) {
  const selectEl = document.getElementById(selectId);
  if (!selectEl) return null;
  const entries = cacheMediaProviderSelect(selectId, isCustomPred);
  const prevVal = selectEl.value;
  const matching = entries.filter(item => (mode === 'custom' ? item.isCustom : !item.isCustom));
  setSelectOptions(selectEl, matching);
  if (matching.some(item => item.value === prevVal)) {
    selectEl.value = prevVal;
  } else {
    selectEl.value = mode === 'custom' ? defaultCustomValue : defaultPresetValue;
  }
  return selectEl.value;
}

function setEngineMode(tabKey, mode, preserveProvider) {
  if (tabKey === 'chat') {
    const btnPreset = document.getElementById('btnChatModePreset');
    const btnCustom = document.getElementById('btnChatModeCustom');
    if (btnPreset) btnPreset.classList.toggle('active', mode === 'preset');
    if (btnCustom) btnCustom.classList.toggle('active', mode === 'custom');

    const provSelect = document.getElementById('settingProviderSelect');
    const groups = cacheChatOptgroups();
    if (provSelect && groups) {
      const prevVal = provSelect.value;
      provSelect.replaceChildren();
      if (mode === 'custom') {
        if (groups.custom) provSelect.appendChild(groups.custom);
      } else {
        groups.presets.forEach(og => provSelect.appendChild(og));
      }

      const targetProv =
        preserveProvider && currentModalProviderId
          ? currentModalProviderId
          : Array.from(provSelect.options).some(o => o.value === prevVal)
            ? prevVal
            : mode === 'custom'
              ? Array.from(provSelect.options)[0]?.value || 'custom'
              : 'harness';

      if (Array.from(provSelect.options).some(o => o.value === targetProv)) {
        provSelect.value = targetProv;
      }
      if (!preserveProvider && targetProv !== currentModalProviderId) {
        flushModalFormToCurrentProvider(currentModalProviderId);
        currentModalProviderId = targetProv;
        updateProviderFormFields(targetProv);
        const fetchBtn = document.getElementById('btnFetchFreeCatalog');
        if (fetchBtn) fetchBtn.textContent = getCatalogButtonText(targetProv);
      }
    }
    updateActiveEngineBanner('chat');
    return;
  }

  const mediaCfg = {
    image: {
      btnPreset: 'btnImageModePreset',
      btnCustom: 'btnImageModeCustom',
      selectId: 'imgSettingProviderSelect',
      fieldSelector: '.img-custom-field',
      isCustom: v => v === 'custom' || v === 'openai-compat' || v.startsWith('custom_') || v.startsWith('custom-'),
      presetDefault: 'auto',
      customDefault: 'custom',
      onRefresh: prov => typeof refreshImgModels === 'function' && refreshImgModels('imgSettingDatalist', null, prov),
    },
    video: {
      btnPreset: 'btnVideoModePreset',
      btnCustom: 'btnVideoModeCustom',
      selectId: 'videoSettingProviderSelect',
      fieldSelector: '.video-custom-field',
      isCustom: v => v === 'custom',
      presetDefault: 'auto',
      customDefault: 'custom',
      onRefresh: prov => typeof refreshVideoModels === 'function' && refreshVideoModels(null, prov),
    },
    audio: {
      btnPreset: 'btnAudioModePreset',
      btnCustom: 'btnAudioModeCustom',
      selectId: 'audioSettingProviderSelect',
      fieldSelector: '.audio-custom-field',
      isCustom: v => v === 'custom',
      presetDefault: 'browser',
      customDefault: 'custom',
      onRefresh: () => typeof refreshAudioModels === 'function' && refreshAudioModels(),
    },
  }[tabKey];

  if (!mediaCfg) return;
  const btnPreset = document.getElementById(mediaCfg.btnPreset);
  const btnCustom = document.getElementById(mediaCfg.btnCustom);
  if (btnPreset) btnPreset.classList.toggle('active', mode === 'preset');
  if (btnCustom) btnCustom.classList.toggle('active', mode === 'custom');

  const prevSelect = document.getElementById(mediaCfg.selectId)?.value;
  const nextSelect = filterMediaSelect(
    mediaCfg.selectId,
    mode,
    mediaCfg.isCustom,
    mediaCfg.presetDefault,
    mediaCfg.customDefault,
  );
  document.querySelectorAll(mediaCfg.fieldSelector).forEach(el => {
    el.classList.toggle('hidden', mode === 'preset');
  });
  if (!preserveProvider && nextSelect && nextSelect !== prevSelect) {
    mediaCfg.onRefresh(nextSelect);
  }
  updateActiveEngineBanner(tabKey);
}

function updateSttFields() {
  const sttProv = document.getElementById('audioSettingSttProviderSelect')?.value || 'browser';
  const urlGroup = document.getElementById('audioSettingSttBaseUrlGroup');
  const keyGroup = document.getElementById('audioSettingSttApiKeyGroup');
  const isCustomOrKeyed = sttProv === 'custom' || sttProv === 'openai' || sttProv === 'groq' || sttProv === 'mai';
  if (urlGroup) urlGroup.classList.toggle('hidden', !isCustomOrKeyed);
  if (keyGroup) keyGroup.classList.toggle('hidden', !isCustomOrKeyed);
  const keyInput = document.getElementById('audioSettingSttApiKeyInput');
  if (keyInput) {
    keyInput.placeholder =
      sttProv === 'mai' ? 'Optional (uses env MAI_FOUNDRY_KEY or AZURE_ENTRA_TOKEN)' : 'Defaults to Audio API Key';
  }
}

function flushModalFormToCurrentProvider(provId) {
  if (!provId || !modalDraftSettings || !modalDraftSettings.providers) return;
  if (!modalDraftSettings.providers[provId]) {
    modalDraftSettings.providers[provId] = {};
  }
  const prov = modalDraftSettings.providers[provId];

  const model = document.getElementById('settingModelInput')?.value.trim() || '';
  const apiKey = document.getElementById('settingApiKeyInput')?.value.trim() || '';
  const baseUrl = document.getElementById('settingBaseUrlInput')?.value.trim() || '';
  const headersRaw = document.getElementById('settingCustomHeadersInput')?.value.trim() || '';
  let customHeaders = headersRaw;
  if (headersRaw) {
    try {
      customHeaders = JSON.parse(headersRaw);
    } catch {
      customHeaders = headersRaw;
    }
  }

  prov.contextWindow = parseNum(document.getElementById('settingContextWindowInput')?.value, 128000, {
    min: 1024,
    max: 2000000,
    integer: true,
  });
  prov.maxTokens = parseNum(document.getElementById('settingMaxTokensInput')?.value, 4096, {
    min: 1,
    max: 1000000,
    integer: true,
  });
  prov.temperature = parseNum(document.getElementById('settingTemperatureInput')?.value, 0.2, { min: 0, max: 2 });
  prov.topP = parseNum(document.getElementById('settingTopPInput')?.value, 0.95, { min: 0, max: 1 });
  prov.supportsTools = document.getElementById('settingSupportsToolsCheck')?.checked !== false;
  prov.stream = document.getElementById('settingStreamCheck')?.checked !== false;
  prov.systemPrompt = document.getElementById('settingProviderSystemPromptInput')?.value?.trim() || '';

  if (editedApiKeys.has(provId)) {
    prov.apiKey = apiKey;
  } else if (prov.hasApiKey || prov.apiKey === REDACTED_SECRET) {
    // Never wipe a previously saved secret on an unrelated save: keep the
    // redaction placeholder so the server preserves the real key.
    prov.apiKey = REDACTED_SECRET;
  }
  prov.baseUrl = baseUrl;
  prov.defaultModel = model;
  prov.customHeaders = customHeaders;

  if (provId === 'cloudflare') {
    if (editedApiKeys.has(provId)) {
      prov.apiToken = document.getElementById('settingCfTokenInput')?.value.trim() || '';
    }
    prov.accountId = document.getElementById('settingCfAccountInput')?.value.trim() || '';
  }

  if (isCustomProvider(provId)) {
    const nameInput = document.getElementById('settingProviderNameInput');
    if (nameInput && nameInput.value.trim()) {
      prov.name = nameInput.value.trim();
    }
    prov.isCustom = true;
    prov.type = 'OPENAI_COMPAT';

    const presetSelect = document.getElementById('settingModelPresetSelect');
    if (presetSelect && presetSelect.options.length > 0) {
      const liveDiscovered = Array.from(presetSelect.options)
        .filter(o => o.value && !o.value.startsWith('--') && !o.value.startsWith('⚠️'))
        .map(o => ({ id: o.value, name: o.textContent.split(' · ')[0] || o.value, note: 'Custom' }));
      if (liveDiscovered.length > 0) {
        prov.models = liveDiscovered;
      }
    }
  }
}

function activateSettingsTab(tabKey, { refreshModels = true } = {}) {
  const key = SETTINGS_PANE_IDS[tabKey] ? tabKey : 'chat';
  activeSettingsTab = key;
  const tabBtns = document.querySelectorAll('#settingsTabList .ws-subtab');
  tabBtns.forEach(t => {
    const isMatch = t.dataset.tab === key;
    t.classList.toggle('active', isMatch);
    t.setAttribute('aria-selected', isMatch ? 'true' : 'false');
  });

  document.querySelectorAll('.settings-tab-pane').forEach(p => {
    p.classList.toggle('active', p.id === SETTINGS_PANE_IDS[key]);
  });

  if (!refreshModels) return;
  if (key === 'image' && typeof refreshImgModels === 'function') {
    refreshImgModels('imgSettingDatalist');
  } else if (key === 'video' && typeof refreshVideoModels === 'function') {
    refreshVideoModels();
  } else if (key === 'audio' && typeof refreshAudioModels === 'function') {
    refreshAudioModels();
  } else if (key === 'chat') {
    const presetSelect = document.getElementById('settingModelPresetSelect');
    if (presetSelect && (!presetSelect.options.length || presetSelect.options.length <= 1)) {
      const provId = document.getElementById('settingProviderSelect')?.value;
      if (provId) updateProviderFormFields(provId);
    }
  }
}

function settingsSearchFilter(rawQuery) {
  const q = (rawQuery || '').trim().toLowerCase();
  const clearBtn = document.getElementById('settingsSearchClear');
  const emptyEl = document.getElementById('settingsSearchEmpty');
  const emptyQueryEl = document.getElementById('settingsSearchEmptyQuery');
  const tabBtns = document.querySelectorAll('#settingsTabList .ws-subtab');
  const panes = document.querySelectorAll('.settings-tab-pane');

  if (clearBtn) clearBtn.classList.toggle('hidden', !q);

  if (!q) {
    if (emptyEl) emptyEl.classList.add('hidden');
    tabBtns.forEach(t => t.classList.remove('search-tab-muted'));
    panes.forEach(p => {
      p.classList.remove('search-has-matches', 'search-pane-hidden');
      p.querySelectorAll('.settings-section-card, .form-group').forEach(el => el.classList.remove('search-hidden'));
    });
    activateSettingsTab(activeSettingsTab, { refreshModels: false });
    return;
  }

  let totalMatches = 0;
  SETTINGS_TAB_ORDER.forEach(key => {
    const pane = document.getElementById(SETTINGS_PANE_IDS[key]);
    if (!pane) return;
    let paneHasMatch = false;

    const cards = Array.from(pane.querySelectorAll('.settings-section-card'));
    cards.forEach(card => {
      const groups = Array.from(card.querySelectorAll('.form-group'));
      const titleText = (card.querySelector('.settings-section-title')?.textContent || '').toLowerCase();
      const titleMatches = titleText.includes(q);
      let cardHasMatch = false;

      groups.forEach(grp => {
        const hit = titleMatches || (grp.textContent || '').toLowerCase().includes(q);
        grp.classList.toggle('search-hidden', !hit);
        if (hit) cardHasMatch = true;
      });

      if (groups.length === 0) {
        cardHasMatch = titleMatches || (card.textContent || '').toLowerCase().includes(q);
      }

      card.classList.toggle('search-hidden', !cardHasMatch);
      if (cardHasMatch) {
        paneHasMatch = true;
        totalMatches += 1;
      }
    });

    pane.classList.toggle('search-has-matches', paneHasMatch);
    pane.classList.toggle('search-pane-hidden', !paneHasMatch);

    const btn = document.querySelector(`#settingsTabList .ws-subtab[data-tab="${key}"]`);
    if (btn) btn.classList.toggle('search-tab-muted', !paneHasMatch);
  });

  if (emptyEl) {
    emptyEl.classList.toggle('hidden', totalMatches > 0);
    if (emptyQueryEl) emptyQueryEl.textContent = rawQuery.trim();
  }
}

async function runEndpointTest(btnEl, buildPayload, { hintEl = null, successPrefix = 'Connected' } = {}) {
  if (!btnEl) return;
  const origText = btnEl.textContent;
  btnEl.textContent = '⏳ Testing...';
  btnEl.disabled = true;
  try {
    const payload = buildPayload();
    const res = await fetch('/api/providers/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (data.ok) {
      btnEl.textContent = `✓ OK (${data.latencyMs}ms)`;
      if (hintEl) {
        hintEl.textContent = `✓ ${data.message || `${successPrefix} successfully`} (${data.latencyMs}ms)`;
        hintEl.style.color = '#10b981';
      }
      showToast(`${successPrefix} reachable (${data.latencyMs}ms)`, 'success');
    } else {
      btnEl.textContent = '❌ Failed';
      if (hintEl) {
        hintEl.textContent = `⚠️ ${data.error || 'Connection failed'}`;
        hintEl.style.color = '#ef4444';
      }
      showToast(`${successPrefix} test failed: ${data.error || 'Check credentials/URL'}`, 'error');
    }
  } catch (err) {
    btnEl.textContent = '❌ Error';
    if (hintEl) {
      hintEl.textContent = `Connection error: ${err.message}`;
      hintEl.style.color = '#ef4444';
    }
    showToast(`${successPrefix} test error: ${err.message}`, 'error');
  } finally {
    setTimeout(() => {
      btnEl.textContent = origText;
      btnEl.disabled = false;
    }, 3200);
  }
}

function setupSettingsModal() {
  const modalEl = document.getElementById('settingsModal');
  if (window.ModalManager) {
    window.ModalManager.registerModal('settingsModal', closeSettingsModal);
  }
  if (modalEl) {
    modalEl.addEventListener('click', e => {
      if (e.target === modalEl) closeSettingsModal();
    });
  }

  const settingsForm = document.getElementById('settingsForm');
  if (settingsForm) {
    settingsForm.addEventListener('submit', e => {
      e.preventDefault();
      return false;
    });
    const markDirty = () => {
      if (modalDraftSettings) setSettingsDirty(true);
    };
    settingsForm.addEventListener('input', markDirty);
    settingsForm.addEventListener('change', markDirty);
  }

  const openBtn = document.getElementById('openSettingsBtn');
  if (openBtn) openBtn.onclick = () => openSettingsModal();
  const closeBtn = document.getElementById('closeSettingsBtn');
  if (closeBtn) closeBtn.onclick = closeSettingsModal;
  const cancelBtn = document.getElementById('cancelSettingsBtn');
  if (cancelBtn) cancelBtn.onclick = closeSettingsModal;
  const saveBtn = document.getElementById('saveSettingsBtn');
  if (saveBtn) saveBtn.onclick = saveSettings;

  // Sidebar tab switching + keyboard navigation
  const settingsTabList = document.getElementById('settingsTabList');
  if (settingsTabList) {
    const tabs = Array.from(settingsTabList.querySelectorAll('.ws-subtab'));
    tabs.forEach((tab, idx) => {
      tab.onclick = () => {
        const searchInput = document.getElementById('settingsSearchInput');
        if (searchInput && searchInput.value.trim()) {
          searchInput.value = '';
          settingsSearchFilter('');
        }
        activateSettingsTab(tab.dataset.tab);
      };
      tab.addEventListener('keydown', e => {
        let nextIdx = -1;
        if (e.key === 'ArrowDown' || e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
        else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
        else if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = tabs.length - 1;
        if (nextIdx >= 0) {
          e.preventDefault();
          tabs[nextIdx].click();
          tabs[nextIdx].focus();
        }
      });
    });
  }

  // Settings search
  const settingsSearchInput = document.getElementById('settingsSearchInput');
  const settingsSearchClear = document.getElementById('settingsSearchClear');
  if (settingsSearchInput) {
    settingsSearchInput.addEventListener('input', () => settingsSearchFilter(settingsSearchInput.value));
    settingsSearchInput.addEventListener('keydown', e => {
      if (e.key === 'Escape' && settingsSearchInput.value) {
        e.preventDefault();
        e.stopPropagation();
        settingsSearchInput.value = '';
        settingsSearchFilter('');
      }
    });
  }
  if (settingsSearchClear) {
    settingsSearchClear.addEventListener('click', () => {
      if (settingsSearchInput) {
        settingsSearchInput.value = '';
        settingsSearchFilter('');
        settingsSearchInput.focus();
      }
    });
  }

  // Track secret field edits once (no per-open listener leaks)
  const secretEditBindings = [
    ['imgSettingApiKeyInput', () => { editedImageApiKey = true; }],
    ['videoSettingApiKeyInput', () => { editedVideoApiKey = true; }],
    ['audioSettingApiKeyInput', () => { editedAudioApiKey = true; }],
    ['audioSettingSttApiKeyInput', () => { editedSttApiKey = true; }],
    [
      'settingSearchKeysInput',
      () => {
        const sel = document.getElementById('settingWebSearchProvider')?.value;
        if (sel) editedSearchKeys.add(sel);
      },
    ],
  ];
  secretEditBindings.forEach(([id, handler]) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('input', handler);
  });

  // Live slider badge synchronization
  const tempInput = document.getElementById('settingTemperatureInput');
  const tempBadge = document.getElementById('settingTemperatureBadge');
  if (tempInput && tempBadge) {
    tempInput.addEventListener('input', e => {
      tempBadge.textContent = e.target.value;
    });
  }
  const speedInput = document.getElementById('audioSettingSpeedInput');
  const speedBadge = document.getElementById('audioSettingSpeedBadge');
  if (speedInput && speedBadge) {
    speedInput.addEventListener('input', e => {
      speedBadge.textContent = `${parseFloat(e.target.value).toFixed(2)}x`;
    });
  }
  const threshInput = document.getElementById('settingAutoCompactThresholdInput');
  const threshBadge = document.getElementById('settingAutoCompactThresholdBadge');
  if (threshInput && threshBadge) {
    threshInput.addEventListener('input', e => {
      threshBadge.textContent = `${e.target.value}%`;
    });
  }

  // Add Custom Provider
  const addBtn = document.getElementById('btnAddCustomProvider');
  if (addBtn) {
    addBtn.onclick = async () => {
      flushModalFormToCurrentProvider(currentModalProviderId);
      const customCount = Object.keys(modalDraftSettings?.providers || {}).filter(k => isCustomProvider(k)).length;
      const defaultName = `Custom Provider ${customCount + 1}`;
      const name = await showPrompt('Enter a display name for the new custom provider:', {
        title: 'New Custom Provider',
        defaultValue: defaultName,
      });
      if (name === null) return;
      const finalName = name.trim() || defaultName;
      const newId = 'custom_' + Date.now();
      modalDraftSettings.providers[newId] = {
        id: newId,
        name: finalName,
        type: 'OPENAI_COMPAT',
        baseUrl: '',
        apiKey: '',
        defaultModel: '',
        customHeaders: '',
        temperature: 0.2,
        contextWindow: 128000,
        maxTokens: 4096,
        topP: 0.95,
        supportsTools: true,
        stream: true,
        systemPrompt: '',
        models: [],
        isCustom: true,
      };
      currentModalProviderId = newId;
      setEngineMode('chat', 'custom', true);
      renderProviderSelectOptions(newId);
      updateProviderFormFields(newId);
      appendCustomProvidersToMediaSelect('imgSettingProviderSelect');
      setSettingsDirty(true);
      const fetchBtn = document.getElementById('btnFetchFreeCatalog');
      if (fetchBtn) fetchBtn.textContent = getCatalogButtonText(newId);
      document.getElementById('settingBaseUrlInput')?.focus();
    };
  }

  // Delete Custom Provider
  const deleteBtn = document.getElementById('btnDeleteCustomProvider');
  if (deleteBtn) {
    deleteBtn.onclick = async () => {
      const provId = currentModalProviderId || document.getElementById('settingProviderSelect')?.value;
      if (!isCustomProvider(provId)) return;
      const prov = modalDraftSettings?.providers?.[provId];
      const provName = prov?.name || provId;

      const customKeys = Object.keys(modalDraftSettings?.providers || {}).filter(k => isCustomProvider(k));
      if (customKeys.length <= 1) {
        if (!(await showConfirm(`Reset custom provider "${provName}"?`, { title: 'Reset Provider', danger: true })))
          return;
        prov.baseUrl = '';
        prov.apiKey = '';
        prov.defaultModel = '';
        prov.customHeaders = '';
        prov.models = [];
        updateProviderFormFields(provId);
        setSettingsDirty(true);
        return;
      }

      if (
        !(await showConfirm(`Are you sure you want to delete custom provider "${provName}"?`, {
          title: 'Delete Provider',
          okText: 'Delete',
          danger: true,
        }))
      ) {
        return;
      }

      if (!modalDraftSettings.deletedProviders) modalDraftSettings.deletedProviders = [];
      modalDraftSettings.deletedProviders.push(provId);
      delete modalDraftSettings.providers[provId];

      const remainingCustom = Object.keys(modalDraftSettings.providers).filter(k => isCustomProvider(k));
      const nextProvId = remainingCustom.length > 0 ? remainingCustom[0] : 'harness';
      currentModalProviderId = nextProvId;
      setEngineMode('chat', isCustomProvider(nextProvId) ? 'custom' : 'preset', true);
      renderProviderSelectOptions(nextProvId);
      updateProviderFormFields(nextProvId);
      appendCustomProvidersToMediaSelect('imgSettingProviderSelect');
      setSettingsDirty(true);
      const fetchBtn = document.getElementById('btnFetchFreeCatalog');
      if (fetchBtn) fetchBtn.textContent = getCatalogButtonText(nextProvId);
    };
  }

  // Provider display name live sync
  const nameInput = document.getElementById('settingProviderNameInput');
  if (nameInput) {
    nameInput.addEventListener('input', e => {
      const provId = currentModalProviderId || document.getElementById('settingProviderSelect')?.value;
      if (isCustomProvider(provId)) {
        const val = e.target.value.trim() || 'Custom Provider';
        if (modalDraftSettings?.providers?.[provId]) {
          modalDraftSettings.providers[provId].name = e.target.value;
        }
        const opt = document.querySelector(`#settingCustomOptgroup option[value="${provId}"]`);
        if (opt) opt.textContent = `⚙️ ${val}`;
        updateActiveEngineBanner('chat');
      }
    });
  }

  // Dedicated mode switchers
  const modeBindings = [
    ['btnChatModePreset', 'chat', 'preset'],
    ['btnChatModeCustom', 'chat', 'custom'],
    ['btnImageModePreset', 'image', 'preset'],
    ['btnImageModeCustom', 'image', 'custom'],
    ['btnVideoModePreset', 'video', 'preset'],
    ['btnVideoModeCustom', 'video', 'custom'],
    ['btnAudioModePreset', 'audio', 'preset'],
    ['btnAudioModeCustom', 'audio', 'custom'],
  ];
  modeBindings.forEach(([id, tabKey, mode]) => {
    const btn = document.getElementById(id);
    if (btn) btn.onclick = () => setEngineMode(tabKey, mode, false);
  });

  // Media provider change & refresh bindings (single canonical owner — no duplicates in imagegen.js)
  const imgProvSelect = document.getElementById('imgSettingProviderSelect');
  if (imgProvSelect) {
    imgProvSelect.addEventListener('change', () => {
      const val = imgProvSelect.value;
      const isCustom = val === 'custom' || val === 'openai-compat' || val.startsWith('custom_') || val.startsWith('custom-');
      document.getElementById('btnImageModePreset')?.classList.toggle('active', !isCustom);
      document.getElementById('btnImageModeCustom')?.classList.toggle('active', isCustom);
      document.querySelectorAll('.img-custom-field').forEach(el => el.classList.toggle('hidden', !isCustom));

      // A chat-added custom provider carries its own endpoint credentials — hydrate
      // them into the image fields so discovery & generation use that provider.
      if (val.startsWith('custom_') || val.startsWith('custom-')) {
        const p = (modalDraftSettings?.providers || currentSettings.providers)?.[val];
        if (p) {
          const baseInput = document.getElementById('imgSettingBaseUrlInput');
          const keyInput = document.getElementById('imgSettingApiKeyInput');
          const hdrInput = document.getElementById('imgSettingCustomHeadersInput');
          if (baseInput) baseInput.value = p.baseUrl || '';
          if (keyInput) {
            if (p.hasApiKey && !editedImageApiKey) {
              keyInput.value = '';
              keyInput.placeholder = '•••••••• (a key is saved)';
            } else {
              keyInput.value = p.apiKey && p.apiKey !== REDACTED_SECRET ? p.apiKey : '';
              keyInput.placeholder = 'Paste your API key (optional)';
            }
          }
          if (hdrInput) {
            hdrInput.value =
              typeof p.customHeaders === 'object' && p.customHeaders !== null
                ? JSON.stringify(p.customHeaders)
                : p.customHeaders || '';
          }
        }
      }

      updateActiveEngineBanner('image');
      if (typeof refreshImgModels === 'function') {
        refreshImgModels('imgSettingDatalist', null, val, { selectFirstIfUnmatched: true });
      }
    });
  }
  const imgRefreshBtn = document.getElementById('imgRefreshBtn');
  if (imgRefreshBtn) {
    imgRefreshBtn.onclick = e => typeof refreshImgModels === 'function' && refreshImgModels('imgSettingDatalist', e.currentTarget);
  }
  const imgBaseUrlInput = document.getElementById('imgSettingBaseUrlInput');
  if (imgBaseUrlInput) {
    imgBaseUrlInput.addEventListener('blur', () => {
      const p = imgProvSelect?.value || 'custom';
      if ((p === 'custom' || p === 'openai-compat' || p.startsWith('custom_') || p.startsWith('custom-')) && typeof refreshImgModels === 'function') {
        refreshImgModels('imgSettingDatalist', null, p);
      }
    });
  }

  const vidProvSelect = document.getElementById('videoSettingProviderSelect');
  if (vidProvSelect) {
    vidProvSelect.addEventListener('change', () => {
      const isCustom = vidProvSelect.value === 'custom';
      document.getElementById('btnVideoModePreset')?.classList.toggle('active', !isCustom);
      document.getElementById('btnVideoModeCustom')?.classList.toggle('active', isCustom);
      document.querySelectorAll('.video-custom-field').forEach(el => el.classList.toggle('hidden', !isCustom));
      updateActiveEngineBanner('video');
      if (typeof refreshVideoModels === 'function') refreshVideoModels(null, vidProvSelect.value);
    });
  }
  const videoRefreshBtn = document.getElementById('videoRefreshBtn');
  if (videoRefreshBtn) {
    videoRefreshBtn.onclick = e => typeof refreshVideoModels === 'function' && refreshVideoModels(e.currentTarget);
  }
  const videoBaseUrlInput = document.getElementById('videoSettingBaseUrlInput');
  if (videoBaseUrlInput) {
    videoBaseUrlInput.addEventListener('blur', () => {
      const p = vidProvSelect?.value || 'custom';
      if (p === 'custom' && typeof refreshVideoModels === 'function') refreshVideoModels(null, p);
    });
  }

  const audProvSelect = document.getElementById('audioSettingProviderSelect');
  if (audProvSelect) {
    audProvSelect.addEventListener('change', () => {
      const isCustom = audProvSelect.value === 'custom';
      document.getElementById('btnAudioModePreset')?.classList.toggle('active', !isCustom);
      document.getElementById('btnAudioModeCustom')?.classList.toggle('active', isCustom);
      document.querySelectorAll('.audio-custom-field').forEach(el => el.classList.toggle('hidden', !isCustom));
      updateActiveEngineBanner('audio');
      if (typeof refreshAudioModels === 'function') refreshAudioModels();
    });
  }
  const audioRefreshBtn = document.getElementById('audioRefreshBtn');
  if (audioRefreshBtn) {
    audioRefreshBtn.onclick = e => typeof refreshAudioModels === 'function' && refreshAudioModels(e.currentTarget);
  }
  const audioBaseUrlInput = document.getElementById('audioSettingBaseUrlInput');
  if (audioBaseUrlInput) {
    audioBaseUrlInput.addEventListener('blur', () => {
      if (typeof refreshAudioModels === 'function') refreshAudioModels();
    });
  }

  const sttProvSelect = document.getElementById('audioSettingSttProviderSelect');
  if (sttProvSelect) {
    sttProvSelect.addEventListener('change', () => {
      updateSttFields();
      if (typeof refreshAudioModels === 'function') refreshAudioModels();
    });
  }
  const sttBaseUrlInput = document.getElementById('audioSettingSttBaseUrlInput');
  if (sttBaseUrlInput) {
    sttBaseUrlInput.addEventListener('blur', () => {
      if (typeof refreshAudioModels === 'function') refreshAudioModels();
    });
  }

  // Model input banner sync
  [
    ['settingModelInput', 'chat'],
    ['imgSettingModelInput', 'image'],
    ['videoSettingModelInput', 'video'],
    ['audioSettingModelInput', 'audio'],
  ].forEach(([id, tab]) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('input', () => updateActiveEngineBanner(tab));
  });

  const modelSearchInput = document.getElementById('settingModelSearchInput');
  if (modelSearchInput) {
    modelSearchInput.addEventListener('input', () => renderModelPresets(modelSearchInput.value));
  }

  // Preset select -> input sync
  [
    ['settingModelPresetSelect', 'settingModelInput', 'chat'],
    ['imgSettingModelPresetSelect', 'imgSettingModelInput', 'image'],
    ['videoSettingModelPresetSelect', 'videoSettingModelInput', 'video'],
    ['audioSettingModelPresetSelect', 'audioSettingModelInput', 'audio'],
    ['audioSettingSttModelPresetSelect', 'audioSettingSttModelInput', null],
  ].forEach(([selId, inpId, tab]) => {
    const sel = document.getElementById(selId);
    if (sel) {
      sel.onchange = e => {
        if (e.target.value && !e.target.value.startsWith('--')) {
          const inp = document.getElementById(inpId);
          if (inp) inp.value = e.target.value;
          if (tab) updateActiveEngineBanner(tab);
          setSettingsDirty(true);
        }
      };
    }
  });

  // Quick local URL chips
  document.querySelectorAll('.chip-btn[data-fill-url]').forEach(btn => {
    btn.onclick = () => {
      const urlInput = document.getElementById('settingBaseUrlInput');
      if (urlInput) {
        urlInput.value = btn.dataset.fillUrl;
        urlInput.dispatchEvent(new Event('change'));
      }
    };
  });
  document.querySelectorAll('.chip-btn[data-fill-img-url]').forEach(btn => {
    btn.onclick = () => {
      const urlInput = document.getElementById('imgSettingBaseUrlInput');
      if (urlInput) {
        urlInput.value = btn.dataset.fillImgUrl;
        urlInput.dispatchEvent(new Event('input'));
      }
    };
  });
  document.querySelectorAll('.chip-btn[data-fill-aud-url]').forEach(btn => {
    btn.onclick = () => {
      const urlInput = document.getElementById('audioSettingBaseUrlInput');
      if (urlInput) {
        urlInput.value = btn.dataset.fillAudUrl;
        urlInput.dispatchEvent(new Event('input'));
      }
    };
  });

  const chatProvSelect = document.getElementById('settingProviderSelect');
  if (chatProvSelect) {
    chatProvSelect.onchange = e => {
      const newProvId = e.target.value;
      flushModalFormToCurrentProvider(currentModalProviderId);
      currentModalProviderId = newProvId;
      updateProviderFormFields(newProvId);
      const isCustom = isCustomProvider(newProvId);
      document.getElementById('btnChatModePreset')?.classList.toggle('active', !isCustom);
      document.getElementById('btnChatModeCustom')?.classList.toggle('active', isCustom);
      updateActiveEngineBanner('chat');
      const fetchBtn = document.getElementById('btnFetchFreeCatalog');
      if (fetchBtn) fetchBtn.textContent = getCatalogButtonText(newProvId);
    };
  }

  const apiKeyInput = document.getElementById('settingApiKeyInput');
  if (apiKeyInput) {
    let debounceTimer = null;
    const onKeyUpdated = () => {
      const provId = document.getElementById('settingProviderSelect')?.value;
      if (provId) editedApiKeys.add(provId);
      if (isCustomProvider(provId)) {
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => refreshCustomModels(provId), 500);
      }
    };
    apiKeyInput.addEventListener('input', onKeyUpdated);
    apiKeyInput.addEventListener('change', onKeyUpdated);
    apiKeyInput.addEventListener('paste', () => setTimeout(onKeyUpdated, 50));
  }

  const cfTokenInput = document.getElementById('settingCfTokenInput');
  if (cfTokenInput) {
    const onCfTokenUpdated = () => {
      const provId = document.getElementById('settingProviderSelect')?.value;
      if (provId) editedApiKeys.add(provId);
    };
    cfTokenInput.addEventListener('input', onCfTokenUpdated);
    cfTokenInput.addEventListener('change', onCfTokenUpdated);
  }

  const baseUrlInput = document.getElementById('settingBaseUrlInput');
  if (baseUrlInput) {
    baseUrlInput.addEventListener('change', () => {
      const provId = document.getElementById('settingProviderSelect')?.value;
      if (isCustomProvider(provId)) refreshCustomModels(provId);
    });
  }

  const fetchBtn = document.getElementById('btnFetchFreeCatalog');
  if (fetchBtn) {
    fetchBtn.onclick = async () => {
      const provId = document.getElementById('settingProviderSelect').value;
      if (isCustomProvider(provId)) return refreshCustomModels(provId);
      if (provId === 'cloudflare') return refreshCloudflareCatalog(provId);
      const typedKey = document.getElementById('settingApiKeyInput')?.value.trim() || '';
      const typedBase = document.getElementById('settingBaseUrlInput')?.value.trim() || '';
      const q = new URLSearchParams({ provider: provId });
      if (typedKey) q.set('apiKey', typedKey);
      if (typedBase) q.set('baseUrl', typedBase);
      fetchBtn.textContent = '⏳ Querying Catalog...';
      const hint = document.getElementById('settingModelHint');
      const presetSelect = document.getElementById('settingModelPresetSelect');
      const modelInput = document.getElementById('settingModelInput');
      try {
        const res = await fetch(`/api/providers/catalog?${q.toString()}`);
        const data = await res.json();
        if (data && data.models && data.models.length > 0) {
          populateModelPresets(data.models, modelInput?.value);
          if (!modalDraftSettings.providers) modalDraftSettings.providers = {};
          if (!modalDraftSettings.providers[provId]) modalDraftSettings.providers[provId] = {};
          modalDraftSettings.providers[provId].models = data.models;
          fetchBtn.textContent = `✓ Fetched ${data.models.length} Models`;
          if (hint) {
            hint.style.color = '';
            hint.textContent = `✓ Discovered ${data.models.length} live models for ${provId}.`;
          }
        } else if (data && data.error) {
          fetchBtn.textContent = '⚠️ Check Credentials';
          if (hint) hint.textContent = data.error;
          setSelectOptions(presetSelect, [], `⚠️ ${data.error}`);
        } else {
          fetchBtn.textContent = 'No Models Found';
          if (hint) hint.textContent = data.note || 'No models returned from catalog.';
        }
      } catch (err) {
        fetchBtn.textContent = 'Fetch Failed';
        if (hint) hint.textContent = `Connection error: ${err.message}`;
      } finally {
        setTimeout(() => {
          const currentProv = document.getElementById('settingProviderSelect')?.value;
          fetchBtn.textContent = getCatalogButtonText(currentProv);
        }, 3000);
      }
    };
  }

  // Endpoint tests (shared helper)
  const testChatBtn = document.getElementById('btnTestChatProvider');
  if (testChatBtn) {
    testChatBtn.onclick = () =>
      runEndpointTest(
        testChatBtn,
        () => {
          const provId = document.getElementById('settingProviderSelect')?.value;
          const apiKey = document.getElementById('settingApiKeyInput')?.value.trim() || '';
          const payload = {
            provider: provId,
            baseUrl: document.getElementById('settingBaseUrlInput')?.value.trim() || '',
            customHeaders: document.getElementById('settingCustomHeadersInput')?.value.trim() || '',
            model: document.getElementById('settingModelInput')?.value.trim() || '',
          };
          if (apiKey) payload.apiKey = apiKey;
          if (provId === 'cloudflare') {
            payload.accountId = document.getElementById('settingCfAccountInput')?.value.trim();
            payload.apiToken = document.getElementById('settingCfTokenInput')?.value.trim();
          }
          return payload;
        },
        { hintEl: document.getElementById('settingModelHint'), successPrefix: 'Provider' },
      );
  }

  const imgTestBtn = document.getElementById('imgTestBtn');
  if (imgTestBtn) {
    imgTestBtn.onclick = () =>
      runEndpointTest(
        imgTestBtn,
        () => ({
          provider: document.getElementById('imgSettingProviderSelect')?.value || 'custom',
          baseUrl: document.getElementById('imgSettingBaseUrlInput')?.value.trim() || '',
          apiKey: document.getElementById('imgSettingApiKeyInput')?.value.trim() || '',
          customHeaders: document.getElementById('imgSettingCustomHeadersInput')?.value.trim() || '',
        }),
        { successPrefix: 'Image endpoint' },
      );
  }

  const videoTestBtn = document.getElementById('videoTestBtn');
  if (videoTestBtn) {
    videoTestBtn.onclick = () =>
      runEndpointTest(
        videoTestBtn,
        () => ({
          provider: document.getElementById('videoSettingProviderSelect')?.value || 'custom',
          baseUrl: document.getElementById('videoSettingBaseUrlInput')?.value.trim() || '',
          apiKey: document.getElementById('videoSettingApiKeyInput')?.value.trim() || '',
          customHeaders: document.getElementById('videoSettingCustomHeadersInput')?.value.trim() || '',
        }),
        { successPrefix: 'Video endpoint' },
      );
  }

  const audioSttTestBtn = document.getElementById('audioSttTestBtn');
  if (audioSttTestBtn) {
    audioSttTestBtn.onclick = () =>
      runEndpointTest(
        audioSttTestBtn,
        () => ({
          provider: document.getElementById('audioSettingSttProviderSelect')?.value || 'browser',
          baseUrl:
            document.getElementById('audioSettingSttBaseUrlInput')?.value.trim() ||
            document.getElementById('audioSettingBaseUrlInput')?.value.trim() ||
            '',
          apiKey:
            document.getElementById('audioSettingSttApiKeyInput')?.value.trim() ||
            document.getElementById('audioSettingApiKeyInput')?.value.trim() ||
            '',
        }),
        { successPrefix: 'STT endpoint' },
      );
  }

  // Test Audio / Voice Synthesis Button
  const audioTestBtn = document.getElementById('audioTestBtn');
  if (audioTestBtn) {
    audioTestBtn.onclick = async () => {
      const prov = document.getElementById('audioSettingProviderSelect')?.value || 'browser';
      const voice = document.getElementById('audioSettingVoiceInput')?.value.trim() || 'alloy';
      const speed = parseNum(document.getElementById('audioSettingSpeedInput')?.value, 1.0, { min: 0.5, max: 2.0 });
      const format = document.getElementById('audioSettingFormatSelect')?.value || 'mp3';
      const model = document.getElementById('audioSettingModelInput')?.value.trim() || 'tts-1';
      const apiBase = document.getElementById('audioSettingBaseUrlInput')?.value.trim() || '';
      const apiKey = document.getElementById('audioSettingApiKeyInput')?.value.trim() || '';
      const customHeaders = document.getElementById('audioSettingCustomHeadersInput')?.value.trim() || '';

      const testPhrase = 'Windows Harness audio synthesis test: Voice connection operational.';
      const origText = audioTestBtn.textContent;
      audioTestBtn.textContent = '⏳ Synthesizing...';
      audioTestBtn.disabled = true;

      if (prov === 'browser' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(testPhrase);
        utter.rate = speed;
        utter.onend = () => {
          audioTestBtn.textContent = origText;
          audioTestBtn.disabled = false;
        };
        utter.onerror = () => {
          audioTestBtn.textContent = origText;
          audioTestBtn.disabled = false;
        };
        window.speechSynthesis.speak(utter);
        showToast('Speaking via Browser Speech API', 'success');
        return;
      }

      try {
        const payload = { text: testPhrase, provider: prov, voice, model, apiBase, customHeaders, speed, format };
        if (apiKey) payload.apiKey = apiKey;
        const res = await fetch('/api/generate-audio', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (data.ok && data.audioBase64) {
          const snd = new Audio(data.audioBase64);
          await snd.play();
          audioTestBtn.textContent = '🔊 Playing Audio!';
          showToast('Audio synthesis successful!', 'success');
        } else {
          audioTestBtn.textContent = '❌ Failed';
          showToast(`Audio synthesis failed: ${data.error || 'unknown error'}`, 'error');
        }
      } catch (err) {
        audioTestBtn.textContent = '❌ Error';
        showToast(`Audio test error: ${err.message}`, 'error');
      } finally {
        setTimeout(() => {
          audioTestBtn.textContent = origText;
          audioTestBtn.disabled = false;
        }, 3000);
      }
    };
  }
}

async function refreshCustomModels(targetProvId) {
  const provId = targetProvId || currentModalProviderId || document.getElementById('settingProviderSelect')?.value;
  if (!isCustomProvider(provId)) return;

  const prov = (modalDraftSettings?.providers || currentSettings?.providers)?.[provId];
  const apiKey = document.getElementById('settingApiKeyInput')?.value.trim() || '';
  const baseUrl = document.getElementById('settingBaseUrlInput')?.value.trim() || '';
  const headersRaw = document.getElementById('settingCustomHeadersInput')?.value.trim() || '';
  const fetchBtn = document.getElementById('btnFetchFreeCatalog');
  const presetSelect = document.getElementById('settingModelPresetSelect');
  const modelInput = document.getElementById('settingModelInput');
  const hint = document.getElementById('settingModelHint');

  const hasKey = Boolean(apiKey || prov?.hasApiKey || (prov?.apiKey && prov.apiKey !== REDACTED_SECRET));
  const hasBase = Boolean(baseUrl || prov?.baseUrl);

  if (!hasKey && !hasBase) {
    setSelectOptions(presetSelect, [], '-- Enter API Key or Base URL to discover models --');
    if (fetchBtn) fetchBtn.textContent = getCatalogButtonText(provId);
    return;
  }

  if (fetchBtn) fetchBtn.textContent = '⏳ Querying Models...';
  if (presetSelect && presetSelect.options.length <= 1) {
    setSelectOptions(presetSelect, [], '⏳ Fetching models...');
  }

  try {
    const payload = {
      provider: provId,
      baseUrl: baseUrl || prov?.baseUrl || '',
      customHeaders: headersRaw,
    };
    if (apiKey) payload.apiKey = apiKey;

    let res = await fetch('/api/providers/catalog', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => null);

    if (!res || !res.ok) {
      const q = new URLSearchParams({ provider: provId, baseUrl: payload.baseUrl, customHeaders: headersRaw });
      if (apiKey) q.set('apiKey', apiKey);
      res = await fetch(`/api/providers/catalog?${q.toString()}`);
    }
    const data = await res.json();

    if (data.models && data.models.length > 0) {
      populateModelPresets(data.models, modelInput.value);
      if (!modelInput.value || !data.models.some(m => m.id === modelInput.value)) {
        modelInput.value = data.models[0].id;
        if (presetSelect) presetSelect.value = data.models[0].id;
      }
      if (modalDraftSettings?.providers?.[provId]) {
        modalDraftSettings.providers[provId].models = data.models;
        modalDraftSettings.providers[provId].defaultModel = modelInput.value;
      }
      if (fetchBtn) fetchBtn.textContent = `✓ Fetched ${data.models.length} Models`;
      if (hint) {
        hint.style.color = '';
        hint.textContent = `✓ Discovered ${data.models.length} live models for your API key.`;
      }
    } else if (data.error) {
      if (fetchBtn) fetchBtn.textContent = '⚠️ Check API Key';
      setSelectOptions(presetSelect, [], `⚠️ ${data.error}`);
      if (hint) hint.textContent = data.error;
    } else {
      if (fetchBtn) fetchBtn.textContent = 'No Models Found';
      setSelectOptions(presetSelect, [], '-- No models returned for this key/URL --');
      if (hint) hint.textContent = 'Endpoint reachable but returned 0 models. You can type a model name manually.';
    }
  } catch (err) {
    if (fetchBtn) fetchBtn.textContent = 'Connection Failed';
    setSelectOptions(presetSelect, [], '-- Connection Failed --');
    if (hint) hint.textContent = `Connection error: ${err.message}`;
  } finally {
    setTimeout(() => {
      const currentProv = document.getElementById('settingProviderSelect')?.value;
      if (fetchBtn) fetchBtn.textContent = getCatalogButtonText(currentProv);
    }, 3500);
  }
}

async function refreshCloudflareCatalog(targetProvId) {
  const provId = targetProvId || currentModalProviderId || document.getElementById('settingProviderSelect')?.value;
  const prov = (modalDraftSettings?.providers || currentSettings?.providers)?.[provId];
  const token = document.getElementById('settingCfTokenInput')?.value.trim() || '';
  const account = document.getElementById('settingCfAccountInput')?.value.trim() || '';
  const effectiveAccount = account || prov?.accountId || '';
  const presetSelect = document.getElementById('settingModelPresetSelect');
  const modelInput = document.getElementById('settingModelInput');
  const hint = document.getElementById('settingModelHint');
  const fetchBtn = document.getElementById('btnFetchFreeCatalog');

  if (!effectiveAccount) {
    if (hint) hint.textContent = 'Enter your Cloudflare Account ID to discover live models.';
    if (fetchBtn) fetchBtn.textContent = getCatalogButtonText(provId);
    return;
  }

  if (fetchBtn) fetchBtn.textContent = '⏳ Querying Cloudflare...';
  if (presetSelect && presetSelect.options.length <= 1) {
    setSelectOptions(presetSelect, [], '⏳ Fetching Cloudflare models...');
  }

  try {
    const payload = { provider: provId, accountId: effectiveAccount };
    if (token) payload.apiToken = token;

    let res = await fetch('/api/providers/catalog', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => null);

    if (!res || !res.ok) {
      const q = new URLSearchParams({ provider: provId, accountId: effectiveAccount });
      if (token) q.set('apiToken', token);
      res = await fetch(`/api/providers/catalog?${q.toString()}`);
    }
    const data = await res.json();

    if (data.models && data.models.length > 0) {
      populateModelPresets(data.models, modelInput.value);
      if (!modelInput.value || !data.models.some(m => m.id === modelInput.value)) {
        modelInput.value = data.models[0].id;
        if (presetSelect) presetSelect.value = data.models[0].id;
      }
      if (modalDraftSettings?.providers?.[provId]) {
        modalDraftSettings.providers[provId].models = data.models;
        modalDraftSettings.providers[provId].defaultModel = modelInput.value;
      }
      if (fetchBtn) fetchBtn.textContent = `✓ Fetched ${data.models.length} Models`;
      if (hint) {
        hint.style.color = '';
        hint.textContent = `✓ Discovered ${data.models.length} live Cloudflare models.`;
      }
    } else if (data.error) {
      if (fetchBtn) fetchBtn.textContent = '⚠️ Check Account ID / Token';
      setSelectOptions(presetSelect, [], `⚠️ ${data.error}`);
      if (hint) hint.textContent = data.error;
    } else {
      if (fetchBtn) fetchBtn.textContent = 'No Models Found';
      if (hint) hint.textContent = 'No models returned. Verify your Account ID + Token.';
    }
  } catch (err) {
    if (fetchBtn) fetchBtn.textContent = 'Connection Failed';
    if (hint) hint.textContent = `Connection error: ${err.message}`;
  } finally {
    setTimeout(() => {
      const currentProv = document.getElementById('settingProviderSelect')?.value;
      if (fetchBtn) fetchBtn.textContent = getCatalogButtonText(currentProv);
    }, 3500);
  }
}

function updateProviderFormFields(provId) {
  const prov = (modalDraftSettings?.providers || currentSettings.providers)?.[provId];
  const modelInput = document.getElementById('settingModelInput');
  const baseUrlInput = document.getElementById('settingBaseUrlInput');
  const apiKeyInput = document.getElementById('settingApiKeyInput');
  const headersInput = document.getElementById('settingCustomHeadersInput');
  const presetSelect = document.getElementById('settingModelPresetSelect');
  const hint = document.getElementById('settingModelHint');
  const savedBadge = document.getElementById('settingApiKeySavedBadge');
  const nameGroup = document.getElementById('settingProviderNameGroup');
  const nameInput = document.getElementById('settingProviderNameInput');
  const deleteBtn = document.getElementById('btnDeleteCustomProvider');

  const custom = isCustomProvider(provId);
  if (hint) hint.style.color = '';

  if (nameGroup) {
    nameGroup.classList.toggle('hidden', !custom);
    if (custom && nameInput) nameInput.value = prov?.name || '';
  }
  if (deleteBtn) deleteBtn.classList.toggle('hidden', !custom);

  if (prov) {
    modelInput.value = prov.defaultModel || '';
    baseUrlInput.value = prov.baseUrl || '';
    if (prov.hasApiKey && !editedApiKeys.has(provId)) {
      apiKeyInput.value = '';
      apiKeyInput.placeholder = '•••••••• (a key is saved)';
      if (savedBadge) savedBadge.classList.remove('hidden');
    } else {
      apiKeyInput.value = prov.apiKey && prov.apiKey !== REDACTED_SECRET ? prov.apiKey : '';
      apiKeyInput.placeholder = 'Paste your API key (optional)';
      if (savedBadge) savedBadge.classList.add('hidden');
    }
    if (headersInput) {
      headersInput.value =
        typeof prov.customHeaders === 'object' && prov.customHeaders !== null
          ? JSON.stringify(prov.customHeaders)
          : prov.customHeaders || '';
    }

    const ctxInput = document.getElementById('settingContextWindowInput');
    if (ctxInput) ctxInput.value = String(prov.contextWindow || 128000);
    const maxTokInput = document.getElementById('settingMaxTokensInput');
    if (maxTokInput) maxTokInput.value = prov.maxTokens || 4096;
    const tempInput = document.getElementById('settingTemperatureInput');
    const tempBadge = document.getElementById('settingTemperatureBadge');
    const tempVal = prov.temperature !== undefined ? prov.temperature : 0.2;
    if (tempInput) tempInput.value = tempVal;
    if (tempBadge) tempBadge.textContent = String(tempVal);
    const topPInput = document.getElementById('settingTopPInput');
    if (topPInput) topPInput.value = prov.topP !== undefined ? prov.topP : 0.95;
    const toolsCheck = document.getElementById('settingSupportsToolsCheck');
    if (toolsCheck) toolsCheck.checked = prov.supportsTools !== false;
    const streamCheck = document.getElementById('settingStreamCheck');
    if (streamCheck) streamCheck.checked = prov.stream !== false;
    const sysPromptInput = document.getElementById('settingProviderSystemPromptInput');
    if (sysPromptInput) sysPromptInput.value = prov.systemPrompt || '';

    const cfGroup = document.getElementById('settingCfGroup');
    const apiKeyFieldGroup = document.getElementById('settingApiKeyGroup') || apiKeyInput?.closest('.form-group');
    const baseUrlFieldGroup = document.getElementById('settingBaseUrlGroup') || baseUrlInput?.closest('.form-group');
    if (provId === 'cloudflare') {
      if (cfGroup) cfGroup.classList.remove('hidden');
      if (apiKeyFieldGroup) apiKeyFieldGroup.classList.add('hidden');
      if (baseUrlFieldGroup) baseUrlFieldGroup.classList.add('hidden');
      const cfTok = document.getElementById('settingCfTokenInput');
      const cfAcc = document.getElementById('settingCfAccountInput');
      if (cfTok) {
        if (prov.hasApiToken && !editedApiKeys.has(provId)) {
          cfTok.value = '';
          cfTok.placeholder = '•••••••• (a token is saved)';
        } else {
          cfTok.value = prov.apiToken && prov.apiToken !== REDACTED_SECRET ? prov.apiToken : '';
        }
      }
      if (cfAcc) cfAcc.value = prov.accountId || '';
    } else {
      if (cfGroup) cfGroup.classList.add('hidden');
      if (apiKeyFieldGroup) apiKeyFieldGroup.classList.remove('hidden');
      if (baseUrlFieldGroup) {
        const showBase = custom || provId === 'microsoftMai' || provId === 'ollama' || provId === 'lmstudio';
        baseUrlFieldGroup.classList.toggle('hidden', !showBase);
        if (showBase && !baseUrlInput.value) {
          if (provId === 'microsoftMai') {
            baseUrlInput.placeholder = 'https://<resource>.services.ai.azure.com (or env MAI_FOUNDRY_ENDPOINT)';
          } else if (provId === 'ollama') {
            baseUrlInput.placeholder = 'http://localhost:11434/v1';
          } else if (provId === 'lmstudio') {
            baseUrlInput.placeholder = 'http://localhost:1234/v1';
          }
        }
      }
    }

    if (custom) {
      const validModels = (prov.models || []).filter(m => m.id && !DEFAULT_HARNESS_MODEL_IDS.has(m.id));
      if (validModels.length > 0) {
        populateModelPresets(validModels, prov.defaultModel);
      } else {
        setSelectOptions(presetSelect, [], '-- Enter API Key or Base URL to discover models --');
        if (!apiKeyInput.value.trim() && !baseUrlInput.value.trim()) {
          modelInput.value = '';
        }
      }
      if (hint) hint.textContent = 'Models refresh automatically once you enter your API key or endpoint.';
      if (apiKeyInput.value.trim() || baseUrlInput.value.trim()) {
        refreshCustomModels(provId);
      }
    } else {
      populateModelPresets(prov.models || [], prov.defaultModel);
      if (hint) {
        hint.textContent =
          provId === 'cloudflare'
            ? 'Cloudflare Workers AI uses your Account ID + API Token. Model list refreshes live once you set both.'
            : 'Select from catalog presets or type any custom model ID supported by the provider.';
      }
      if (provId === 'cloudflare') {
        const cfTok = document.getElementById('settingCfTokenInput');
        const cfAcc = document.getElementById('settingCfAccountInput');
        if (cfTok && cfAcc && (cfTok.value.trim() || cfAcc.value.trim())) {
          refreshCloudflareCatalog(provId);
        }
      }
    }
  }

  const customHeadersGroup = document.getElementById('settingCustomHeadersGroup');
  if (customHeadersGroup) {
    customHeadersGroup.classList.toggle('hidden', !(custom || (prov && prov.customHeaders)));
  }

  document.getElementById('btnChatModePreset')?.classList.toggle('active', !custom);
  document.getElementById('btnChatModeCustom')?.classList.toggle('active', custom);
  updateActiveEngineBanner('chat');
}

function inferModelCategory(m) {
  if (m && typeof m.category === 'string' && m.category.trim()) return m.category.trim();
  const hay = `${m?.name || ''} ${m?.id || ''}`.toLowerCase();
  if (
    /image|flux|sdxl|diffusion|dreamshaper|leonardo|kolors|playground|stable-diffusion|dall-e|imagen|midjourney|ideogram|agnes-image/.test(
      hay,
    )
  )
    return '🖼️ Image';
  if (/video|veo|ltx|sora|cogvideo|runway|kling/.test(hay)) return '🎬 Video';
  if (/coder|code assistant|devchat/.test(hay)) return 'Coding';
  if (/r1|reasoner|reason|qwq|think|o1|o3|distill/.test(hay)) return 'Reasoning';
  if (/fast|flash|mini|haiku|small|turbo|8b|3b|1b/.test(hay)) return 'Fast';
  if (/agent|nemotron|kimi|clef|decision/.test(hay)) return 'Agentic';
  if (/micro|tiny|0\.6b|300m|^[0-9]+b$/.test(hay)) return 'Small';
  return 'General';
}

function renderModelPresets(query = '') {
  const select = document.getElementById('settingModelPresetSelect');
  if (!select) return;
  const searchStatus = document.getElementById('settingModelSearchStatus');
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const selectedValue = document.getElementById('settingModelInput')?.value || select.value || '';
  const matches = chatModelPresetCatalog.filter(model => {
    if (!normalizedQuery) return true;
    const searchText = `${model.id} ${model.name || ''} ${model.note || ''} ${model.category || ''} ${inferModelCategory(model)}`;
    return searchText.toLocaleLowerCase().includes(normalizedQuery);
  });

  if (matches.length === 0) {
    setSelectOptions(select, [], normalizedQuery ? '-- No matching models --' : '-- No models available --');
    if (searchStatus) searchStatus.textContent = normalizedQuery ? 'No models match your search.' : '';
    return;
  }

  const items = [{ value: '', text: '-- Choose from Discovered Models --' }].concat(
    matches.map(model => ({
      value: model.id,
      text: `[${inferModelCategory(model)}] ${model.name || model.id}${model.note ? ` · ${model.note}` : ''}`,
      selected: model.id === selectedValue,
    })),
  );
  setSelectOptions(select, items);
  if (searchStatus) {
    searchStatus.textContent = normalizedQuery
      ? `${matches.length} of ${chatModelPresetCatalog.length} models match.`
      : chatModelPresetCatalog.length
        ? `${chatModelPresetCatalog.length} models available.`
        : '';
  }
}

function populateModelPresets(models, currentModel) {
  const select = document.getElementById('settingModelPresetSelect');
  if (!select) return;
  const provId = document.getElementById('settingProviderSelect')?.value;
  const isCustom = isCustomProvider(provId);
  chatModelPresetCatalog = (models || []).filter(
    model =>
      model.id &&
      (!isCustom || !DEFAULT_HARNESS_MODEL_IDS.has(model.id)) &&
      (provId !== 'microsoftMai' ||
        (!/image|voice|transcribe|realtime/i.test(model.id) && model.category !== 'Image' && model.category !== 'Audio')),
  );
  if (!chatModelPresetCatalog.length) {
    setSelectOptions(
      select,
      [],
      isCustom ? '-- Enter API Key to discover models --' : '-- No models available --',
    );
    const searchStatus = document.getElementById('settingModelSearchStatus');
    if (searchStatus) searchStatus.textContent = '';
    return;
  }
  if (currentModel) select.value = currentModel;
  renderModelPresets(document.getElementById('settingModelSearchInput')?.value || '');
}

async function loadSettings() {
  try {
    const res = await fetch('/api/settings');
    currentSettings = await res.json();

    try {
      const wsRes = await fetch('/api/workspaces');
      const wsData = await wsRes.json();
      if (wsData && wsData.current) {
        currentSettings.currentWorkspace = wsData.current;
      }
    } catch {}

    applySettingsToUI();
  } catch (err) {
    console.error('Failed to load settings:', err);
  }
}

function updateStatusbar() {
  const wsEl = document.getElementById('statusbarWorkspace');
  if (wsEl) {
    const ws = currentSettings.currentWorkspace || 'D:\\Windows Harness';
    wsEl.textContent = ws;
    wsEl.title = ws;
  }
  const modelEl = document.getElementById('statusbarModel');
  if (modelEl) modelEl.textContent = currentSettings.activeModel || 'kilo-auto/free';
  const engineText = document.getElementById('statusbarEngineText');
  const engineDot = document.getElementById('statusbarEngineDot');
  if (engineText && engineDot) {
    const online = typeof ws !== 'undefined' && ws && ws.readyState === WebSocket.OPEN;
    engineText.textContent = online ? 'Engine Online' : 'Engine Connecting…';
    engineDot.classList.toggle('online', !!online);
  }
}

function applySettingsToUI() {
  updateWorkingFolderIndicators(currentSettings.currentWorkspace || 'D:\\Windows Harness');
  updateStatusbar();
  document.getElementById('agentModeText').textContent = currentSettings.agentMode || 'ACT';
  document.getElementById('permissionModeText').textContent = formatPermissionLabel(currentSettings.permissionMode);
  document.getElementById('currentModelText').textContent = currentSettings.activeModel || 'kilo-auto/free';

  const pickerBtn = document.getElementById('modelPickerBtn');
  if (pickerBtn) {
    const activeProv = currentSettings.providers?.[currentSettings.activeProvider];
    const provName = activeProv?.name || currentSettings.activeProvider || 'Harness';
    pickerBtn.title = `Active: ${provName} · ${currentSettings.activeModel || 'default'} (Click to Configure)`;
  }

  const modeLabel = document.getElementById('composerModeLabel');
  const modeBtn = document.getElementById('composerModeToggleBtn');
  if (modeLabel && modeBtn) {
    const modeUpper = String(currentSettings.agentMode || 'CODE').toUpperCase();
    const isPlan = modeUpper === 'PLAN' || modeUpper === 'ARCHITECT';
    modeLabel.textContent = isPlan ? 'PLAN MODE' : 'ACT MODE';
    modeBtn.classList.toggle('plan-mode', isPlan);
  }

  if (currentSettings.conversationType && window.ConvTypeManager) {
    window.ConvTypeManager.setConversationType(currentSettings.conversationType, true);
  }
  if (typeof window.__applyThemeCustomTokens === 'function') {
    window.__applyThemeCustomTokens(currentSettings);
  }
  const layout = currentSettings.chatLayout || {};
  const gapMap = { compact: '8px', default: '14px', comfortable: '22px' };
  document.documentElement.style.setProperty('--chat-msg-gap', gapMap[layout.spacing] || '14px');
  document.documentElement.style.setProperty('--chat-line-height', String(Number(layout.lineSpacing) || 1.5));
  document.documentElement.style.setProperty('--chat-side-margin', `${Number(layout.sideMargin) || 16}px`);
  document.body.dataset.progressStyle = currentSettings.progressBarStyle || 'squiggly';
}

function shortenPath(p, max = 42) {
  if (!p) return p;
  if (p.length <= max) return p;
  const segs = p.split(/[\\/]+/);
  const head = segs[0] || '';
  const tailSegs = [];
  let len = head.length;
  for (let i = segs.length - 1; i >= 1; i--) {
    if (len + segs[i].length + 1 > max - 3) break;
    tailSegs.unshift(segs[i]);
    len += segs[i].length + 1;
  }
  return `${head}\\…\\${tailSegs.join('\\')}`;
}

function updateWorkingFolderIndicators(folderPath) {
  if (!folderPath) return;
  const pill = document.getElementById('currentWorkspaceText');
  if (pill) {
    pill.textContent = shortenPath(folderPath);
    pill.title = folderPath;
  }
  const modalEl = document.getElementById('modalActiveFolder');
  if (modalEl) modalEl.textContent = folderPath;
  const welcomeEl = document.getElementById('welcomeFolderText');
  if (welcomeEl) welcomeEl.textContent = folderPath;
  const composerEl = document.getElementById('composerFolderText');
  if (composerEl) composerEl.textContent = folderPath;
}

function formatPermissionLabel(mode) {
  switch (mode) {
    case 'CONFIRM_ALL':
      return 'Confirm All';
    case 'CONFIRM_RISKY':
      return 'Confirm Risky';
    case 'FULL_ACCESS':
      return 'Full Access';
    case 'FULL_AUTO':
    default:
      return 'Full Auto';
  }
}

function populateMediaSecretInput(elId, hasKey, rawVal, defaultPlaceholder) {
  const el = document.getElementById(elId);
  if (!el) return;
  if (hasKey || rawVal === REDACTED_SECRET) {
    el.value = '';
    el.placeholder = '•••••••• (an API key is saved)';
  } else {
    el.value = rawVal || '';
    el.placeholder = defaultPlaceholder;
  }
}

function serializeHeadersField(val) {
  return typeof val === 'object' && val !== null ? JSON.stringify(val) : val || '';
}

const KEYED_SEARCH_PROVIDERS = new Set(['brave', 'tavily', 'exa', 'serper', 'linkup', 'jina', 'langsearch', 'firecrawl']);
const SEARCH_KEY_HINTS = {
  brave: 'Paste Brave Search API key(s) (X-Subscription-Token)',
  tavily: 'Paste Tavily Search API key(s) (tvly-...)',
  exa: 'Paste Exa Search API key(s) (x-api-key) — semantic neural search',
  serper: 'Paste Serper.dev Google Search API key(s)',
  linkup: 'Paste Linkup AI Search API key(s)',
  jina: 'Paste Jina Search API key(s)',
  langsearch: 'Paste LangSearch API key(s)',
  firecrawl: 'Paste Firecrawl Search API key(s)',
};

function updateSearchKeysVisibility() {
  const searchProvEl = document.getElementById('settingWebSearchProvider');
  const searchKeysGroup = document.getElementById('settingSearchKeysGroup');
  const searchKeysInput = document.getElementById('settingSearchKeysInput');
  const sel = searchProvEl ? searchProvEl.value : 'keyless';
  if (!searchKeysGroup) return;

  if (KEYED_SEARCH_PROVIDERS.has(sel)) {
    searchKeysGroup.classList.remove('hidden');
    const existingKeys = modalDraftSettings?.searchKeys?.[sel] || [];
    const hasRedacted = Array.isArray(existingKeys) && existingKeys.some(k => k === REDACTED_SECRET);
    if (searchKeysInput) {
      if (hasRedacted && !editedSearchKeys.has(sel)) {
        searchKeysInput.value = '';
        const saved = Array.isArray(existingKeys) ? existingKeys.filter(k => k === REDACTED_SECRET).length : 0;
        searchKeysInput.placeholder = `•••••••• (${saved} key${saved === 1 ? '' : 's'} saved) — paste new key(s) to replace`;
      } else {
        searchKeysInput.value = Array.isArray(existingKeys)
          ? existingKeys.filter(k => k !== REDACTED_SECRET).join('\n')
          : String(existingKeys || '');
        searchKeysInput.placeholder = SEARCH_KEY_HINTS[sel] || 'Paste API key(s)';
      }
    }
  } else {
    searchKeysGroup.classList.add('hidden');
  }
}

function openSettingsModal(initialTab = null) {
  modalDraftSettings = JSON.parse(JSON.stringify(currentSettings || {}));
  if (!modalDraftSettings.providers) modalDraftSettings.providers = {};
  if (!modalDraftSettings.deletedProviders) modalDraftSettings.deletedProviders = [];

  // Reset all secret-edit tracking so canceled edits never leak across opens
  editedApiKeys.clear();
  editedSearchKeys.clear();
  editedImageApiKey = false;
  editedVideoApiKey = false;
  editedAudioApiKey = false;
  editedSttApiKey = false;

  const searchInput = document.getElementById('settingsSearchInput');
  if (searchInput && searchInput.value) {
    searchInput.value = '';
  }

  // Inject chat-added custom providers into the image dropdown before caching so
  // they participate in mode filtering and appear as selectable options.
  appendCustomProvidersToMediaSelect('imgSettingProviderSelect');

  // Ensure all media selects have cached full options before populating values
  cacheMediaProviderSelect(
    'imgSettingProviderSelect',
    v => v === 'custom' || v === 'openai-compat' || v.startsWith('custom_') || v.startsWith('custom-'),
  );
  cacheMediaProviderSelect('videoSettingProviderSelect', v => v === 'custom');
  cacheMediaProviderSelect('audioSettingProviderSelect', v => v === 'custom');
  cacheChatOptgroups();

  const provId = modalDraftSettings.activeProvider || 'harness';
  currentModalProviderId = provId;
  const isChatCustom = isCustomProvider(provId);
  setEngineMode('chat', isChatCustom ? 'custom' : 'preset', true);
  renderProviderSelectOptions(provId);
  const chatSel = document.getElementById('settingProviderSelect');
  if (chatSel && Array.from(chatSel.options).some(o => o.value === provId)) {
    chatSel.value = provId;
  }
  updateProviderFormFields(provId);

  const fetchBtn = document.getElementById('btnFetchFreeCatalog');
  if (fetchBtn) fetchBtn.textContent = getCatalogButtonText(provId);

  // 1. Image Studio tab
  const imgGen = modalDraftSettings.imageGen || currentSettings.imageGen || {};
  const imgCustomProviderId =
    imgGen.customProviderId && modalDraftSettings.providers[imgGen.customProviderId] ? imgGen.customProviderId : null;
  const isImgCustom =
    imgGen.provider === 'custom' || imgGen.provider === 'openai-compat' || Boolean(imgCustomProviderId);
  setEngineMode('image', isImgCustom ? 'custom' : 'preset', true);
  const imgProv = document.getElementById('imgSettingProviderSelect');
  if (imgProv) imgProv.value = imgCustomProviderId || imgGen.provider || 'auto';
  const imgModel = document.getElementById('imgSettingModelInput');
  if (imgModel) imgModel.value = imgGen.model || 'agnes-image-2.5-flash';
  const imgBase = document.getElementById('imgSettingBaseUrlInput');
  if (imgBase) imgBase.value = imgGen.apiBase || imgGen.baseUrl || '';
  populateMediaSecretInput('imgSettingApiKeyInput', imgGen.hasApiKey, imgGen.apiKey, 'Defaults to active provider API Key');
  const imgHeaders = document.getElementById('imgSettingCustomHeadersInput');
  if (imgHeaders) imgHeaders.value = serializeHeadersField(imgGen.customHeaders);

  // If a chat-added custom provider was persisted, hydrate its own credentials so
  // discovery & generation use that provider's endpoint.
  if (imgCustomProviderId) {
    const cProv = modalDraftSettings.providers[imgCustomProviderId];
    if (cProv) {
      if (imgBase) imgBase.value = cProv.baseUrl || '';
      populateMediaSecretInput('imgSettingApiKeyInput', cProv.hasApiKey, cProv.apiKey, 'Defaults to active provider API Key');
      if (imgHeaders) imgHeaders.value = serializeHeadersField(cProv.customHeaders);
    }
  }

  const imgAspect = document.getElementById('imgSettingAspectSelect');
  if (imgAspect) imgAspect.value = imgGen.aspectRatio || '1:1';
  const imgFormat = document.getElementById('imgSettingFormatSelect');
  if (imgFormat) imgFormat.value = imgGen.format || 'png';
  const imgSteps = document.getElementById('imgSettingStepsInput');
  if (imgSteps) imgSteps.value = imgGen.steps ?? 25;
  const imgCfg = document.getElementById('imgSettingCfgInput');
  if (imgCfg) imgCfg.value = imgGen.cfgScale ?? 7.5;
  const imgSampler = document.getElementById('imgSettingSamplerSelect');
  if (imgSampler) imgSampler.value = imgGen.sampler || 'auto';
  const imgSeed = document.getElementById('imgSettingSeedInput');
  if (imgSeed) imgSeed.value = imgGen.seed !== undefined ? imgGen.seed : -1;
  const imgNeg = document.getElementById('imgSettingNegativePromptInput');
  if (imgNeg) imgNeg.value = imgGen.negativePrompt || '';

  // 2. Video Studio tab
  const vidGen = modalDraftSettings.videoGen || currentSettings.videoGen || {};
  const isVidCustom = vidGen.provider === 'custom';
  setEngineMode('video', isVidCustom ? 'custom' : 'preset', true);
  const vidProv = document.getElementById('videoSettingProviderSelect');
  if (vidProv) vidProv.value = vidGen.provider || 'auto';
  const vidModel = document.getElementById('videoSettingModelInput');
  if (vidModel) vidModel.value = vidGen.model || 'veo-3.0-generate-001';
  const vidBase = document.getElementById('videoSettingBaseUrlInput');
  if (vidBase) vidBase.value = vidGen.apiBase || vidGen.baseUrl || '';
  populateMediaSecretInput('videoSettingApiKeyInput', vidGen.hasApiKey, vidGen.apiKey, 'FAL_KEY, GEMINI_API_KEY, or Custom Key');
  const vidHeaders = document.getElementById('videoSettingCustomHeadersInput');
  if (vidHeaders) vidHeaders.value = serializeHeadersField(vidGen.customHeaders);
  const vidDur = document.getElementById('videoSettingDurationInput');
  if (vidDur) vidDur.value = String(vidGen.durationSeconds || vidGen.duration || 5);
  const vidRes = document.getElementById('videoSettingResolutionSelect');
  if (vidRes) vidRes.value = vidGen.resolution || '720p';
  const vidFps = document.getElementById('videoSettingFpsSelect');
  if (vidFps) vidFps.value = String(vidGen.fps || 24);
  const vidMotion = document.getElementById('videoSettingMotionInput');
  if (vidMotion) vidMotion.value = vidGen.motionBucket ?? 127;
  const vidNeg = document.getElementById('videoSettingNegativePromptInput');
  if (vidNeg) vidNeg.value = vidGen.negativePrompt || '';

  // 3. Audio & Media tab
  const audGen = modalDraftSettings.audioGen || currentSettings.audioGen || {};
  const isAudCustom = audGen.provider === 'custom';
  setEngineMode('audio', isAudCustom ? 'custom' : 'preset', true);
  const audProv = document.getElementById('audioSettingProviderSelect');
  if (audProv) audProv.value = audGen.provider || 'browser';
  const audModel = document.getElementById('audioSettingModelInput');
  if (audModel) audModel.value = audGen.model || 'tts-1';
  const audBase = document.getElementById('audioSettingBaseUrlInput');
  if (audBase) audBase.value = audGen.apiBase || audGen.baseUrl || '';
  populateMediaSecretInput('audioSettingApiKeyInput', audGen.hasApiKey, audGen.apiKey, 'Defaults to active provider API Key');
  const audHeaders = document.getElementById('audioSettingCustomHeadersInput');
  if (audHeaders) audHeaders.value = serializeHeadersField(audGen.customHeaders);
  const audVoice = document.getElementById('audioSettingVoiceInput');
  if (audVoice) audVoice.value = audGen.voice || 'alloy';
  const audFormat = document.getElementById('audioSettingFormatSelect');
  if (audFormat) audFormat.value = audGen.format || 'mp3';
  const audSpeed = document.getElementById('audioSettingSpeedInput');
  const audSpeedBadge = document.getElementById('audioSettingSpeedBadge');
  const speedVal = audGen.speed ?? 1.0;
  if (audSpeed) audSpeed.value = speedVal;
  if (audSpeedBadge) audSpeedBadge.textContent = `${parseFloat(speedVal).toFixed(2)}x`;

  const sttProv = document.getElementById('audioSettingSttProviderSelect');
  if (sttProv) sttProv.value = audGen.sttProvider || 'browser';
  const sttModel = document.getElementById('audioSettingSttModelInput');
  if (sttModel) sttModel.value = audGen.sttModel || 'whisper-1';
  const sttBase = document.getElementById('audioSettingSttBaseUrlInput');
  if (sttBase) sttBase.value = audGen.sttApiBase || '';
  populateMediaSecretInput('audioSettingSttApiKeyInput', audGen.hasSttApiKey, audGen.sttApiKey, 'Defaults to Audio API Key');

  // 4. Auto & Adaptive Routing tab
  const adaptive = modalDraftSettings.adaptiveMediaRouting || currentSettings.adaptiveMediaRouting || {};
  const setChecked = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.checked = Boolean(val);
  };
  setChecked('settingAutoHealImageErrors', adaptive.autoHealImageModelErrors !== false && adaptive.autoHealImageErrors !== false);
  setChecked('settingAutoDetectPromptIntent', adaptive.autoDetectPromptIntent !== false);
  setChecked('settingAdaptiveFallback', adaptive.adaptiveFallback !== false && adaptive.enabled !== false);
  setChecked('settingLocalPrivacyLock', adaptive.localPrivacyLock);
  const fbProv = document.getElementById('settingFallbackProviderSelect');
  if (fbProv) fbProv.value = adaptive.fallbackProvider || 'harness';
  const reqTimeout = document.getElementById('settingRequestTimeoutInput');
  if (reqTimeout) reqTimeout.value = String(adaptive.requestTimeoutSeconds || 120);
  const maxRetries = document.getElementById('settingMaxRetriesInput');
  if (maxRetries) maxRetries.value = String(adaptive.maxRetries !== undefined ? adaptive.maxRetries : 2);
  setChecked('settingAutoTruncateOutputCheck', adaptive.autoTruncateLargeOutput !== false);
  const fastRouter = document.getElementById('settingFastRouterModelInput');
  if (fastRouter) fastRouter.value = adaptive.fastRouterModel || '';
  const visionModel = document.getElementById('settingVisionModelInput');
  if (visionModel) visionModel.value = adaptive.visionModel || '';
  const embedModel = document.getElementById('settingEmbeddingModelInput');
  if (embedModel) embedModel.value = adaptive.embeddingModel || '';

  // 5. Autonomy & General tab
  const permEl = document.getElementById('settingPermissionSelect');
  if (permEl) permEl.value = modalDraftSettings.permissionMode || 'FULL_AUTO';
  setChecked('settingAutoUpdate', modalDraftSettings.autoUpdateEnabled !== false);
  setChecked('settingAutoContinueQuestions', modalDraftSettings.autoContinueQuestions !== false);
  setChecked('settingAllowSubagents', modalDraftSettings.allowSubagents !== false);
  setChecked('settingShowTodoList', modalDraftSettings.showTodoList !== false);
  setChecked('settingBrowserHeadless', modalDraftSettings.browserHeadless !== false);
  setChecked('settingBrowserElevated', Boolean(modalDraftSettings.browserElevated));

  const shellEl = document.getElementById('settingShellPreference');
  if (shellEl) shellEl.value = modalDraftSettings.shellPreference || 'powershell';

  const gCtx = document.getElementById('settingGlobalContextWindowInput');
  if (gCtx) gCtx.value = String(modalDraftSettings.globalModelDefaults?.contextWindow || 128000);
  const compactThresh = modalDraftSettings.globalModelDefaults?.autoCompactThreshold || 80;
  const threshIn = document.getElementById('settingAutoCompactThresholdInput');
  const threshBg = document.getElementById('settingAutoCompactThresholdBadge');
  if (threshIn) threshIn.value = compactThresh;
  if (threshBg) threshBg.textContent = `${compactThresh}%`;

  const thinkSel = document.getElementById('settingThinkingLevelSelect');
  if (thinkSel) {
    thinkSel.value =
      modalDraftSettings.globalModelDefaults?.thinkingLevel || modalDraftSettings.thinkingLevel || 'medium';
  }
  const gInst = document.getElementById('settingGlobalCustomInstructionsInput');
  if (gInst) gInst.value = modalDraftSettings.globalModelDefaults?.customInstructions || '';
  const maxIterEl = document.getElementById('settingMaxRunIterationsInput');
  if (maxIterEl) maxIterEl.value = String(modalDraftSettings.maxRunIterations || 60);
  const runTimeoutEl = document.getElementById('settingRunTimeoutSecondsInput');
  if (runTimeoutEl) runTimeoutEl.value = String(Math.round((Number(modalDraftSettings.runTimeoutMs) || 0) / 1000));
  const resumePromptEl = document.getElementById('settingResumePromptInput');
  if (resumePromptEl) resumePromptEl.value = modalDraftSettings.resumePrompt || '';
  const cavemanEl = document.getElementById('settingCavemanModeSelect');
  if (cavemanEl) cavemanEl.value = modalDraftSettings.cavemanMode || 'off';
  const layout = modalDraftSettings.chatLayout || {};
  const spacingEl = document.getElementById('settingChatSpacingSelect');
  if (spacingEl) spacingEl.value = layout.spacing || 'default';
  const lineSpacingEl = document.getElementById('settingChatLineSpacingInput');
  if (lineSpacingEl) lineSpacingEl.value = String(layout.lineSpacing ?? 1.5);
  const sideMarginEl = document.getElementById('settingChatSideMarginInput');
  if (sideMarginEl) sideMarginEl.value = String(layout.sideMargin ?? 16);
  const progressStyleEl = document.getElementById('settingProgressBarStyleSelect');
  if (progressStyleEl) progressStyleEl.value = modalDraftSettings.progressBarStyle || 'squiggly';

  const searchProvEl = document.getElementById('settingWebSearchProvider');
  if (searchProvEl) {
    searchProvEl.value = modalDraftSettings.webSearchProvider || 'keyless';
    searchProvEl.onchange = updateSearchKeysVisibility;
    updateSearchKeysVisibility();
  }

  updateSttFields();
  updateAllActiveEngineBanners();

  // Clear any leftover search state and switch to the requested tab
  if (initialTab && SETTINGS_PANE_IDS[initialTab]) {
    activeSettingsTab = initialTab;
  }
  settingsSearchFilter('');
  activateSettingsTab(activeSettingsTab, { refreshModels: true });
  setSettingsDirty(false);

  if (window.ModalManager) {
    window.ModalManager.openModal('settingsModal', { focusSelector: '#settingsSearchInput' });
  } else {
    document.getElementById('settingsModal')?.classList.remove('hidden');
  }
}

function closeSettingsModal() {
  document.getElementById('settingsModal')?.classList.add('hidden');
  modalDraftSettings = null;
  currentModalProviderId = null;
  setSettingsDirty(false);
}

let isSavingSettings = false;

async function saveSettings() {
  if (isSavingSettings) return;
  const provId =
    currentModalProviderId ||
    document.getElementById('settingProviderSelect')?.value ||
    currentSettings.activeProvider ||
    'harness';

  // Validate custom JSON headers before mutating or submitting
  const headerChecks = [
    ['settingCustomHeadersInput', 'Chat Custom HTTP Headers', 'chat'],
    ['imgSettingCustomHeadersInput', 'Image Custom HTTP Headers', 'image'],
    ['videoSettingCustomHeadersInput', 'Video Custom HTTP Headers', 'video'],
    ['audioSettingCustomHeadersInput', 'Audio Custom HTTP Headers', 'audio'],
  ];
  const parsedHeadersMap = {};
  for (const [elId, label, tabKey] of headerChecks) {
    const raw = document.getElementById(elId)?.value || '';
    const check = parseHeadersInput(raw, label);
    if (!check.ok) {
      activateSettingsTab(tabKey, { refreshModels: false });
      document.getElementById(elId)?.focus();
      showToast(check.error, 'error');
      return;
    }
    parsedHeadersMap[elId] = check.value;
  }

  isSavingSettings = true;
  const saveBtn = document.getElementById('saveSettingsBtn');
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';
  }
  try {
    flushModalFormToCurrentProvider(provId);

    const model = document.getElementById('settingModelInput')?.value.trim() || '';
    const permissionMode = document.getElementById('settingPermissionSelect')?.value || 'FULL_AUTO';
    const autoUpdate = document.getElementById('settingAutoUpdate')?.checked !== false;
    const autoContinueQuestions = document.getElementById('settingAutoContinueQuestions')?.checked !== false;
    const allowSubagents = document.getElementById('settingAllowSubagents')?.checked !== false;
    const showTodoList = document.getElementById('settingShowTodoList')?.checked !== false;
    const browserHeadless = document.getElementById('settingBrowserHeadless')?.checked !== false;
    const browserElevated = document.getElementById('settingBrowserElevated')?.checked === true;
    const shellPreference = document.getElementById('settingShellPreference')?.value || 'powershell';

    const mergedProviders = {
      ...currentSettings.providers,
      ...(modalDraftSettings?.providers || {}),
    };
    if (Array.isArray(modalDraftSettings?.deletedProviders)) {
      for (const delId of modalDraftSettings.deletedProviders) {
        delete mergedProviders[delId];
      }
    }

    const resumePrompt = document.getElementById('settingResumePromptInput')?.value?.trim() || '';
    const webSearchProvider = document.getElementById('settingWebSearchProvider')?.value || 'keyless';
    const rawKeys = document.getElementById('settingSearchKeysInput')?.value || '';
    const parsedKeys = rawKeys
      .split(/[\n,]/)
      .map(k => k.trim())
      .filter(k => k && k !== REDACTED_SECRET);

    const searchKeys = {
      ...(currentSettings.searchKeys || {}),
      ...(modalDraftSettings?.searchKeys || {}),
    };
    if (KEYED_SEARCH_PROVIDERS.has(webSearchProvider) && editedSearchKeys.has(webSearchProvider)) {
      searchKeys[webSearchProvider] = parsedKeys;
    }

    // 1. Image Studio settings
    const prevImgGen = modalDraftSettings?.imageGen || currentSettings.imageGen || {};
    let igProvVal = document.getElementById('imgSettingProviderSelect')?.value || 'auto';
    let igCustomProviderId = null;
    if (igProvVal.startsWith('custom_') || igProvVal.startsWith('custom-')) {
      igCustomProviderId = igProvVal;
      igProvVal = 'custom';
    }
    const igAspectVal = document.getElementById('imgSettingAspectSelect')?.value || '1:1';
    const aspectDims = {
      '1:1': [1024, 1024],
      '16:9': [1792, 1024],
      '9:16': [1024, 1792],
      '4:3': [1152, 864],
      '3:4': [864, 1152],
    }[igAspectVal] || [1024, 1024];

    let igKeyVal = document.getElementById('imgSettingApiKeyInput')?.value.trim() || '';
    if (!editedImageApiKey && (prevImgGen.hasApiKey || prevImgGen.apiKey === REDACTED_SECRET)) {
      igKeyVal = REDACTED_SECRET;
    }

    const imageGen = {
      provider: igProvVal,
      ...(igCustomProviderId ? { customProviderId: igCustomProviderId } : {}),
      model: document.getElementById('imgSettingModelInput')?.value.trim() || 'agnes-image-2.5-flash',
      apiBase: document.getElementById('imgSettingBaseUrlInput')?.value.trim() || '',
      apiKey: igKeyVal,
      customHeaders: parsedHeadersMap.imgSettingCustomHeadersInput,
      aspectRatio: igAspectVal,
      width: aspectDims[0],
      height: aspectDims[1],
      format: document.getElementById('imgSettingFormatSelect')?.value || 'png',
      steps: parseNum(document.getElementById('imgSettingStepsInput')?.value, 25, { min: 1, max: 100, integer: true }),
      cfgScale: parseNum(document.getElementById('imgSettingCfgInput')?.value, 7.5, { min: 1, max: 25 }),
      sampler: document.getElementById('imgSettingSamplerSelect')?.value || 'auto',
      seed: parseNum(document.getElementById('imgSettingSeedInput')?.value, -1, { integer: true }),
      negativePrompt: document.getElementById('imgSettingNegativePromptInput')?.value.trim() || '',
    };

    // When a chat-added custom provider is chosen, persist ITS endpoint config so
    // image generation resolves the right URL/key/headers even after a reload.
    if (igCustomProviderId) {
      const cp = modalDraftSettings.providers[igCustomProviderId];
      if (cp) {
        imageGen.apiBase = cp.baseUrl || '';
        if (cp.hasApiKey && !editedImageApiKey) imageGen.apiKey = REDACTED_SECRET;
        else if (cp.apiKey && cp.apiKey !== REDACTED_SECRET) imageGen.apiKey = cp.apiKey;
        imageGen.customHeaders =
          typeof cp.customHeaders === 'object' && cp.customHeaders !== null
            ? cp.customHeaders
            : cp.customHeaders || '';
      }
    }

    // 2. Video Studio settings
    const prevVidGen = modalDraftSettings?.videoGen || currentSettings.videoGen || {};
    const vidProvVal = document.getElementById('videoSettingProviderSelect')?.value || 'auto';
    let vidKeyVal = document.getElementById('videoSettingApiKeyInput')?.value.trim() || '';
    if (!editedVideoApiKey && (prevVidGen.hasApiKey || prevVidGen.apiKey === REDACTED_SECRET)) {
      vidKeyVal = REDACTED_SECRET;
    }

    const videoGen = {
      provider: vidProvVal,
      model: document.getElementById('videoSettingModelInput')?.value.trim() || 'veo-3.0-generate-001',
      apiBase: document.getElementById('videoSettingBaseUrlInput')?.value.trim() || '',
      apiKey: vidKeyVal,
      customHeaders: parsedHeadersMap.videoSettingCustomHeadersInput,
      durationSeconds: parseNum(document.getElementById('videoSettingDurationInput')?.value, 5, {
        min: 1,
        max: 60,
        integer: true,
      }),
      resolution: document.getElementById('videoSettingResolutionSelect')?.value || '720p',
      fps: parseNum(document.getElementById('videoSettingFpsSelect')?.value, 24, { min: 1, max: 120, integer: true }),
      motionBucket: parseNum(document.getElementById('videoSettingMotionInput')?.value, 127, {
        min: 1,
        max: 255,
        integer: true,
      }),
      negativePrompt: document.getElementById('videoSettingNegativePromptInput')?.value.trim() || '',
    };

    // 3. Audio settings
    const prevAudGen = modalDraftSettings?.audioGen || currentSettings.audioGen || {};
    let audKeyVal = document.getElementById('audioSettingApiKeyInput')?.value.trim() || '';
    if (!editedAudioApiKey && (prevAudGen.hasApiKey || prevAudGen.apiKey === REDACTED_SECRET)) {
      audKeyVal = REDACTED_SECRET;
    }
    let sttKeyVal = document.getElementById('audioSettingSttApiKeyInput')?.value.trim() || '';
    if (!editedSttApiKey && (prevAudGen.hasSttApiKey || prevAudGen.sttApiKey === REDACTED_SECRET)) {
      sttKeyVal = REDACTED_SECRET;
    }

    const audioGen = {
      provider: document.getElementById('audioSettingProviderSelect')?.value || 'browser',
      model: document.getElementById('audioSettingModelInput')?.value.trim() || 'tts-1',
      apiBase: document.getElementById('audioSettingBaseUrlInput')?.value.trim() || '',
      apiKey: audKeyVal,
      customHeaders: parsedHeadersMap.audioSettingCustomHeadersInput,
      voice: document.getElementById('audioSettingVoiceInput')?.value.trim() || 'alloy',
      format: document.getElementById('audioSettingFormatSelect')?.value || 'mp3',
      speed: parseNum(document.getElementById('audioSettingSpeedInput')?.value, 1.0, { min: 0.5, max: 2.0 }),
      sttProvider: document.getElementById('audioSettingSttProviderSelect')?.value || 'browser',
      sttModel: document.getElementById('audioSettingSttModelInput')?.value.trim() || 'whisper-1',
      sttApiBase: document.getElementById('audioSettingSttBaseUrlInput')?.value.trim() || '',
      sttApiKey: sttKeyVal,
    };

    // 4. Adaptive Media Routing
    const autoHeal = document.getElementById('settingAutoHealImageErrors')?.checked !== false;
    const autoDetect = document.getElementById('settingAutoDetectPromptIntent')?.checked !== false;
    const adaptiveFb = document.getElementById('settingAdaptiveFallback')?.checked !== false;
    const localPrivacyLock = document.getElementById('settingLocalPrivacyLock')?.checked === true;

    const adaptiveMediaRouting = {
      enabled: true,
      autoHealImageModelErrors: autoHeal,
      autoHealImageErrors: autoHeal,
      autoDetectPromptIntent: autoDetect,
      adaptiveFallback: adaptiveFb,
      localPrivacyLock,
      fallbackProvider: document.getElementById('settingFallbackProviderSelect')?.value || 'harness',
      requestTimeoutSeconds: parseNum(document.getElementById('settingRequestTimeoutInput')?.value, 120, {
        min: 5,
        max: 3600,
        integer: true,
      }),
      maxRetries: parseNum(document.getElementById('settingMaxRetriesInput')?.value, 2, {
        min: 0,
        max: 10,
        integer: true,
      }),
      autoTruncateLargeOutput: document.getElementById('settingAutoTruncateOutputCheck')?.checked !== false,
      fastRouterModel: document.getElementById('settingFastRouterModelInput')?.value.trim() || '',
      visionModel: document.getElementById('settingVisionModelInput')?.value.trim() || '',
      embeddingModel: document.getElementById('settingEmbeddingModelInput')?.value.trim() || '',
      defaultImageProvider: igProvVal,
      defaultVideoProvider: vidProvVal,
    };

    // 5. Global model defaults & run limits
    const thinkingLevel = document.getElementById('settingThinkingLevelSelect')?.value || 'medium';
    const globalModelDefaults = {
      contextWindow: parseNum(document.getElementById('settingGlobalContextWindowInput')?.value, 128000, {
        min: 1024,
        max: 2000000,
        integer: true,
      }),
      autoCompactThreshold: parseNum(document.getElementById('settingAutoCompactThresholdInput')?.value, 80, {
        min: 50,
        max: 95,
        integer: true,
      }),
      thinkingLevel,
      customInstructions: document.getElementById('settingGlobalCustomInstructionsInput')?.value.trim() || '',
    };

    const maxRunIterations = parseNum(document.getElementById('settingMaxRunIterationsInput')?.value, 60, {
      min: 1,
      max: 200,
      integer: true,
    });
    const runTimeoutSec = parseNum(document.getElementById('settingRunTimeoutSecondsInput')?.value, 0, {
      min: 0,
      max: 3600,
      integer: true,
    });
    const runTimeoutMs = runTimeoutSec * 1000;

    const prevBrowserHeadless = currentSettings.browserHeadless !== false;

    const cavemanMode = document.getElementById('settingCavemanModeSelect')?.value || 'off';
    const chatLayout = {
      spacing: document.getElementById('settingChatSpacingSelect')?.value || 'default',
      lineSpacing: parseNum(document.getElementById('settingChatLineSpacingInput')?.value, 1.5, { min: 1.2, max: 2.0 }),
      sideMargin: parseNum(document.getElementById('settingChatSideMarginInput')?.value, 16, { min: 4, max: 48, integer: true }),
    };
    const progressBarStyle = document.getElementById('settingProgressBarStyleSelect')?.value || 'squiggly';

    const updated = {
      ...currentSettings,
      activeProvider: provId,
      activeModel: model,
      permissionMode,
      maxRunIterations,
      runTimeoutMs,
      thinkingLevel,
      cavemanMode,
      chatLayout,
      progressBarStyle,
      shellPreference,
      browserHeadless,
      browserElevated,
      autoUpdateEnabled: autoUpdate,
      autoContinueQuestions,
      allowSubagents,
      showTodoList,
      resumePrompt,
      webSearchProvider,
      searchKeys,
      imageGen,
      videoGen,
      audioGen,
      adaptiveMediaRouting,
      globalModelDefaults,
      conversationType: window.ConvTypeManager
        ? window.ConvTypeManager.getCurrentConversationType()
        : currentSettings.conversationType || 'auto',
      providers: mergedProviders,
      deletedProviders: modalDraftSettings?.deletedProviders || [],
    };

    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updated),
    });
    if (!res.ok) {
      let apiError = `HTTP ${res.status}`;
      try {
        const e = await res.json();
        if (e && e.error) apiError = e.error;
      } catch {}
      throw new Error(apiError);
    }
    currentSettings = await res.json();

    // Sync live dedicated browser mode if headless setting changed
    if (browserHeadless !== prevBrowserHeadless) {
      fetch('/api/browser/mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ headless: browserHeadless }),
      })
        .then(() => typeof refreshNativeEdgeToggle === 'function' && refreshNativeEdgeToggle())
        .catch(() => {});
    }

    applySettingsToUI();
    closeSettingsModal();
    showToast('Settings saved successfully', 'success');
  } catch (err) {
    console.error('[settings] save failed:', err);
    showToast(`Failed to save settings: ${err?.message || err}`, 'error');
  } finally {
    isSavingSettings = false;
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Settings';
    }
  }
}

function toggleAgentMode() {
  const curUpper = String(currentSettings.agentMode || 'CODE').toUpperCase();
  const newMode = curUpper === 'PLAN' || curUpper === 'ARCHITECT' ? 'ACT' : 'PLAN';
  currentSettings.agentMode = newMode;
  document.getElementById('agentModeText').textContent = newMode;

  const modeLabel = document.getElementById('composerModeLabel');
  const modeBtn = document.getElementById('composerModeToggleBtn');
  if (modeLabel && modeBtn) {
    const isPlan = newMode === 'PLAN';
    modeLabel.textContent = isPlan ? 'PLAN MODE' : 'ACT MODE';
    modeBtn.classList.toggle('plan-mode', isPlan);
  }

  fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ agentMode: newMode }),
  });
}

function cyclePermissionMode() {
  const modes = ['FULL_AUTO', 'CONFIRM_RISKY', 'CONFIRM_ALL', 'FULL_ACCESS'];
  const curIdx = modes.indexOf(currentSettings.permissionMode || 'FULL_AUTO');
  const nextMode = modes[(curIdx + 1) % modes.length];
  currentSettings.permissionMode = nextMode;
  document.getElementById('permissionModeText').textContent = formatPermissionLabel(nextMode);
  fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ permissionMode: nextMode }),
  });
}

// Project & Workspace Manager
let currentExplorerPath = 'D:\\';
let selectedExplorerFolder = null;

function setupWorkspaceModal() {
  const modal = document.getElementById('projectModal');
  const closeBtn = document.getElementById('closeProjectModalBtn');
  const cancelBtn = document.getElementById('cancelProjectModalBtn');
  const btnCreate = document.getElementById('btnCreateProject');
  const btnSelectFolder = document.getElementById('btnSelectExplorerFolder');
  const btnUp = document.getElementById('btnExplorerUp');
  const btnRefresh = document.getElementById('btnExplorerRefresh');
  const btnNewFolder = document.getElementById('btnExplorerNewFolder');
  const btnNative = document.getElementById('btnNativePicker');
  const btnGitClone = document.getElementById('btnGitClone');
  const cloneUrlInput = document.getElementById('gitCloneUrlInput');
  const cloneDestInput = document.getElementById('gitCloneDestInput');
  const btnBrowseCloneDest = document.getElementById('btnBrowseCloneDest');
  const btnBrowseCreateDest = document.getElementById('btnBrowseCreateDest');

  closeBtn.addEventListener('click', closeProjectModal);
  cancelBtn.addEventListener('click', closeProjectModal);

  // Subtab switcher
  const subtabs = modal.querySelectorAll('.ws-subtab');
  subtabs.forEach(tab => {
    tab.addEventListener('click', () => {
      subtabs.forEach(t => t.classList.remove('active'));
      modal.querySelectorAll('.wstab-content').forEach(c => c.classList.add('hidden'));
      tab.classList.add('active');
      const target = document.getElementById(`wstab-${tab.dataset.wstab}`);
      if (target) target.classList.remove('hidden');

      if (tab.dataset.wstab === 'explorer') {
        loadExplorerDirs(currentSettings.currentWorkspace || currentExplorerPath);
      } else if (tab.dataset.wstab === 'recent') {
        loadRecentWorkspaces();
      }
    });
  });

  // Explorer View Handlers
  if (btnUp)
    btnUp.addEventListener('click', () => {
      if (currentExplorerPath) {
        const parent = currentExplorerPath.split(/[\\/]/).slice(0, -1).join('\\');
        loadExplorerDirs(parent || currentExplorerPath);
      }
    });

  if (btnRefresh)
    btnRefresh.addEventListener('click', () => {
      loadExplorerDirs(currentExplorerPath);
    });

  if (btnNewFolder) btnNewFolder.addEventListener('click', handleExplorerNewFolder);

  if (btnNative) btnNative.addEventListener('click', handleNativeFolderPicker);

  if (btnSelectFolder)
    btnSelectFolder.addEventListener('click', () => {
      const target = selectedExplorerFolder || currentExplorerPath;
      if (target) switchWorkspaceTo(target);
    });

  // Browse buttons in other tabs
  if (btnBrowseCloneDest)
    btnBrowseCloneDest.addEventListener('click', async () => {
      const picked = await openNativeOrExplorerPicker();
      if (picked) cloneDestInput.value = picked;
    });

  if (btnBrowseCreateDest)
    btnBrowseCreateDest.addEventListener('click', async () => {
      const picked = await openNativeOrExplorerPicker();
      if (picked) document.getElementById('newProjectPathInput').value = picked;
    });

  // GitHub Clone URL auto-fill destination
  if (cloneUrlInput) {
    cloneUrlInput.addEventListener('input', () => {
      const url = cloneUrlInput.value.trim();
      if (url && !cloneDestInput.value) {
        const repoName =
          url
            .split('/')
            .pop()
            .replace(/\.git$/i, '') || 'my-project';
        const parentDir = currentSettings.currentWorkspace
          ? currentSettings.currentWorkspace.split(/[\\/]/).slice(0, -1).join('\\')
          : 'D:\\Projects';
        cloneDestInput.value = `${parentDir}\\${repoName}`;
      }
    });
  }

  if (btnGitClone) btnGitClone.addEventListener('click', handleGitClone);

  // Action handlers for Create
  btnCreate.addEventListener('click', handleCreateProject);
}

function openProjectModal(activeSubtab = 'explorer') {
  const modal = document.getElementById('projectModal');
  modal.classList.remove('hidden');
  updateWorkingFolderIndicators(currentSettings.currentWorkspace);

  // Activate chosen subtab
  const tabBtn = modal.querySelector(`.ws-subtab[data-wstab="${activeSubtab}"]`);
  if (tabBtn) tabBtn.click();
}

function closeProjectModal() {
  document.getElementById('projectModal').classList.add('hidden');
}
if (window.ModalManager) {
  window.ModalManager.registerModal('projectModal', closeProjectModal);
}
