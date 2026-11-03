let modalDraftSettings = null;
let currentModalProviderId = null;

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
    ];
    if (prov.type === 'OPENAI_COMPAT' && !builtinIds.includes(provId)) return true;
  }
  return false;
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

  prov.apiKey = apiKey;
  prov.baseUrl = baseUrl;
  prov.defaultModel = model;
  prov.customHeaders = customHeaders;

  if (provId === 'cloudflare') {
    prov.apiToken = document.getElementById('settingCfTokenInput')?.value.trim() || '';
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
  document.getElementById('openSettingsBtn').onclick = openSettingsModal;
  document.getElementById('closeSettingsBtn').onclick = closeSettingsModal;
  document.getElementById('cancelSettingsBtn').onclick = closeSettingsModal;
  document.getElementById('saveSettingsBtn').onclick = saveSettings;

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
        models: [],
        isCustom: true,
      };

      // 5. Update UI
      currentModalProviderId = newId;
      renderProviderSelectOptions(newId);
      updateProviderFormFields(newId);

      const fetchBtn = document.getElementById('btnFetchFreeCatalog');
      if (fetchBtn) fetchBtn.textContent = '⚡ Refresh Models';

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
        fetchBtn.textContent = isCustomProvider(nextProvId) ? '⚡ Refresh Models' : '⚡ Fetch Live Free Catalog';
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

  document.getElementById('settingProviderSelect').onchange = e => {
    const newProvId = e.target.value;
    // Flush current provider form inputs so nothing is lost!
    flushModalFormToCurrentProvider(currentModalProviderId);

    currentModalProviderId = newProvId;
    updateProviderFormFields(newProvId);
    const fetchBtn = document.getElementById('btnFetchFreeCatalog');
    if (fetchBtn) {
      fetchBtn.textContent = isCustomProvider(newProvId) ? '⚡ Refresh Models' : '⚡ Fetch Live Free Catalog';
    }
  };

  const apiKeyInput = document.getElementById('settingApiKeyInput');
  if (apiKeyInput) {
    let debounceTimer = null;
    const onKeyUpdated = () => {
      const provId = document.getElementById('settingProviderSelect')?.value;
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
      fetchBtn.textContent = '⏳ Querying Catalog...';
      try {
        const res = await fetch(`/api/providers/catalog?provider=${provId}`);
        const data = await res.json();
        if (data && data.models && data.models.length > 0) {
          populateModelPresets(data.models, document.getElementById('settingModelInput').value);
          fetchBtn.textContent = `✓ Fetched ${data.models.length} Models`;
        } else {
          fetchBtn.textContent = 'No Models Found';
        }
      } catch (err) {
        fetchBtn.textContent = 'Fetch Failed';
      } finally {
        setTimeout(() => {
          fetchBtn.textContent = '⚡ Fetch Live Free Catalog';
        }, 3000);
      }
    };
  }
}

async function refreshCustomModels(targetProvId) {
  const provId = targetProvId || currentModalProviderId || document.getElementById('settingProviderSelect')?.value;
  if (!isCustomProvider(provId)) return;

  const apiKey = document.getElementById('settingApiKeyInput')?.value.trim() || '';
  const baseUrl = document.getElementById('settingBaseUrlInput')?.value.trim() || '';
  const headersRaw = document.getElementById('settingCustomHeadersInput')?.value.trim() || '';
  const fetchBtn = document.getElementById('btnFetchFreeCatalog');
  const presetSelect = document.getElementById('settingModelPresetSelect');
  const modelInput = document.getElementById('settingModelInput');
  const hint = document.getElementById('settingModelHint');

  if (!apiKey && !baseUrl) {
    if (presetSelect) {
      presetSelect.innerHTML = '<option value="">-- Enter API Key to discover models --</option>';
    }
    if (fetchBtn) fetchBtn.textContent = '⚡ Refresh Models';
    return;
  }

  if (fetchBtn) fetchBtn.textContent = '⏳ Querying Models...';
  if (presetSelect && presetSelect.options.length <= 1) {
    presetSelect.innerHTML = '<option value="">⏳ Fetching models for entered key...</option>';
  }

  try {
    let res = await fetch('/api/providers/catalog', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: provId,
        apiKey,
        baseUrl,
        customHeaders: headersRaw,
      }),
    }).catch(() => null);

    if (!res || !res.ok) {
      const q = new URLSearchParams({
        provider: provId,
        apiKey,
        baseUrl,
        customHeaders: headersRaw,
      });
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
      if (fetchBtn)
        fetchBtn.textContent = isCustomProvider(currentProv) ? '⚡ Refresh Models' : '⚡ Fetch Live Free Catalog';
    }, 3500);
  }
}

async function refreshCloudflareCatalog(targetProvId) {
  const provId = targetProvId || currentModalProviderId || document.getElementById('settingProviderSelect')?.value;
  const token = document.getElementById('settingCfTokenInput')?.value.trim() || '';
  const account = document.getElementById('settingCfAccountInput')?.value.trim() || '';
  const presetSelect = document.getElementById('settingModelPresetSelect');
  const modelInput = document.getElementById('settingModelInput');
  const hint = document.getElementById('settingModelHint');
  const fetchBtn = document.getElementById('btnFetchFreeCatalog');

  if (!account) {
    if (hint) hint.textContent = 'Enter your Cloudflare Account ID to discover live models.';
    return;
  }

  if (fetchBtn) fetchBtn.textContent = '⏳ Querying Cloudflare...';

  try {
    let res = await fetch('/api/providers/catalog', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: provId, apiToken: token, accountId: account }),
    }).catch(() => null);

    if (!res || !res.ok) {
      const q = new URLSearchParams({ provider: provId, apiToken: token, accountId: account });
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
      if (fetchBtn) fetchBtn.textContent = '⚡ Fetch Live Free Catalog';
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
    apiKeyInput.value = prov.apiKey || '';
    if (headersInput) {
      headersInput.value =
        typeof prov.customHeaders === 'object' && prov.customHeaders !== null
          ? JSON.stringify(prov.customHeaders)
          : prov.customHeaders || '';
    }

    // Cloudflare uses a dedicated API Token + Account ID; hide the generic API Key / Base URL fields.
    const cfGroup = document.getElementById('settingCfGroup');
    const apiKeyFieldGroup = apiKeyInput?.closest('.form-group');
    const baseUrlFieldGroup = baseUrlInput?.closest('.form-group');
    if (provId === 'cloudflare') {
      if (cfGroup) cfGroup.classList.remove('hidden');
      if (apiKeyFieldGroup) apiKeyFieldGroup.classList.add('hidden');
      if (baseUrlFieldGroup) baseUrlFieldGroup.classList.add('hidden');
      const cfTok = document.getElementById('settingCfTokenInput');
      const cfAcc = document.getElementById('settingCfAccountInput');
      if (cfTok) cfTok.value = prov.apiToken || '';
      if (cfAcc) cfAcc.value = prov.accountId || '';
    } else {
      if (cfGroup) cfGroup.classList.add('hidden');
      if (apiKeyFieldGroup) apiKeyFieldGroup.classList.remove('hidden');
      if (baseUrlFieldGroup) baseUrlFieldGroup.classList.remove('hidden');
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
}

function inferModelCategory(m) {
  if (m && typeof m.category === 'string' && m.category.trim()) return m.category.trim();
  const hay = `${m?.name || ''} ${m?.id || ''}`.toLowerCase();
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
  const isCustom = isCustomProvider(document.getElementById('settingProviderSelect')?.value);
  const defaultHarnessIds = new Set([
    'kilo-auto/free',
    'openai-fast',
    'deepseek/deepseek-chat',
    'deepseek/deepseek-r1',
    'qwen/qwen-2.5-coder-32b-instruct',
    'meta-llama/llama-3.3-70b-instruct',
    'custom-model',
  ]);
  // Filter out any accidental image generation models from chat presets
  const IMG_EXCLUDE_RE = /flux|sdxl|diffusion|dreamshaper|leonardo|kolors|playground|stable-diffusion|dall-e|text-to-image/i;
  const filtered = (models || []).filter(
    m => m.id && (!isCustom || !defaultHarnessIds.has(m.id)) && !IMG_EXCLUDE_RE.test(m.id) && !IMG_EXCLUDE_RE.test(m.name || '')
  );
  if (filtered.length === 0) {
    select.innerHTML = '<option value="">-- Enter API Key to discover models --</option>';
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

function applySettingsToUI() {
  updateWorkingFolderIndicators(currentSettings.currentWorkspace || 'D:\\Windows Harness');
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
}

function shortenPath(p, max = 42) {
  if (!p) return p;
  if (p.length <= max) return p;
  const segs = p.split(/[\\/]+/);
  const head = segs[0] || '';
  let tailSegs = [], len = head.length;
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

  const provId = modalDraftSettings.activeProvider || 'harness';
  currentModalProviderId = provId;

  renderProviderSelectOptions(provId);
  document.getElementById('settingProviderSelect').value = provId;
  updateProviderFormFields(provId);

  const fetchBtn = document.getElementById('btnFetchFreeCatalog');
  if (fetchBtn) {
    fetchBtn.textContent = isCustomProvider(provId) ? '⚡ Refresh Models' : '⚡ Fetch Live Free Catalog';
  }

  document.getElementById('settingPermissionSelect').value = modalDraftSettings.permissionMode || 'FULL_AUTO';
  document.getElementById('settingAutoUpdate').checked = modalDraftSettings.autoUpdateEnabled !== false;
}

function closeSettingsModal() {
  document.getElementById('settingsModal').classList.add('hidden');
  modalDraftSettings = null;
  currentModalProviderId = null;
}

async function saveSettings() {
  const provId = document.getElementById('settingProviderSelect').value;

  // Flush current form fields to active provider in draft
  flushModalFormToCurrentProvider(provId);

  const model = document.getElementById('settingModelInput').value.trim();
  const permissionMode = document.getElementById('settingPermissionSelect').value;
  const autoUpdate = document.getElementById('settingAutoUpdate').checked;

  const mergedProviders = {
    ...currentSettings.providers,
    ...(modalDraftSettings?.providers || {}),
  };

  if (Array.isArray(modalDraftSettings?.deletedProviders)) {
    for (const delId of modalDraftSettings.deletedProviders) {
      delete mergedProviders[delId];
    }
  }

  const updated = {
    ...currentSettings,
    activeProvider: provId,
    activeModel: model,
    permissionMode,
    autoUpdateEnabled: autoUpdate,
    providers: mergedProviders,
    deletedProviders: modalDraftSettings?.deletedProviders || [],
  };

  const igProv = document.getElementById('imgSettingProviderSelect');
  const igModel = document.getElementById('imgSettingModelInput');
  if (igProv || igModel) {
    updated.imageGen = {
      provider: igProv ? igProv.value : 'pollinations',
      model: igModel ? igModel.value.trim() : '',
    };
  }

  try {
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updated),
    });
    currentSettings = await res.json();
    applySettingsToUI();
    closeSettingsModal();
    showToast('Settings saved successfully', 'success');
  } catch (err) {
    showToast(`Failed to save settings: ${err.message}`, 'error');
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

