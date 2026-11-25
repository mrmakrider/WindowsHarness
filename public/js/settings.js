let modalDraftSettings = null;
let currentModalProviderId = null;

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

function isCustomProvider(provId) {
  if (!provId) return false;
  if (provId === 'custom' || provId.startsWith('custom_') || provId.startsWith('custom-')) return true;
  const prov = (modalDraftSettings?.providers || currentSettings.providers)?.[provId];
  if (prov) {
    if (prov.isCustom) return true;
    const builtinIds = [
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
    ];
    if (prov.type === 'OPENAI_COMPAT' && !builtinIds.includes(provId)) return true;
  }
  return false;
}

function getCatalogButtonText(provId) {
  if (provId === 'harness' || provId === 'kilo') {
    return '⚡ Fetch Live Catalog';
  }
  return '⚡ Refresh Models';
}

function renderProviderSelectOptions(selectedProvId) {
  const optgroup = document.getElementById('settingCustomOptgroup');
  if (!optgroup) return;
  const providers = modalDraftSettings?.providers || currentSettings.providers || {};
  const customEntries = Object.entries(providers).filter(([id, p]) => isCustomProvider(id) || id === 'custom');

  if (customEntries.length === 0) {
    customEntries.push(['custom', { name: 'Custom OpenAI-Compatible Provider', isCustom: true }]);
  }

  optgroup.innerHTML = '';
  customEntries.forEach(([id, p]) => {
    const opt = document.createElement('option');
    opt.value = id;
    const displayName = p.name ? `⚙️ ${p.name}` : `⚙️ Custom Provider (${id})`;
    opt.textContent = displayName;
    if (id === selectedProvId) opt.selected = true;
    optgroup.appendChild(opt);
  });

  const select = document.getElementById('settingProviderSelect');
  if (select && selectedProvId) {
    select.value = selectedProvId;
  }
}

function updateActiveEngineBanner(tabKey) {
  if (tabKey === 'chat') {
    const textEl = document.getElementById('chatActiveEngineText');
    const tagEl = document.getElementById('chatActiveEngineTag');
    const dotEl = document.getElementById('chatActiveEngineDot');
    if (!textEl || !tagEl) return;

    const provId =
      document.getElementById('settingProviderSelect')?.value || modalDraftSettings?.activeProvider || 'harness';
    const model = document.getElementById('settingModelInput')?.value?.trim() || 'default';
    const custom = isCustomProvider(provId);
    const prov = (modalDraftSettings?.providers || currentSettings.providers)?.[provId];
    const provName = prov?.name || (custom ? `Custom (${provId})` : provId.toUpperCase());

    textEl.innerHTML = `Active Engine: <strong>${escapeHtml(provName)}</strong> · <span class="active-model-name">${escapeHtml(model)}</span>`;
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
    const custom = prov === 'custom' || prov === 'openai-compat';

    const provMap = {
      auto: '✨ Auto Adaptive (MAI / Agnes)',
      pollinations: 'Pollinations AI (100% Free)',
      gemini: 'Google Imagen',
      mai: 'Microsoft MAI Image (Web)',
      ezmaker: 'EzMaker AI Image (Web)',
      cloudflare: 'Cloudflare Workers AI',
      huggingface: 'Hugging Face',
      custom: 'Custom / Local Image Endpoint',
      'openai-compat': 'OpenAI-Compatible Gateway',
    };
    const provName = provMap[prov] || prov;

    textEl.innerHTML = `Active Engine: <strong>${escapeHtml(provName)}</strong> · <span class="active-model-name">${escapeHtml(model)}</span>`;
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
      replicate: 'Replicate Video',
      custom: 'Custom Video Endpoint',
    };
    const provName = provMap[prov] || prov;

    textEl.innerHTML = `Active Engine: <strong>${escapeHtml(provName)}</strong> · <span class="active-model-name">${escapeHtml(model)}</span>`;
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
    const provName = provMap[prov] || prov;

    textEl.innerHTML = `Active Engine: <strong>${escapeHtml(provName)}</strong> · <span class="active-model-name">${escapeHtml(model)}</span>`;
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

function setEngineMode(tabKey, mode, preserveProvider) {
  if (tabKey === 'chat') {
    const btnPreset = document.getElementById('btnChatModePreset');
    const btnCustom = document.getElementById('btnChatModeCustom');
    if (btnPreset) btnPreset.classList.toggle('active', mode === 'preset');
    if (btnCustom) btnCustom.classList.toggle('active', mode === 'custom');

    const provSelect = document.getElementById('settingProviderSelect');
    if (provSelect) {
      const customOpt = document.getElementById('settingCustomOptgroup');
      if (customOpt) customOpt.style.display = mode === 'custom' ? '' : 'none';

      const optgroups = provSelect.querySelectorAll('optgroup:not(#settingCustomOptgroup)');
      optgroups.forEach(og => {
        og.style.display = mode === 'preset' ? '' : 'none';
      });

      const currentVal = provSelect.value;
      const isCurCustom = isCustomProvider(currentVal);

      if (mode === 'preset' && isCurCustom && !preserveProvider) {
        provSelect.value = 'harness';
        currentModalProviderId = 'harness';
        updateProviderFormFields('harness');
      } else if (mode === 'custom' && !isCurCustom && !preserveProvider) {
        provSelect.value = 'custom';
        currentModalProviderId = 'custom';
        updateProviderFormFields('custom');
      }
    }
    updateActiveEngineBanner('chat');
  } else if (tabKey === 'image') {
    const btnPreset = document.getElementById('btnImageModePreset');
    const btnCustom = document.getElementById('btnImageModeCustom');
    if (btnPreset) btnPreset.classList.toggle('active', mode === 'preset');
    if (btnCustom) btnCustom.classList.toggle('active', mode === 'custom');

    const imgSelect = document.getElementById('imgSettingProviderSelect');
    if (imgSelect) {
      Array.from(imgSelect.options).forEach(opt => {
        const isCustomOpt = opt.value === 'custom' || opt.value === 'openai-compat';
        if (mode === 'preset') {
          opt.hidden = isCustomOpt;
          opt.style.display = isCustomOpt ? 'none' : '';
        } else {
          opt.hidden = !isCustomOpt;
          opt.style.display = !isCustomOpt ? 'none' : '';
        }
      });

      const curVal = imgSelect.value;
      const isCurCustom = curVal === 'custom' || curVal === 'openai-compat';

      if (mode === 'preset' && isCurCustom && !preserveProvider) {
        imgSelect.value = 'auto';
        if (typeof refreshImgModels === 'function') refreshImgModels('imgSettingDatalist', null, 'auto');
      } else if (mode === 'custom' && !isCurCustom && !preserveProvider) {
        imgSelect.value = 'custom';
        if (typeof refreshImgModels === 'function') refreshImgModels('imgSettingDatalist', null, 'custom');
      }
    }

    document.querySelectorAll('.img-custom-field').forEach(el => {
      el.classList.toggle('hidden', mode === 'preset');
    });

    updateActiveEngineBanner('image');
  } else if (tabKey === 'video') {
    const btnPreset = document.getElementById('btnVideoModePreset');
    const btnCustom = document.getElementById('btnVideoModeCustom');
    if (btnPreset) btnPreset.classList.toggle('active', mode === 'preset');
    if (btnCustom) btnCustom.classList.toggle('active', mode === 'custom');

    const vidSelect = document.getElementById('videoSettingProviderSelect');
    if (vidSelect) {
      Array.from(vidSelect.options).forEach(opt => {
        const isCustomOpt = opt.value === 'custom';
        if (mode === 'preset') {
          opt.hidden = isCustomOpt;
          opt.style.display = isCustomOpt ? 'none' : '';
        } else {
          opt.hidden = !isCustomOpt;
          opt.style.display = !isCustomOpt ? 'none' : '';
        }
      });

      const curVal = vidSelect.value;
      const isCurCustom = curVal === 'custom';

      if (mode === 'preset' && isCurCustom && !preserveProvider) {
        vidSelect.value = 'auto';
        if (typeof refreshVideoModels === 'function') refreshVideoModels('auto');
      } else if (mode === 'custom' && !isCurCustom && !preserveProvider) {
        vidSelect.value = 'custom';
        if (typeof refreshVideoModels === 'function') refreshVideoModels('custom');
      }
    }

    document.querySelectorAll('.video-custom-field').forEach(el => {
      el.classList.toggle('hidden', mode === 'preset');
    });

    updateActiveEngineBanner('video');
  } else if (tabKey === 'audio') {
    const btnPreset = document.getElementById('btnAudioModePreset');
    const btnCustom = document.getElementById('btnAudioModeCustom');
    if (btnPreset) btnPreset.classList.toggle('active', mode === 'preset');
    if (btnCustom) btnCustom.classList.toggle('active', mode === 'custom');

    const audSelect = document.getElementById('audioSettingProviderSelect');
    if (audSelect) {
      Array.from(audSelect.options).forEach(opt => {
        const isCustomOpt = opt.value === 'custom';
        if (mode === 'preset') {
          opt.hidden = isCustomOpt;
          opt.style.display = isCustomOpt ? 'none' : '';
        } else {
          opt.hidden = !isCustomOpt;
          opt.style.display = !isCustomOpt ? 'none' : '';
        }
      });

      const curVal = audSelect.value;
      const isCurCustom = curVal === 'custom';

      if (mode === 'preset' && isCurCustom && !preserveProvider) {
        audSelect.value = 'browser';
        if (typeof refreshAudioModels === 'function') refreshAudioModels('browser');
      } else if (mode === 'custom' && !isCurCustom && !preserveProvider) {
        audSelect.value = 'custom';
        if (typeof refreshAudioModels === 'function') refreshAudioModels('custom');
      }
    }

    document.querySelectorAll('.audio-custom-field').forEach(el => {
      el.classList.toggle('hidden', mode === 'preset');
    });

    updateActiveEngineBanner('audio');
  }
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
    } catch (e) {
      customHeaders = headersRaw;
    }
  }

  // Custom model parameters
  const contextWindow = parseInt(document.getElementById('settingContextWindowInput')?.value, 10) || 128000;
  const maxTokens = parseInt(document.getElementById('settingMaxTokensInput')?.value, 10) || 4096;
  const temperature = parseFloat(document.getElementById('settingTemperatureInput')?.value) || 0.2;
  const topP = parseFloat(document.getElementById('settingTopPInput')?.value) || 0.95;
  const supportsTools = document.getElementById('settingSupportsToolsCheck')?.checked !== false;
  const stream = document.getElementById('settingStreamCheck')?.checked !== false;
  const systemPrompt = document.getElementById('settingProviderSystemPromptInput')?.value?.trim() || '';

  prov.contextWindow = contextWindow;
  prov.maxTokens = maxTokens;
  prov.temperature = temperature;
  prov.topP = topP;
  prov.supportsTools = supportsTools;
  prov.stream = stream;
  prov.systemPrompt = systemPrompt;

  // Only overwrite the stored secret when the user actually edited the field.
  // Otherwise leave the redaction placeholder intact so the server keeps the
  // saved key (and an empty untouched field can't silently erase it).
  if (editedApiKeys.has(provId)) {
    prov.apiKey = apiKey;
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

    // Preserve discovered models from preset select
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

function setupSettingsModal() {
  if (window.ModalManager) {
    window.ModalManager.registerModal('settingsModal', closeSettingsModal);
  }
  const settingsForm = document.getElementById('settingsForm');
  if (settingsForm) {
    settingsForm.addEventListener('submit', e => {
      e.preventDefault();
      return false;
    });
  }
  const openBtn = document.getElementById('openSettingsBtn');
  if (openBtn) openBtn.onclick = openSettingsModal;
  const closeBtn = document.getElementById('closeSettingsBtn');
  if (closeBtn) closeBtn.onclick = closeSettingsModal;
  const cancelBtn = document.getElementById('cancelSettingsBtn');
  if (cancelBtn) cancelBtn.onclick = closeSettingsModal;
  const saveBtn = document.getElementById('saveSettingsBtn');
  if (saveBtn) saveBtn.onclick = saveSettings;

  // Tab switching in Settings Modal
  const settingsTabList = document.getElementById('settingsTabList');
  if (settingsTabList) {
    const tabs = settingsTabList.querySelectorAll('.ws-subtab');
    tabs.forEach(tab => {
      tab.onclick = () => {
        tabs.forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        const tabKey = tab.dataset.tab;
        const panes = {
          chat: 'settingsPaneChat',
          image: 'settingsPaneImage',
          video: 'settingsPaneVideo',
          audio: 'settingsPaneAudio',
          adaptive: 'settingsPaneAdaptive',
          general: 'settingsPaneGeneral',
        };
        document.querySelectorAll('.settings-tab-pane').forEach(p => p.classList.remove('active'));
        const targetId = panes[tabKey] || 'settingsPaneChat';
        const targetPane = document.getElementById(targetId);
        if (targetPane) targetPane.classList.add('active');

        // Dynamically refresh models for the activated tab
        if (tabKey === 'image') {
          if (typeof refreshImgModels === 'function') refreshImgModels('imgSettingDatalist');
        } else if (tabKey === 'video') {
          if (typeof refreshVideoModels === 'function') refreshVideoModels();
        } else if (tabKey === 'audio') {
          if (typeof refreshAudioModels === 'function') refreshAudioModels();
        } else if (tabKey === 'chat') {
          const presetSelect = document.getElementById('settingModelPresetSelect');
          if (presetSelect && (!presetSelect.options.length || presetSelect.options.length <= 1)) {
            const provId = document.getElementById('settingProviderSelect')?.value;
            if (provId) updateProviderFields(provId);
          }
        }
      };
    });
  }

  // ---- Settings search (searchable by name across all panes) ----
  const settingsSearchInput = document.getElementById('settingsSearchInput');
  const settingsSearchClear = document.getElementById('settingsSearchClear');

  function settingsSearchFilter(rawQuery) {
    const q = (rawQuery || '').trim().toLowerCase();
    const panes = document.querySelectorAll('.settings-tab-pane');
    const tabBtns = document.querySelectorAll('#settingsTabList .ws-subtab');

    if (!q) {
      // Reset: show all panes/sections, restore default active tab
      panes.forEach(p => p.classList.remove('active'));
      const chatPane = document.getElementById('settingsPaneChat');
      if (chatPane) chatPane.classList.add('active');
      tabBtns.forEach(t => t.classList.remove('active'));
      const chatTab = document.querySelector('#settingsTabList .ws-subtab[data-tab="chat"]');
      if (chatTab) chatTab.classList.add('active');
      document.querySelectorAll('.settings-section-card').forEach(card => {
        card.classList.remove('search-hidden');
      });
      document.querySelectorAll('.settings-tab-pane .form-group').forEach(grp => {
        grp.classList.remove('search-hidden');
      });
      document.querySelectorAll('.settings-tab-pane').forEach(p => {
        p.classList.remove('search-has-matches');
        p.classList.remove('search-pane-hidden');
      });
      if (settingsSearchClear) settingsSearchClear.classList.add('hidden');
      return;
    }

    const paneKeyOrder = ['chat', 'image', 'video', 'audio', 'adaptive', 'general'];
    const paneIds = {
      chat: 'settingsPaneChat',
      image: 'settingsPaneImage',
      video: 'settingsPaneVideo',
      audio: 'settingsPaneAudio',
      adaptive: 'settingsPaneAdaptive',
      general: 'settingsPaneGeneral',
    };
    let firstMatchPane = null;

    // For each pane, decide which section cards match on the query.
    paneKeyOrder.forEach(key => {
      const pane = document.getElementById(paneIds[key]);
      if (!pane) return;
      const cards = pane.querySelectorAll('.settings-section-card, .form-group');
      let paneMatch = false;
      cards.forEach(card => {
        const labelEl = card.querySelector('label, .settings-section-title, h4, h5, legend');
        const text = (card.textContent || '').toLowerCase();
        const label = labelEl ? (labelEl.textContent || '').toLowerCase() : '';
        // Match if the label OR any text within the card contains the query.
        const hit = label.includes(q) || text.includes(q);
        card.classList.toggle('search-hidden', !hit);
        if (hit) {
          paneMatch = true;
          if (!firstMatchPane) firstMatchPane = key;
        }
      });

      pane.classList.toggle('search-has-matches', paneMatch);
      // Hide panes with no matches entirely while searching.
      pane.classList.toggle('search-pane-hidden', !paneMatch);
    });

    // Switch to the first pane that contains a match (unless already active).
    if (firstMatchPane) {
      const targetId = paneIds[firstMatchPane];
      panes.forEach(p => p.classList.remove('active'));
      const target = document.getElementById(targetId);
      if (target) target.classList.add('active');
      tabBtns.forEach(t => t.classList.remove('active'));
      const tb = document.querySelector(`#settingsTabList .ws-subtab[data-tab="${firstMatchPane}"]`);
      if (tb) tb.classList.add('active');
    } else {
      // No matches anywhere: show a "no results" state.
      const emptyMsg = document.getElementById('settingsSearchEmpty');
      if (emptyMsg) emptyMsg.classList.remove('hidden');
      panes.forEach(p => p.classList.add('search-pane-hidden'));
    }

    document.querySelectorAll('.settings-tab-pane .search-has-matches').forEach(p => {
      p.style.display = '';
    });

    if (settingsSearchClear) settingsSearchClear.classList.remove('hidden');
  }

  if (settingsSearchInput) {
    settingsSearchInput.addEventListener('input', () => settingsSearchFilter(settingsSearchInput.value));
  }
  if (settingsSearchClear) {
    settingsSearchClear.addEventListener('click', () => {
      if (settingsSearchInput) {
        settingsSearchInput.value = '';
        settingsSearchFilter('');
      }
      if (settingsSearchInput) settingsSearchInput.focus();
    });
  }
  if (settingsSearchInput) {
    settingsSearchInput.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        settingsSearchInput.value = '';
        settingsSearchFilter('');
        settingsSearchInput.blur();
      }
    });
  }

  // Media API Key input listeners to track edits
  const imgKeyInput = document.getElementById('imgSettingApiKeyInput');
  if (imgKeyInput) {
    imgKeyInput.addEventListener('input', () => {
      editedImageApiKey = true;
    });
  }
  const vidKeyInput = document.getElementById('videoSettingApiKeyInput');
  if (vidKeyInput) {
    vidKeyInput.addEventListener('input', () => {
      editedVideoApiKey = true;
    });
  }
  const audKeyInput = document.getElementById('audioSettingApiKeyInput');
  if (audKeyInput) {
    audKeyInput.addEventListener('input', () => {
      editedAudioApiKey = true;
    });
  }
  const sttKeyInput = document.getElementById('audioSettingSttApiKeyInput');
  if (sttKeyInput) {
    sttKeyInput.addEventListener('input', () => {
      editedSttApiKey = true;
    });
  }

  // Live Slider Badge Synchronization
  const tempInput = document.getElementById('settingTemperatureInput');
  const tempBadge = document.getElementById('settingTemperatureBadge');
  if (tempInput && tempBadge) {
    tempInput.oninput = e => {
      tempBadge.textContent = e.target.value;
    };
  }

  const speedInput = document.getElementById('audioSettingSpeedInput');
  const speedBadge = document.getElementById('audioSettingSpeedBadge');
  if (speedInput && speedBadge) {
    speedInput.oninput = e => {
      speedBadge.textContent = `${parseFloat(e.target.value).toFixed(2)}x`;
    };
  }

  const threshInput = document.getElementById('settingAutoCompactThresholdInput');
  const threshBadge = document.getElementById('settingAutoCompactThresholdBadge');
  if (threshInput && threshBadge) {
    threshInput.oninput = e => {
      threshBadge.textContent = `${e.target.value}%`;
    };
  }

  // Add Custom Provider Button
  const addBtn = document.getElementById('btnAddCustomProvider');
  if (addBtn) {
    addBtn.onclick = async () => {
      // 1. Flush active provider form values so nothing is lost!
      flushModalFormToCurrentProvider(currentModalProviderId);

      // 2. Determine default name
      const customCount = Object.keys(modalDraftSettings?.providers || {}).filter(k => isCustomProvider(k)).length;
      const defaultName = `Custom Provider ${customCount + 1}`;
      const name = await showPrompt('Enter a display name for the new custom provider:', {
        title: 'New Custom Provider',
        defaultValue: defaultName,
      });
      if (name === null) return; // User cancelled
      const finalName = name.trim() || defaultName;

      // 3. Generate unique provider id
      const newId = 'custom_' + Date.now();

      // 4. Register new provider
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

      // 5. Update UI
      currentModalProviderId = newId;
      renderProviderSelectOptions(newId);
      updateProviderFormFields(newId);

      const fetchBtn = document.getElementById('btnFetchFreeCatalog');
      if (fetchBtn) fetchBtn.textContent = getCatalogButtonText(newId);

      // 6. Focus base URL input
      const baseUrlInput = document.getElementById('settingBaseUrlInput');
      if (baseUrlInput) baseUrlInput.focus();
    };
  }

  // Delete Custom Provider Button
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
      renderProviderSelectOptions(nextProvId);
      document.getElementById('settingProviderSelect').value = nextProvId;
      updateProviderFormFields(nextProvId);

      const fetchBtn = document.getElementById('btnFetchFreeCatalog');
      if (fetchBtn) {
        fetchBtn.textContent = getCatalogButtonText(nextProvId);
      }
    };
  }

  // Provider display name input live sync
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
        if (opt) {
          opt.textContent = `⚙️ ${val}`;
        }
      }
    });
  }

  // Dedicated Mode Switchers
  const btnChatPreset = document.getElementById('btnChatModePreset');
  const btnChatCustom = document.getElementById('btnChatModeCustom');
  if (btnChatPreset) btnChatPreset.onclick = () => setEngineMode('chat', 'preset', false);
  if (btnChatCustom) btnChatCustom.onclick = () => setEngineMode('chat', 'custom', false);

  const btnImgPreset = document.getElementById('btnImageModePreset');
  const btnImgCustom = document.getElementById('btnImageModeCustom');
  if (btnImgPreset) btnImgPreset.onclick = () => setEngineMode('image', 'preset', false);
  if (btnImgCustom) btnImgCustom.onclick = () => setEngineMode('image', 'custom', false);

  const btnVidPreset = document.getElementById('btnVideoModePreset');
  const btnVidCustom = document.getElementById('btnVideoModeCustom');
  if (btnVidPreset) btnVidPreset.onclick = () => setEngineMode('video', 'preset', false);
  if (btnVidCustom) btnVidCustom.onclick = () => setEngineMode('video', 'custom', false);

  const btnAudPreset = document.getElementById('btnAudioModePreset');
  const btnAudCustom = document.getElementById('btnAudioModeCustom');
  if (btnAudPreset) btnAudPreset.onclick = () => setEngineMode('audio', 'preset', false);
  if (btnAudCustom) btnAudCustom.onclick = () => setEngineMode('audio', 'custom', false);

  const imgProvSelect = document.getElementById('imgSettingProviderSelect');
  if (imgProvSelect) {
    imgProvSelect.addEventListener('change', () => {
      const isCustom = imgProvSelect.value === 'custom' || imgProvSelect.value === 'openai-compat';
      const btnP = document.getElementById('btnImageModePreset');
      const btnC = document.getElementById('btnImageModeCustom');
      if (btnP && btnC) {
        btnP.classList.toggle('active', !isCustom);
        btnC.classList.toggle('active', isCustom);
      }
      document.querySelectorAll('.img-custom-field').forEach(el => el.classList.toggle('hidden', !isCustom));
      updateActiveEngineBanner('image');
    });
  }

  const vidProvSelect = document.getElementById('videoSettingProviderSelect');
  if (vidProvSelect) {
    vidProvSelect.addEventListener('change', () => {
      const isCustom = vidProvSelect.value === 'custom';
      const btnP = document.getElementById('btnVideoModePreset');
      const btnC = document.getElementById('btnVideoModeCustom');
      if (btnP && btnC) {
        btnP.classList.toggle('active', !isCustom);
        btnC.classList.toggle('active', isCustom);
      }
      document.querySelectorAll('.video-custom-field').forEach(el => el.classList.toggle('hidden', !isCustom));
      updateActiveEngineBanner('video');
    });
  }

  const audProvSelect = document.getElementById('audioSettingProviderSelect');
  if (audProvSelect) {
    audProvSelect.addEventListener('change', () => {
      const isCustom = audProvSelect.value === 'custom';
      const btnP = document.getElementById('btnAudioModePreset');
      const btnC = document.getElementById('btnAudioModeCustom');
      if (btnP && btnC) {
        btnP.classList.toggle('active', !isCustom);
        btnC.classList.toggle('active', isCustom);
      }
      document.querySelectorAll('.audio-custom-field').forEach(el => el.classList.toggle('hidden', !isCustom));
      updateActiveEngineBanner('audio');
      if (typeof refreshAudioModels === 'function') {
        refreshAudioModels();
      }
    });
  }

  const sttProvSelect = document.getElementById('audioSettingSttProviderSelect');
  if (sttProvSelect) {
    sttProvSelect.addEventListener('change', () => {
      updateSttFields();
      if (typeof refreshAudioModels === 'function') {
        refreshAudioModels();
      }
    });
  }

  const modelInputIds = [
    'settingModelInput',
    'imgSettingModelInput',
    'videoSettingModelInput',
    'audioSettingModelInput',
  ];
  modelInputIds.forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      const tabMap = {
        settingModelInput: 'chat',
        imgSettingModelInput: 'image',
        videoSettingModelInput: 'video',
        audioSettingModelInput: 'audio',
      };
      el.addEventListener('input', () => updateActiveEngineBanner(tabMap[id]));
    }
  });

  const imgPresetSelect = document.getElementById('imgSettingModelPresetSelect');
  if (imgPresetSelect) {
    imgPresetSelect.onchange = e => {
      if (e.target.value && !e.target.value.startsWith('--')) {
        document.getElementById('imgSettingModelInput').value = e.target.value;
        updateActiveEngineBanner('image');
      }
    };
  }

  const videoPresetSelect = document.getElementById('videoSettingModelPresetSelect');
  if (videoPresetSelect) {
    videoPresetSelect.onchange = e => {
      if (e.target.value && !e.target.value.startsWith('--')) {
        document.getElementById('videoSettingModelInput').value = e.target.value;
        updateActiveEngineBanner('video');
      }
    };
  }

  const audioPresetSelect = document.getElementById('audioSettingModelPresetSelect');
  if (audioPresetSelect) {
    audioPresetSelect.onchange = e => {
      if (e.target.value && !e.target.value.startsWith('--')) {
        document.getElementById('audioSettingModelInput').value = e.target.value;
        updateActiveEngineBanner('audio');
      }
    };
  }

  const audioSttPresetSelect = document.getElementById('audioSettingSttModelPresetSelect');
  if (audioSttPresetSelect) {
    audioSttPresetSelect.onchange = e => {
      if (e.target.value && !e.target.value.startsWith('--')) {
        document.getElementById('audioSettingSttModelInput').value = e.target.value;
      }
    };
  }

  // Quick preset chips listeners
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

  document.getElementById('settingProviderSelect').onchange = e => {
    const newProvId = e.target.value;
    // Flush current provider form inputs so nothing is lost!
    flushModalFormToCurrentProvider(currentModalProviderId);

    currentModalProviderId = newProvId;
    updateProviderFormFields(newProvId);
    const isCustom = isCustomProvider(newProvId);
    const btnPreset = document.getElementById('btnChatModePreset');
    const btnCustom = document.getElementById('btnChatModeCustom');
    if (btnPreset && btnCustom) {
      btnPreset.classList.toggle('active', !isCustom);
      btnCustom.classList.toggle('active', isCustom);
    }
    updateActiveEngineBanner('chat');
    const fetchBtn = document.getElementById('btnFetchFreeCatalog');
    if (fetchBtn) {
      fetchBtn.textContent = getCatalogButtonText(newProvId);
    }
  };

  const apiKeyInput = document.getElementById('settingApiKeyInput');
  if (apiKeyInput) {
    let debounceTimer = null;
    const onKeyUpdated = () => {
      const provId = document.getElementById('settingProviderSelect')?.value;
      if (provId) editedApiKeys.add(provId);
      if (isCustomProvider(provId)) {
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          refreshCustomModels(provId);
        }, 500);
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
      if (isCustomProvider(provId)) {
        refreshCustomModels(provId);
      }
    });
  }

  const presetSelect = document.getElementById('settingModelPresetSelect');
  if (presetSelect) {
    presetSelect.onchange = e => {
      if (e.target.value && !e.target.value.startsWith('--')) {
        document.getElementById('settingModelInput').value = e.target.value;
      }
    };
  }

  const fetchBtn = document.getElementById('btnFetchFreeCatalog');
  if (fetchBtn) {
    fetchBtn.onclick = async () => {
      const provId = document.getElementById('settingProviderSelect').value;
      if (isCustomProvider(provId)) {
        return refreshCustomModels(provId);
      }
      if (provId === 'cloudflare') {
        return refreshCloudflareCatalog(provId);
      }
      // Pass the currently-typed API key / base URL so live discovery works
      // for Gemini (and any keyed built-in provider), not just custom ones.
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
          if (hint) hint.textContent = `✓ Discovered ${data.models.length} live models for ${provId}.`;
        } else if (data && data.error) {
          fetchBtn.textContent = '⚠️ Check Credentials';
          if (hint) hint.textContent = data.error;
          if (presetSelect) presetSelect.innerHTML = `<option value="">⚠️ ${escapeHtml(data.error)}</option>`;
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

  // 1. Test Chat Provider / Ping Endpoint Button
  const testChatBtn = document.getElementById('btnTestChatProvider');
  if (testChatBtn) {
    testChatBtn.onclick = async () => {
      const provId = document.getElementById('settingProviderSelect')?.value;
      const baseUrl = document.getElementById('settingBaseUrlInput')?.value.trim() || '';
      const apiKey = document.getElementById('settingApiKeyInput')?.value.trim() || '';
      const customHeaders = document.getElementById('settingCustomHeadersInput')?.value.trim() || '';
      const model = document.getElementById('settingModelInput')?.value.trim() || '';
      const hint = document.getElementById('settingModelHint');
      const origText = testChatBtn.textContent;
      testChatBtn.textContent = '⏳ Testing...';
      testChatBtn.disabled = true;
      try {
        const payload = { provider: provId, baseUrl, customHeaders, model };
        if (apiKey) payload.apiKey = apiKey;
        if (provId === 'cloudflare') {
          payload.accountId = document.getElementById('settingCfAccountInput')?.value.trim();
          payload.apiToken = document.getElementById('settingCfTokenInput')?.value.trim();
        }
        const res = await fetch('/api/providers/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (data.ok) {
          testChatBtn.textContent = `✓ OK (${data.latencyMs}ms)`;
          if (hint)
            hint.innerHTML = `<span style="color:#10b981;">✓ ${escapeHtml(data.message || 'Connected successfully')}</span>`;
          showToast(`Provider test successful (${data.latencyMs}ms)`, 'success');
        } else {
          testChatBtn.textContent = '❌ Failed';
          if (hint)
            hint.innerHTML = `<span style="color:#ef4444;">⚠️ ${escapeHtml(data.error || 'Connection failed')}</span>`;
          showToast(`Provider test failed: ${data.error || 'Check credentials/URL'}`, 'error');
        }
      } catch (err) {
        testChatBtn.textContent = '❌ Error';
        if (hint) hint.innerHTML = `<span style="color:#ef4444;">Connection error: ${escapeHtml(err.message)}</span>`;
        showToast(`Connection error: ${err.message}`, 'error');
      } finally {
        setTimeout(() => {
          testChatBtn.textContent = origText;
          testChatBtn.disabled = false;
        }, 3500);
      }
    };
  }

  // 2. Test Image Generation Endpoint Button
  const imgTestBtn = document.getElementById('imgTestBtn');
  if (imgTestBtn) {
    imgTestBtn.onclick = async () => {
      const prov = document.getElementById('imgSettingProviderSelect')?.value || 'custom';
      const baseUrl = document.getElementById('imgSettingBaseUrlInput')?.value.trim() || '';
      const apiKey = document.getElementById('imgSettingApiKeyInput')?.value.trim() || '';
      const customHeaders = document.getElementById('imgSettingCustomHeadersInput')?.value.trim() || '';
      const origText = imgTestBtn.textContent;
      imgTestBtn.textContent = '⏳ Testing...';
      imgTestBtn.disabled = true;
      try {
        const res = await fetch('/api/providers/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider: prov, baseUrl, apiKey, customHeaders }),
        });
        const data = await res.json();
        if (data.ok) {
          imgTestBtn.textContent = `✓ Connected (${data.latencyMs}ms)`;
          showToast(`Image endpoint reachable in ${data.latencyMs}ms!`, 'success');
        } else {
          imgTestBtn.textContent = '❌ Failed';
          showToast(`Image test failed: ${data.error || 'Connection refused'}`, 'error');
        }
      } catch (err) {
        imgTestBtn.textContent = '❌ Error';
        showToast(`Image test error: ${err.message}`, 'error');
      } finally {
        setTimeout(() => {
          imgTestBtn.textContent = origText;
          imgTestBtn.disabled = false;
        }, 3000);
      }
    };
  }

  // 3. Test Video Generation Endpoint Button
  const videoTestBtn = document.getElementById('videoTestBtn');
  if (videoTestBtn) {
    videoTestBtn.onclick = async () => {
      const prov = document.getElementById('videoSettingProviderSelect')?.value || 'custom';
      const baseUrl = document.getElementById('videoSettingBaseUrlInput')?.value.trim() || '';
      const apiKey = document.getElementById('videoSettingApiKeyInput')?.value.trim() || '';
      const customHeaders = document.getElementById('videoSettingCustomHeadersInput')?.value.trim() || '';
      const origText = videoTestBtn.textContent;
      videoTestBtn.textContent = '⏳ Testing...';
      videoTestBtn.disabled = true;
      try {
        const res = await fetch('/api/providers/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider: prov, baseUrl, apiKey, customHeaders }),
        });
        const data = await res.json();
        if (data.ok) {
          videoTestBtn.textContent = `✓ Connected (${data.latencyMs}ms)`;
          showToast(`Video endpoint reachable in ${data.latencyMs}ms!`, 'success');
        } else {
          videoTestBtn.textContent = '❌ Failed';
          showToast(`Video test failed: ${data.error || 'Connection refused'}`, 'error');
        }
      } catch (err) {
        videoTestBtn.textContent = '❌ Error';
        showToast(`Video test error: ${err.message}`, 'error');
      } finally {
        setTimeout(() => {
          videoTestBtn.textContent = origText;
          videoTestBtn.disabled = false;
        }, 3000);
      }
    };
  }

  // 4. Test Audio / Voice Synthesis Button
  const audioTestBtn = document.getElementById('audioTestBtn');
  if (audioTestBtn) {
    audioTestBtn.onclick = async () => {
      const prov = document.getElementById('audioSettingProviderSelect')?.value || 'browser';
      const voice = document.getElementById('audioSettingVoiceInput')?.value.trim() || 'alloy';
      const speed = parseFloat(document.getElementById('audioSettingSpeedInput')?.value) || 1.0;
      const format = document.getElementById('audioSettingFormatSelect')?.value || 'mp3';
      const model = document.getElementById('audioSettingModelInput')?.value.trim() || 'tts-1';
      const apiBase = document.getElementById('audioSettingBaseUrlInput')?.value.trim() || '';
      const apiKey = document.getElementById('audioSettingApiKeyInput')?.value.trim() || '';
      const customHeaders = document.getElementById('audioSettingCustomHeadersInput')?.value.trim() || '';

      const testPhrase = 'Windows Harness audio synthesis test: Voice connection operational.';
      const origText = audioTestBtn.textContent;
      audioTestBtn.textContent = '⏳ Synthesizing...';
      audioTestBtn.disabled = true;

      if (prov === 'browser') {
        if ('speechSynthesis' in window) {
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

  // 5. Test Audio / Speech-to-Text (STT) Button
  const audioSttTestBtn = document.getElementById('audioSttTestBtn');
  if (audioSttTestBtn) {
    audioSttTestBtn.onclick = async () => {
      const prov = document.getElementById('audioSettingSttProviderSelect')?.value || 'browser';
      const baseUrl =
        document.getElementById('audioSettingSttBaseUrlInput')?.value.trim() ||
        document.getElementById('audioSettingBaseUrlInput')?.value.trim() ||
        '';
      const apiKey =
        document.getElementById('audioSettingSttApiKeyInput')?.value.trim() ||
        document.getElementById('audioSettingApiKeyInput')?.value.trim() ||
        '';
      const origText = audioSttTestBtn.textContent;
      audioSttTestBtn.textContent = '⏳ Testing...';
      audioSttTestBtn.disabled = true;
      try {
        const res = await fetch('/api/providers/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider: prov, baseUrl, apiKey }),
        });
        const data = await res.json();
        if (data.ok) {
          audioSttTestBtn.textContent = `✓ Connected (${data.latencyMs}ms)`;
          showToast(`STT endpoint reachable in ${data.latencyMs}ms!`, 'success');
        } else {
          audioSttTestBtn.textContent = '❌ Failed';
          showToast(`STT test failed: ${data.error || 'Connection refused'}`, 'error');
        }
      } catch (err) {
        audioSttTestBtn.textContent = '❌ Error';
        showToast(`STT test error: ${err.message}`, 'error');
      } finally {
        setTimeout(() => {
          audioSttTestBtn.textContent = origText;
          audioSttTestBtn.disabled = false;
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
    if (presetSelect) {
      presetSelect.innerHTML = '<option value="">-- Enter API Key to discover models --</option>';
    }
    if (fetchBtn) fetchBtn.textContent = getCatalogButtonText(provId);
    return;
  }

  if (fetchBtn) fetchBtn.textContent = '⏳ Querying Models...';
  if (presetSelect && presetSelect.options.length <= 1) {
    presetSelect.innerHTML = '<option value="">⏳ Fetching models...</option>';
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
      const q = new URLSearchParams({
        provider: provId,
        baseUrl: payload.baseUrl,
        customHeaders: headersRaw,
      });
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
      if (hint) hint.textContent = `✓ Discovered ${data.models.length} live models for your API key.`;
    } else if (data.error) {
      if (fetchBtn) fetchBtn.textContent = '⚠️ Check API Key';
      if (presetSelect) presetSelect.innerHTML = `<option value="">⚠️ ${escapeHtml(data.error)}</option>`;
      if (hint) hint.textContent = data.error;
    } else {
      if (fetchBtn) fetchBtn.textContent = 'No Models Found';
      if (presetSelect) presetSelect.innerHTML = '<option value="">-- No models returned for this key/URL --</option>';
      if (hint) hint.textContent = 'Endpoint reachable but returned 0 models. You can type a model name manually.';
    }
  } catch (err) {
    if (fetchBtn) fetchBtn.textContent = 'Connection Failed';
    if (presetSelect) presetSelect.innerHTML = '<option value="">-- Connection Failed --</option>';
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
    presetSelect.innerHTML = '<option value="">⏳ Fetching Cloudflare models...</option>';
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
      if (hint) hint.textContent = `✓ Discovered ${data.models.length} live Cloudflare models.`;
    } else if (data.error) {
      if (fetchBtn) fetchBtn.textContent = '⚠️ Check Account ID / Token';
      if (presetSelect) presetSelect.innerHTML = `<option value="">⚠️ ${escapeHtml(data.error)}</option>`;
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
  const nameGroup = document.getElementById('settingProviderNameGroup');
  const nameInput = document.getElementById('settingProviderNameInput');
  const deleteBtn = document.getElementById('btnDeleteCustomProvider');

  const custom = isCustomProvider(provId);

  if (nameGroup) {
    if (custom) {
      nameGroup.classList.remove('hidden');
      if (nameInput) nameInput.value = prov?.name || '';
    } else {
      nameGroup.classList.add('hidden');
    }
  }

  if (deleteBtn) {
    if (custom) {
      deleteBtn.classList.remove('hidden');
    } else {
      deleteBtn.classList.add('hidden');
    }
  }

  if (prov) {
    modelInput.value = prov.defaultModel || '';
    baseUrlInput.value = prov.baseUrl || '';
    if (prov.hasApiKey && !editedApiKeys.has(provId)) {
      apiKeyInput.value = '';
      apiKeyInput.placeholder = '•••••••• (a key is saved)';
    } else {
      apiKeyInput.value = prov.apiKey && prov.apiKey !== REDACTED_SECRET ? prov.apiKey : '';
      apiKeyInput.placeholder = 'Paste your API key (optional)';
    }
    if (headersInput) {
      headersInput.value =
        typeof prov.customHeaders === 'object' && prov.customHeaders !== null
          ? JSON.stringify(prov.customHeaders)
          : prov.customHeaders || '';
    }

    // Custom model parameters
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

    // Cloudflare uses a dedicated API Token + Account ID; hide the generic API Key / Base URL fields.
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
        if (custom || provId === 'microsoftMai' || provId === 'ollama' || provId === 'lmstudio') {
          baseUrlFieldGroup.classList.remove('hidden');
          if (provId === 'microsoftMai' && !baseUrlInput.value) {
            baseUrlInput.placeholder = 'https://<resource>.services.ai.azure.com (or env MAI_FOUNDRY_ENDPOINT)';
          } else if (provId === 'ollama' && !baseUrlInput.value) {
            baseUrlInput.placeholder = 'http://localhost:11434/v1';
          } else if (provId === 'lmstudio' && !baseUrlInput.value) {
            baseUrlInput.placeholder = 'http://localhost:1234/v1';
          }
        } else {
          baseUrlFieldGroup.classList.add('hidden');
        }
      }
    }

    if (custom) {
      // Strictly no preloaded dummy LLMs or default harness models
      const defaultHarnessIds = new Set([
        'kilo-auto/free',
        'openai-fast',
        'deepseek/deepseek-chat',
        'deepseek/deepseek-r1',
        'qwen/qwen-2.5-coder-32b-instruct',
        'meta-llama/llama-3.3-70b-instruct',
        'custom-model',
      ]);
      const validModels = (prov.models || []).filter(m => m.id && !defaultHarnessIds.has(m.id));
      if (validModels.length > 0) {
        populateModelPresets(validModels, prov.defaultModel);
      } else {
        if (presetSelect) presetSelect.innerHTML = '<option value="">-- Enter API Key to discover models --</option>';
        if (!apiKeyInput.value.trim() && !baseUrlInput.value.trim()) {
          modelInput.value = '';
        }
      }
      if (hint) {
        hint.textContent = 'Models refresh automatically once you enter your API key or endpoint.';
      }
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
    if (custom || (prov && prov.customHeaders)) {
      customHeadersGroup.classList.remove('hidden');
    } else {
      customHeadersGroup.classList.add('hidden');
    }
  }

  const btnPreset = document.getElementById('btnChatModePreset');
  const btnCustom = document.getElementById('btnChatModeCustom');
  if (btnPreset && btnCustom) {
    btnPreset.classList.toggle('active', !custom);
    btnCustom.classList.toggle('active', custom);
  }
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

function populateModelPresets(models, currentModel) {
  const select = document.getElementById('settingModelPresetSelect');
  if (!select) return;
  const provId = document.getElementById('settingProviderSelect')?.value;
  const isCustom = isCustomProvider(provId);
  const defaultHarnessIds = new Set([
    'kilo-auto/free',
    'openai-fast',
    'deepseek/deepseek-chat',
    'deepseek/deepseek-r1',
    'qwen/qwen-2.5-coder-32b-instruct',
    'meta-llama/llama-3.3-70b-instruct',
    'custom-model',
  ]);
  const filtered = (models || []).filter(
    m =>
      m.id &&
      (!isCustom || !defaultHarnessIds.has(m.id)) &&
      (provId !== 'microsoftMai' ||
        (!/image|voice|transcribe|realtime/i.test(m.id) && m.category !== 'Image' && m.category !== 'Audio')),
  );
  if (filtered.length === 0) {
    select.innerHTML = isCustom
      ? '<option value="">-- Enter API Key to discover models --</option>'
      : '<option value="">-- No models available --</option>';
    return;
  }
  select.innerHTML = '<option value="">-- Choose from Discovered Models --</option>';
  filtered.forEach(m => {
    const opt = document.createElement('option');
    opt.value = m.id;
    const cat = inferModelCategory(m);
    opt.textContent = `[${cat}] ${m.name || m.id}${m.note ? ` · ${m.note}` : ''}`;
    if (m.id === currentModel) opt.selected = true;
    select.appendChild(opt);
  });
}

async function loadSettings() {
  try {
    const res = await fetch('/api/settings');
    currentSettings = await res.json();

    // Query active workspace to ensure synchronization
    try {
      const wsRes = await fetch('/api/workspaces');
      const wsData = await wsRes.json();
      if (wsData && wsData.current) {
        currentSettings.currentWorkspace = wsData.current;
      }
    } catch (e) {}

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
    const isPlan = currentSettings.agentMode === 'PLAN';
    modeLabel.textContent = isPlan ? 'PLAN MODE' : 'ACT MODE';
    if (isPlan) modeBtn.classList.add('plan-mode');
    else modeBtn.classList.remove('plan-mode');
  }

  if (currentSettings.conversationType && window.ConvTypeManager) {
    window.ConvTypeManager.setConversationType(currentSettings.conversationType, true);
  }
  if (typeof window.__applyThemeCustomTokens === 'function') {
    window.__applyThemeCustomTokens(currentSettings);
  }
}

function shortenPath(p, max = 42) {
  if (!p) return p;
  if (p.length <= max) return p;
  const segs = p.split(/[\\/]+/);
  const head = segs[0] || '';
  let tailSegs = [],
    len = head.length;
  for (let i = segs.length - 1; i >= 1; i--) {
    if (len + segs[i].length + 1 > max - 3) break;
    tailSegs.unshift(segs[i]);
    len += segs[i].length + 1;
  }
  return `${head}\…\\${tailSegs.join('\\')}`;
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

function openSettingsModal() {
  document.getElementById('settingsModal').classList.remove('hidden');

  modalDraftSettings = JSON.parse(JSON.stringify(currentSettings));
  if (!modalDraftSettings.providers) modalDraftSettings.providers = {};
  if (!modalDraftSettings.deletedProviders) modalDraftSettings.deletedProviders = [];

  editedImageApiKey = false;
  editedVideoApiKey = false;
  editedAudioApiKey = false;
  editedSttApiKey = false;

  const provId = modalDraftSettings.activeProvider || 'harness';
  currentModalProviderId = provId;

  renderProviderSelectOptions(provId);
  document.getElementById('settingProviderSelect').value = provId;
  updateProviderFormFields(provId);

  const fetchBtn = document.getElementById('btnFetchFreeCatalog');
  if (fetchBtn) {
    fetchBtn.textContent = getCatalogButtonText(provId);
  }

  // 1. Populate Image Studio tab
  const imgGen = modalDraftSettings.imageGen || currentSettings.imageGen || {};
  const imgProv = document.getElementById('imgSettingProviderSelect');
  if (imgProv) imgProv.value = imgGen.provider || 'auto';
  const imgModel = document.getElementById('imgSettingModelInput');
  if (imgModel) imgModel.value = imgGen.model || 'agnes-image-2.5-flash';
  const imgBase = document.getElementById('imgSettingBaseUrlInput');
  if (imgBase) imgBase.value = imgGen.apiBase || imgGen.baseUrl || '';
  const imgKey = document.getElementById('imgSettingApiKeyInput');
  if (imgKey) {
    if (imgGen.hasApiKey || imgGen.apiKey === REDACTED_SECRET) {
      imgKey.value = '';
      imgKey.placeholder = '•••••••• (an API key is saved)';
    } else {
      imgKey.value = imgGen.apiKey || '';
      imgKey.placeholder = 'Defaults to active provider API Key';
    }
  }
  const imgHeaders = document.getElementById('imgSettingCustomHeadersInput');
  if (imgHeaders) {
    imgHeaders.value =
      typeof imgGen.customHeaders === 'object' && imgGen.customHeaders !== null
        ? JSON.stringify(imgGen.customHeaders)
        : imgGen.customHeaders || '';
  }
  const imgAspect = document.getElementById('imgSettingAspectSelect');
  if (imgAspect) imgAspect.value = imgGen.aspectRatio || '1:1';
  const imgFormat = document.getElementById('imgSettingFormatSelect');
  if (imgFormat) imgFormat.value = imgGen.format || 'png';
  const imgSteps = document.getElementById('imgSettingStepsInput');
  if (imgSteps) imgSteps.value = imgGen.steps || 25;
  const imgCfg = document.getElementById('imgSettingCfgInput');
  if (imgCfg) imgCfg.value = imgGen.cfgScale || 7.5;
  const imgSampler = document.getElementById('imgSettingSamplerSelect');
  if (imgSampler) imgSampler.value = imgGen.sampler || 'auto';
  const imgSeed = document.getElementById('imgSettingSeedInput');
  if (imgSeed) imgSeed.value = imgGen.seed !== undefined ? imgGen.seed : -1;
  const imgNeg = document.getElementById('imgSettingNegativePromptInput');
  if (imgNeg) imgNeg.value = imgGen.negativePrompt || '';

  if (typeof refreshImgModels === 'function') {
    refreshImgModels('imgSettingDatalist', null, imgGen.provider || 'auto');
  }

  // 2. Populate Video Studio tab
  const vidGen = modalDraftSettings.videoGen || currentSettings.videoGen || {};
  const vidProv = document.getElementById('videoSettingProviderSelect');
  if (vidProv) vidProv.value = vidGen.provider || 'auto';
  const vidModel = document.getElementById('videoSettingModelInput');
  if (vidModel) vidModel.value = vidGen.model || 'veo-3.0-generate-001';
  const vidBase = document.getElementById('videoSettingBaseUrlInput');
  if (vidBase) vidBase.value = vidGen.apiBase || vidGen.baseUrl || '';
  const vidKey = document.getElementById('videoSettingApiKeyInput');
  if (vidKey) {
    if (vidGen.hasApiKey || vidGen.apiKey === REDACTED_SECRET) {
      vidKey.value = '';
      vidKey.placeholder = '•••••••• (an API key is saved)';
    } else {
      vidKey.value = vidGen.apiKey || '';
      vidKey.placeholder = 'FAL_KEY, GEMINI_API_KEY, or Custom Key';
    }
  }
  const vidHeaders = document.getElementById('videoSettingCustomHeadersInput');
  if (vidHeaders) {
    vidHeaders.value =
      typeof vidGen.customHeaders === 'object' && vidGen.customHeaders !== null
        ? JSON.stringify(vidGen.customHeaders)
        : vidGen.customHeaders || '';
  }
  const vidDur = document.getElementById('videoSettingDurationInput');
  if (vidDur) vidDur.value = String(vidGen.durationSeconds || vidGen.duration || 5);
  const vidRes = document.getElementById('videoSettingResolutionSelect');
  if (vidRes) vidRes.value = vidGen.resolution || '720p';
  const vidFps = document.getElementById('videoSettingFpsSelect');
  if (vidFps) vidFps.value = String(vidGen.fps || 24);
  const vidMotion = document.getElementById('videoSettingMotionInput');
  if (vidMotion) vidMotion.value = vidGen.motionBucket || 127;
  const vidNeg = document.getElementById('videoSettingNegativePromptInput');
  if (vidNeg) vidNeg.value = vidGen.negativePrompt || '';

  if (typeof refreshVideoModels === 'function') {
    refreshVideoModels(null, vidGen.provider || 'auto');
  }

  // 3. Populate Audio & Media tab
  const audGen = modalDraftSettings.audioGen || currentSettings.audioGen || {};
  const audProv = document.getElementById('audioSettingProviderSelect');
  if (audProv) audProv.value = audGen.provider || 'browser';
  const audModel = document.getElementById('audioSettingModelInput');
  if (audModel) audModel.value = audGen.model || 'tts-1';
  const audBase = document.getElementById('audioSettingBaseUrlInput');
  if (audBase) audBase.value = audGen.apiBase || audGen.baseUrl || '';
  const audKey = document.getElementById('audioSettingApiKeyInput');
  if (audKey) {
    if (audGen.hasApiKey || audGen.apiKey === REDACTED_SECRET) {
      audKey.value = '';
      audKey.placeholder = '•••••••• (an API key is saved)';
    } else {
      audKey.value = audGen.apiKey || '';
      audKey.placeholder = 'Defaults to active provider API Key';
    }
  }
  const audHeaders = document.getElementById('audioSettingCustomHeadersInput');
  if (audHeaders) {
    audHeaders.value =
      typeof audGen.customHeaders === 'object' && audGen.customHeaders !== null
        ? JSON.stringify(audGen.customHeaders)
        : audGen.customHeaders || '';
  }
  const audVoice = document.getElementById('audioSettingVoiceInput');
  if (audVoice) audVoice.value = audGen.voice || 'alloy';
  const audFormat = document.getElementById('audioSettingFormatSelect');
  if (audFormat) audFormat.value = audGen.format || 'mp3';
  const audSpeed = document.getElementById('audioSettingSpeedInput');
  const audSpeedBadge = document.getElementById('audioSettingSpeedBadge');
  const speedVal = audGen.speed || 1.0;
  if (audSpeed) audSpeed.value = speedVal;
  if (audSpeedBadge) audSpeedBadge.textContent = `${parseFloat(speedVal).toFixed(2)}x`;

  const sttProv = document.getElementById('audioSettingSttProviderSelect');
  if (sttProv) sttProv.value = audGen.sttProvider || 'browser';
  const sttModel = document.getElementById('audioSettingSttModelInput');
  if (sttModel) sttModel.value = audGen.sttModel || 'whisper-1';
  const sttBase = document.getElementById('audioSettingSttBaseUrlInput');
  if (sttBase) sttBase.value = audGen.sttApiBase || '';
  const sttKey = document.getElementById('audioSettingSttApiKeyInput');
  if (sttKey) {
    if (audGen.hasSttApiKey || audGen.sttApiKey === REDACTED_SECRET) {
      sttKey.value = '';
      sttKey.placeholder = '•••••••• (an API key is saved)';
    } else {
      sttKey.value = audGen.sttApiKey || '';
      sttKey.placeholder = 'Defaults to Audio API Key';
    }
  }

  if (typeof refreshAudioModels === 'function') {
    refreshAudioModels();
  }

  // 4. Populate Auto & Adaptive Routing tab
  const adaptive = modalDraftSettings.adaptiveMediaRouting || currentSettings.adaptiveMediaRouting || {};
  const healCb = document.getElementById('settingAutoHealImageErrors');
  if (healCb) healCb.checked = adaptive.autoHealImageModelErrors !== false && adaptive.autoHealImageErrors !== false;
  const intentCb = document.getElementById('settingAutoDetectPromptIntent');
  if (intentCb) intentCb.checked = adaptive.autoDetectPromptIntent !== false;
  const fallbackCb = document.getElementById('settingAdaptiveFallback');
  if (fallbackCb) fallbackCb.checked = adaptive.adaptiveFallback !== false && adaptive.enabled !== false;
  const privacyLockCb = document.getElementById('settingLocalPrivacyLock');
  if (privacyLockCb) privacyLockCb.checked = Boolean(adaptive.localPrivacyLock);
  const fbProv = document.getElementById('settingFallbackProviderSelect');
  if (fbProv) fbProv.value = adaptive.fallbackProvider || 'harness';
  const reqTimeout = document.getElementById('settingRequestTimeoutInput');
  if (reqTimeout) reqTimeout.value = String(adaptive.requestTimeoutSeconds || 120);
  const maxRetries = document.getElementById('settingMaxRetriesInput');
  if (maxRetries) maxRetries.value = String(adaptive.maxRetries !== undefined ? adaptive.maxRetries : 2);
  const truncGuard = document.getElementById('settingAutoTruncateOutputCheck');
  if (truncGuard) truncGuard.checked = adaptive.autoTruncateLargeOutput !== false;
  const fastRouter = document.getElementById('settingFastRouterModelInput');
  if (fastRouter) fastRouter.value = adaptive.fastRouterModel || '';
  const visionModel = document.getElementById('settingVisionModelInput');
  if (visionModel) visionModel.value = adaptive.visionModel || '';
  const embedModel = document.getElementById('settingEmbeddingModelInput');
  if (embedModel) embedModel.value = adaptive.embeddingModel || '';

  // 5. Populate Autonomy & General tab
  document.getElementById('settingPermissionSelect').value = modalDraftSettings.permissionMode || 'FULL_AUTO';
  document.getElementById('settingAutoUpdate').checked = modalDraftSettings.autoUpdateEnabled !== false;
  const autoContEl = document.getElementById('settingAutoContinueQuestions');
  if (autoContEl) autoContEl.checked = modalDraftSettings.autoContinueQuestions !== false;
  const subagentsEl = document.getElementById('settingAllowSubagents');
  if (subagentsEl) subagentsEl.checked = modalDraftSettings.allowSubagents !== false;
  const todoEl = document.getElementById('settingShowTodoList');
  if (todoEl) todoEl.checked = modalDraftSettings.showTodoList !== false;

  const gCtx = document.getElementById('settingGlobalContextWindowInput');
  if (gCtx) gCtx.value = String(modalDraftSettings.globalModelDefaults?.contextWindow || 128000);
  const compactThresh = modalDraftSettings.globalModelDefaults?.autoCompactThreshold || 80;
  const threshIn = document.getElementById('settingAutoCompactThresholdInput');
  const threshBg = document.getElementById('settingAutoCompactThresholdBadge');
  if (threshIn) threshIn.value = compactThresh;
  if (threshBg) threshBg.textContent = `${compactThresh}%`;

  const thinkSel = document.getElementById('settingThinkingLevelSelect');
  if (thinkSel)
    thinkSel.value =
      modalDraftSettings.globalModelDefaults?.thinkingLevel || modalDraftSettings.thinkingLevel || 'medium';
  const gInst = document.getElementById('settingGlobalCustomInstructionsInput');
  if (gInst) gInst.value = modalDraftSettings.globalModelDefaults?.customInstructions || '';

  const maxIterEl = document.getElementById('settingMaxRunIterationsInput');
  if (maxIterEl) maxIterEl.value = String(modalDraftSettings.maxRunIterations || 25);
  const runTimeoutEl = document.getElementById('settingRunTimeoutSecondsInput');
  if (runTimeoutEl) runTimeoutEl.value = String(Math.round((Number(modalDraftSettings.runTimeoutMs) || 0) / 1000));

  const resumePromptEl = document.getElementById('settingResumePromptInput');
  if (resumePromptEl) resumePromptEl.value = modalDraftSettings.resumePrompt || '';

  const searchProvEl = document.getElementById('settingWebSearchProvider');
  const searchKeysGroup = document.getElementById('settingSearchKeysGroup');
  const searchKeysInput = document.getElementById('settingSearchKeysInput');

  let searchKeysListenerAttached = false;
  function updateSearchKeysVisibility() {
    const sel = searchProvEl ? searchProvEl.value : 'keyless';
    if (!searchKeysGroup) return;
    if (sel === 'brave' || sel === 'tavily') {
      searchKeysGroup.classList.remove('hidden');
      const existingKeys = modalDraftSettings.searchKeys?.[sel] || [];
      const hasRedacted = Array.isArray(existingKeys) ? existingKeys.some(k => k === REDACTED_SECRET) : false;
      if (searchKeysInput) {
        if (hasRedacted && !editedSearchKeys.has(sel)) {
          searchKeysInput.value = '';
          const saved = Array.isArray(existingKeys) ? existingKeys.filter(k => k === REDACTED_SECRET).length : 0;
          searchKeysInput.placeholder = `•••••••• (${saved} key${saved === 1 ? '' : 's'} saved) — paste new key(s) to replace`;
        } else {
          searchKeysInput.value = Array.isArray(existingKeys)
            ? existingKeys.filter(k => k !== REDACTED_SECRET).join('\n')
            : String(existingKeys || '');
          searchKeysInput.placeholder =
            sel === 'brave'
              ? 'Paste Brave Search API key(s) (X-Subscription-Token)'
              : 'Paste Tavily Search API key(s) (tvly-...)';
        }
        if (!searchKeysListenerAttached && searchKeysInput) {
          searchKeysListenerAttached = true;
          searchKeysInput.addEventListener('input', () => {
            if (searchProvEl) editedSearchKeys.add(searchProvEl.value);
          });
        }
      }
    } else {
      searchKeysGroup.classList.add('hidden');
    }
  }

  if (searchProvEl) {
    searchProvEl.value = modalDraftSettings.webSearchProvider || 'keyless';
    searchProvEl.onchange = updateSearchKeysVisibility;
    updateSearchKeysVisibility();
  }

  // Initialize dedicated mode switchers and live active engine banners across all tabs
  const isChatCustom = isCustomProvider(provId);
  setEngineMode('chat', isChatCustom ? 'custom' : 'preset', true);

  const isImgCustom = imgGen.provider === 'custom' || imgGen.provider === 'openai-compat';
  setEngineMode('image', isImgCustom ? 'custom' : 'preset', true);

  const isVidCustom = vidGen.provider === 'custom';
  setEngineMode('video', isVidCustom ? 'custom' : 'preset', true);

  const isAudCustom = audGen.provider === 'custom';
  setEngineMode('audio', isAudCustom ? 'custom' : 'preset', true);

  updateSttFields();
  updateAllActiveEngineBanners();
}

function closeSettingsModal() {
  document.getElementById('settingsModal').classList.add('hidden');
  modalDraftSettings = null;
  currentModalProviderId = null;
}

let isSavingSettings = false;

async function saveSettings() {
  if (isSavingSettings) return;
  isSavingSettings = true;
  const saveBtn = document.getElementById('saveSettingsBtn');
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';
  }
  try {
    const provId =
      document.getElementById('settingProviderSelect')?.value || currentSettings.activeProvider || 'harness';

    // Flush current form fields to active provider in draft
    flushModalFormToCurrentProvider(provId);

    const model = document.getElementById('settingModelInput').value.trim();
    const permissionMode = document.getElementById('settingPermissionSelect').value;
    const autoUpdate = document.getElementById('settingAutoUpdate').checked;
    const autoContinueQuestions = document.getElementById('settingAutoContinueQuestions')?.checked !== false;
    const allowSubagents = document.getElementById('settingAllowSubagents')?.checked !== false;
    const showTodoList = document.getElementById('settingShowTodoList')?.checked !== false;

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
    if (webSearchProvider === 'brave' || webSearchProvider === 'tavily') {
      // Only overwrite the stored key list if the user edited the textarea.
      if (editedSearchKeys.has(webSearchProvider)) {
        searchKeys[webSearchProvider] = parsedKeys;
      }
    }

    // 1. Extract and save Image Studio settings
    const prevImgGen = modalDraftSettings?.imageGen || currentSettings.imageGen || {};
    const igProvVal = document.getElementById('imgSettingProviderSelect')?.value || 'auto';
    const igModelVal = document.getElementById('imgSettingModelInput')?.value.trim() || 'agnes-image-2.5-flash';
    const igBaseVal = document.getElementById('imgSettingBaseUrlInput')?.value.trim() || '';
    const igAspectVal = document.getElementById('imgSettingAspectSelect')?.value || '1:1';
    let igWidth = 1024,
      igHeight = 1024;
    if (igAspectVal === '16:9') {
      igWidth = 1792;
      igHeight = 1024;
    } else if (igAspectVal === '9:16') {
      igWidth = 1024;
      igHeight = 1792;
    } else if (igAspectVal === '4:3') {
      igWidth = 1152;
      igHeight = 864;
    } else if (igAspectVal === '3:4') {
      igWidth = 864;
      igHeight = 1152;
    }

    let igKeyVal = document.getElementById('imgSettingApiKeyInput')?.value.trim() || '';
    if (!editedImageApiKey && (prevImgGen.hasApiKey || prevImgGen.apiKey === REDACTED_SECRET)) {
      igKeyVal = REDACTED_SECRET;
    }

    const rawImgHeaders = document.getElementById('imgSettingCustomHeadersInput')?.value.trim() || '';
    let igCustomHeaders = rawImgHeaders;
    try {
      if (rawImgHeaders) igCustomHeaders = JSON.parse(rawImgHeaders);
    } catch {}

    const imageGen = {
      provider: igProvVal,
      model: igModelVal,
      apiBase: igBaseVal,
      apiKey: igKeyVal,
      customHeaders: igCustomHeaders,
      aspectRatio: igAspectVal,
      width: igWidth,
      height: igHeight,
      format: document.getElementById('imgSettingFormatSelect')?.value || 'png',
      steps: parseInt(document.getElementById('imgSettingStepsInput')?.value, 10) || 25,
      cfgScale: parseFloat(document.getElementById('imgSettingCfgInput')?.value) || 7.5,
      sampler: document.getElementById('imgSettingSamplerSelect')?.value || 'auto',
      seed: parseInt(document.getElementById('imgSettingSeedInput')?.value, 10) ?? -1,
      negativePrompt: document.getElementById('imgSettingNegativePromptInput')?.value.trim() || '',
    };

    // 2. Extract and save Video Studio settings
    const prevVidGen = modalDraftSettings?.videoGen || currentSettings.videoGen || {};
    const vidProvVal = document.getElementById('videoSettingProviderSelect')?.value || 'auto';
    const vidModelVal = document.getElementById('videoSettingModelInput')?.value.trim() || 'veo-3.0-generate-001';
    const vidBaseVal = document.getElementById('videoSettingBaseUrlInput')?.value.trim() || '';
    const vidDurVal = parseInt(document.getElementById('videoSettingDurationInput')?.value, 10) || 5;

    let vidKeyVal = document.getElementById('videoSettingApiKeyInput')?.value.trim() || '';
    if (!editedVideoApiKey && (prevVidGen.hasApiKey || prevVidGen.apiKey === REDACTED_SECRET)) {
      vidKeyVal = REDACTED_SECRET;
    }

    const rawVidHeaders = document.getElementById('videoSettingCustomHeadersInput')?.value.trim() || '';
    let vidCustomHeaders = rawVidHeaders;
    try {
      if (rawVidHeaders) vidCustomHeaders = JSON.parse(rawVidHeaders);
    } catch {}

    const videoGen = {
      provider: vidProvVal,
      model: vidModelVal,
      apiBase: vidBaseVal,
      apiKey: vidKeyVal,
      customHeaders: vidCustomHeaders,
      durationSeconds: vidDurVal,
      resolution: document.getElementById('videoSettingResolutionSelect')?.value || '720p',
      fps: parseInt(document.getElementById('videoSettingFpsSelect')?.value, 10) || 24,
      motionBucket: parseInt(document.getElementById('videoSettingMotionInput')?.value, 10) || 127,
      negativePrompt: document.getElementById('videoSettingNegativePromptInput')?.value.trim() || '',
    };

    // 3. Extract and save Audio settings
    const prevAudGen = modalDraftSettings?.audioGen || currentSettings.audioGen || {};
    const audProvVal = document.getElementById('audioSettingProviderSelect')?.value || 'browser';
    const audModelVal = document.getElementById('audioSettingModelInput')?.value.trim() || 'tts-1';
    const audBaseVal = document.getElementById('audioSettingBaseUrlInput')?.value.trim() || '';
    let audKeyVal = document.getElementById('audioSettingApiKeyInput')?.value.trim() || '';
    if (!editedAudioApiKey && (prevAudGen.hasApiKey || prevAudGen.apiKey === REDACTED_SECRET)) {
      audKeyVal = REDACTED_SECRET;
    }

    const rawAudHeaders = document.getElementById('audioSettingCustomHeadersInput')?.value.trim() || '';
    let audCustomHeaders = rawAudHeaders;
    try {
      if (rawAudHeaders) audCustomHeaders = JSON.parse(rawAudHeaders);
    } catch {}

    let sttKeyVal = document.getElementById('audioSettingSttApiKeyInput')?.value.trim() || '';
    if (!editedSttApiKey && (prevAudGen.hasSttApiKey || prevAudGen.sttApiKey === REDACTED_SECRET)) {
      sttKeyVal = REDACTED_SECRET;
    }

    const audioGen = {
      provider: audProvVal,
      model: audModelVal,
      apiBase: audBaseVal,
      apiKey: audKeyVal,
      customHeaders: audCustomHeaders,
      voice: document.getElementById('audioSettingVoiceInput')?.value.trim() || 'alloy',
      format: document.getElementById('audioSettingFormatSelect')?.value || 'mp3',
      speed: parseFloat(document.getElementById('audioSettingSpeedInput')?.value) || 1.0,
      sttProvider: document.getElementById('audioSettingSttProviderSelect')?.value || 'browser',
      sttModel: document.getElementById('audioSettingSttModelInput')?.value.trim() || 'whisper-1',
      sttApiBase: document.getElementById('audioSettingSttBaseUrlInput')?.value.trim() || '',
      sttApiKey: sttKeyVal,
    };

    // 4. Extract and save Adaptive Media Routing settings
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
      requestTimeoutSeconds: parseInt(document.getElementById('settingRequestTimeoutInput')?.value, 10) || 120,
      maxRetries: parseInt(document.getElementById('settingMaxRetriesInput')?.value, 10) || 2,
      autoTruncateLargeOutput: document.getElementById('settingAutoTruncateOutputCheck')?.checked !== false,
      fastRouterModel: document.getElementById('settingFastRouterModelInput')?.value.trim() || '',
      visionModel: document.getElementById('settingVisionModelInput')?.value.trim() || '',
      embeddingModel: document.getElementById('settingEmbeddingModelInput')?.value.trim() || '',
      defaultImageProvider: igProvVal,
      defaultVideoProvider: vidProvVal,
    };

    // 5. Global model defaults
    const globalModelDefaults = {
      contextWindow: parseInt(document.getElementById('settingGlobalContextWindowInput')?.value, 10) || 128000,
      autoCompactThreshold: parseInt(document.getElementById('settingAutoCompactThresholdInput')?.value, 10) || 80,
      thinkingLevel: document.getElementById('settingThinkingLevelSelect')?.value || 'medium',
      customInstructions: document.getElementById('settingGlobalCustomInstructionsInput')?.value.trim() || '',
    };

    const maxIterRaw = parseInt(document.getElementById('settingMaxRunIterationsInput')?.value, 10);
    const maxRunIterations = Number.isFinite(maxIterRaw) && maxIterRaw > 0 ? Math.min(200, maxIterRaw) : 25;
    const runTimeoutRaw = parseInt(document.getElementById('settingRunTimeoutSecondsInput')?.value, 10);
    const runTimeoutMs = Number.isFinite(runTimeoutRaw) && runTimeoutRaw > 0 ? Math.min(3600, runTimeoutRaw) * 1000 : 0;

    const updated = {
      ...currentSettings,
      activeProvider: provId,
      activeModel: model,
      permissionMode,
      maxRunIterations,
      runTimeoutMs,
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
      } catch (_) {}
      throw new Error(apiError);
    }
    currentSettings = await res.json();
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
  const newMode = currentSettings.agentMode === 'ACT' ? 'PLAN' : 'ACT';
  currentSettings.agentMode = newMode;
  document.getElementById('agentModeText').textContent = newMode;

  const modeLabel = document.getElementById('composerModeLabel');
  const modeBtn = document.getElementById('composerModeToggleBtn');
  if (modeLabel && modeBtn) {
    const isPlan = newMode === 'PLAN';
    modeLabel.textContent = isPlan ? 'PLAN MODE' : 'ACT MODE';
    if (isPlan) modeBtn.classList.add('plan-mode');
    else modeBtn.classList.remove('plan-mode');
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
