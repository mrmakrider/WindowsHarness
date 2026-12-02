// ==========================================================================
// AUDIO ENGINE (Web Audio API Synthesizer)
// ==========================================================================
let audioEngine = {
  ctx: null,
  enabled: localStorage.getItem('harness_sound_enabled') !== 'false',

  init() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    } catch (e) {}
  },

  playBlip() {
    if (!this.enabled) return;
    try {
      if (!this.ctx) this.init();
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') this.ctx.resume();

      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, this.ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, this.ctx.currentTime + 0.08);

      gain.gain.setValueAtTime(0.06, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.08);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      osc.stop(this.ctx.currentTime + 0.08);
    } catch (e) {}
  },

  playTool() {
    if (!this.enabled) return;
    try {
      if (!this.ctx) this.init();
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') this.ctx.resume();

      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(650, this.ctx.currentTime);
      osc.frequency.setValueAtTime(780, this.ctx.currentTime + 0.03);

      gain.gain.setValueAtTime(0.04, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.06);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      osc.stop(this.ctx.currentTime + 0.06);
    } catch (e) {}
  },

  playSuccess() {
    if (!this.enabled) return;
    try {
      if (!this.ctx) this.init();
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') this.ctx.resume();

      const notes = [523.25, 659.25, 783.99]; // C5, E5, G5
      notes.forEach((freq, i) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, this.ctx.currentTime + i * 0.07);

        gain.gain.setValueAtTime(0.06, this.ctx.currentTime + i * 0.07);
        gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + i * 0.07 + 0.18);

        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(this.ctx.currentTime + i * 0.07);
        osc.stop(this.ctx.currentTime + i * 0.07 + 0.18);
      });
    } catch (e) {}
  },

  playError() {
    if (!this.enabled) return;
    try {
      if (!this.ctx) this.init();
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') this.ctx.resume();

      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, this.ctx.currentTime);
      osc.frequency.linearRampToValueAtTime(140, this.ctx.currentTime + 0.15);

      gain.gain.setValueAtTime(0.05, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.15);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      osc.stop(this.ctx.currentTime + 0.15);
    } catch (e) {}
  },
};

function setupAudioEngine() {
  updateSoundButtonUI();
}

function toggleSoundFX() {
  audioEngine.enabled = !audioEngine.enabled;
  localStorage.setItem('harness_sound_enabled', String(audioEngine.enabled));
  updateSoundButtonUI();
  if (audioEngine.enabled) audioEngine.playSuccess();
}

function updateSoundButtonUI() {
  const btn = document.getElementById('toggleSoundBtn');
  if (!btn) return;
  if (audioEngine.enabled) {
    btn.className = 'icon-btn sound-active';
    btn.title = 'Sound FX: Enabled (Click to Mute)';
  } else {
    btn.className = 'icon-btn sound-muted';
    btn.title = 'Sound FX: Muted (Click to Enable)';
  }
}

// ==========================================================================
// SKILLS & TOOLS HUB MODULE
// ==========================================================================
// SKILLS & TOOLS HUB MODULE (Upstream AndroidHarness 3.3 Parity)
// ==========================================================================
let cachedSkills = [];
let activeSkillCategory = 'all';
let activeSkillSource = 'all';
let activeSkillStatus = 'all';
let activeEditingSkillId = null;

function setupSkillsTab() {
  const refreshBtn = document.getElementById('btnRefreshSkills');
  if (refreshBtn) refreshBtn.addEventListener('click', loadSkillsHub);

  const newSkillBtn = document.getElementById('btnCreateSkillModal');
  if (newSkillBtn) newSkillBtn.addEventListener('click', () => openSkillEditorModal(null));

  const closeCreateSkillBtn = document.getElementById('closeCreateSkillModalBtn');
  if (closeCreateSkillBtn) closeCreateSkillBtn.addEventListener('click', closeSkillEditorModal);

  const cancelCreateSkillBtn = document.getElementById('cancelCreateSkillBtn');
  if (cancelCreateSkillBtn) cancelCreateSkillBtn.addEventListener('click', closeSkillEditorModal);

  const saveSkillBtn = document.getElementById('saveCustomSkillBtn');
  if (saveSkillBtn) saveSkillBtn.addEventListener('click', handleSaveSkillEditor);

  const deleteModalBtn = document.getElementById('btnDeleteSkillModal');
  if (deleteModalBtn) {
    deleteModalBtn.addEventListener('click', () => {
      if (activeEditingSkillId) {
        handleDeleteSkill(activeEditingSkillId);
        closeSkillEditorModal();
      }
    });
  }

  const runModalBtn = document.getElementById('btnRunSkillFromModal');
  if (runModalBtn) {
    runModalBtn.addEventListener('click', () => {
      if (activeEditingSkillId) {
        closeSkillEditorModal();
        runSkillInAgent(activeEditingSkillId);
      }
    });
  }

  // Mode toggles (Preview vs Raw Editor)
  const btnPreview = document.getElementById('btnSkillViewPreview');
  const btnEditor = document.getElementById('btnSkillViewEditor');
  if (btnPreview && btnEditor) {
    btnPreview.addEventListener('click', () => switchSkillModalMode('preview'));
    btnEditor.addEventListener('click', () => switchSkillModalMode('editor'));
  }

  // Raw editor live character counter and syntax indicator
  const rawTextarea = document.getElementById('skillEditorRawText');
  if (rawTextarea) {
    rawTextarea.addEventListener('input', updateSkillEditorStats);
  }

  // Search input
  const searchInput = document.getElementById('skillsSearchInput');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      renderSkillsGrid();
    });
  }

  // Category filter tabs
  const catTabs = document.querySelectorAll('#skillsCategoryTabs .cat-pill');
  catTabs.forEach(pill => {
    pill.addEventListener('click', () => {
      catTabs.forEach(p => p.classList.remove('active'));
      pill.classList.add('active');
      activeSkillCategory = pill.dataset.cat || 'all';
      renderSkillsGrid();
    });
  });

  // Source filter tabs
  const sourceTabs = document.querySelectorAll('#skillsSourceTabs .cat-pill');
  sourceTabs.forEach(pill => {
    pill.addEventListener('click', () => {
      sourceTabs.forEach(p => p.classList.remove('active'));
      pill.classList.add('active');
      activeSkillSource = pill.dataset.source || 'all';
      renderSkillsGrid();
    });
  });

  // Status filter tabs
  const statusTabs = document.querySelectorAll('#skillsStatusTabs .cat-pill');
  statusTabs.forEach(pill => {
    pill.addEventListener('click', () => {
      statusTabs.forEach(p => p.classList.remove('active'));
      pill.classList.add('active');
      activeSkillStatus = pill.dataset.status || 'all';
      renderSkillsGrid();
    });
  });

  // Direct tool trigger buttons
  const runTestsBtn = document.getElementById('directRunTestsBtn');
  if (runTestsBtn)
    runTestsBtn.addEventListener('click', () => executeDirectTool('run_tests', {}, 'Test Suite Execution'));

  const secretScanBtn = document.getElementById('directSecretScanBtn');
  if (secretScanBtn)
    secretScanBtn.addEventListener('click', () => executeDirectTool('secret_scan', {}, 'Security & Secret Scan'));

  const codeLintBtn = document.getElementById('directCodeLintBtn');
  if (codeLintBtn)
    codeLintBtn.addEventListener('click', () => executeDirectTool('code_lint', {}, 'Code Linter Execution'));

  const sysInfoBtn = document.getElementById('directSystemInfoBtn');
  if (sysInfoBtn)
    sysInfoBtn.addEventListener('click', () => executeDirectTool('system_info', {}, 'Windows System Telemetry'));

  const closeToolOutputBtn = document.getElementById('closeDirectToolOutputBtn');
  if (closeToolOutputBtn) {
    closeToolOutputBtn.addEventListener('click', () => {
      document.getElementById('directToolOutputPanel').classList.add('hidden');
    });
  }
}

async function loadSkillsHub() {
  const container = document.getElementById('skillsGridContainer');
  if (!container) return;

  try {
    const res = await fetch('/api/skills');
    const data = await res.json();
    cachedSkills = data.skills || (Array.isArray(data) ? data : []);

    const badge = document.getElementById('skillsCountBadge');
    if (badge) badge.textContent = cachedSkills.length;

    renderSkillsGrid();
  } catch (err) {
    container.innerHTML = `<div class="empty-hint" style="color: #ef4444;">Failed to load skills: ${escapeHtml(err.message)}</div>`;
  }
}

function renderSkillsGrid() {
  const container = document.getElementById('skillsGridContainer');
  if (!container) return;

  const searchInput = document.getElementById('skillsSearchInput');
  const rawQuery = (searchInput ? searchInput.value : '').toLowerCase().trim();
  const searchTerms = rawQuery ? rawQuery.split(/\s+/).filter(Boolean) : [];

  let filtered = cachedSkills.filter(skill => {
    // Category match
    const matchCat =
      activeSkillCategory === 'all' || (skill.category || '').toLowerCase() === activeSkillCategory.toLowerCase();
    if (!matchCat) return false;

    // Source match
    const skillSource = (skill.source || (skill.origin === 'BUILT-IN' ? 'builtin' : 'custom')).toLowerCase();
    const matchSource = activeSkillSource === 'all' || skillSource === activeSkillSource.toLowerCase();
    if (!matchSource) return false;

    // Status match
    const isEnabled = skill.enabled !== false;
    if (activeSkillStatus === 'enabled' && !isEnabled) return false;
    if (activeSkillStatus === 'disabled' && isEnabled) return false;

    // Query match (every whitespace-separated term must match somewhere)
    if (searchTerms.length > 0) {
      const haystack = [
        skill.name || '',
        skill.id || '',
        skill.description || '',
        skill.category || '',
        ...(skill.tags || []),
        skill.author || '',
      ]
        .join(' ')
        .toLowerCase();

      const allMatch = searchTerms.every(term => haystack.includes(term));
      if (!allMatch) return false;
    }

    return true;
  });

  if (filtered.length === 0) {
    container.innerHTML = `<div class="empty-hint" style="grid-column: 1 / -1; padding: 40px; text-align: center;">No matching skills found.</div>`;
    return;
  }

  const categoryIcons = {
    testing: '🧪',
    security: '🛡️',
    refactoring: '🏗️',
    research: '🔍',
    windows: '🪟',
    api: '🌐',
    git: '🐙',
    custom: '⚡',
  };

  container.innerHTML = filtered
    .map(skill => {
      const icon = categoryIcons[(skill.category || '').toLowerCase()] || skill.icon || '⚡';
      const tagsHtml = (skill.tags || []).map(t => `<span class="skill-tag">${escapeHtml(t)}</span>`).join('');
      const isCustom = skill.origin === 'CUSTOM' || skill.source === 'custom';
      const isWorkspace = skill.origin === 'WORKSPACE' || skill.source === 'workspace';
      const isBuiltin = skill.source === 'builtin' || skill.origin === 'BUILT-IN';
      const isGlobal = skill.source === 'global' || skill.origin === 'GLOBAL';

      let originBadgeClass = 'builtin';
      if (isWorkspace) originBadgeClass = 'workspace';
      else if (isCustom) originBadgeClass = 'custom';
      else if (isGlobal) originBadgeClass = 'global';

      const originLabel = skill.origin || (isBuiltin ? 'BUILT-IN' : isWorkspace ? 'WORKSPACE' : 'CUSTOM');
      const isEnabled = skill.enabled !== false;
      const supportCount = (skill.linkedFiles || []).length;
      const supportBadge =
        supportCount > 0
          ? `<div style="font-size: 11px; color: var(--accent-2); display: flex; align-items: center; gap: 4px;"><span>📁</span> <span>${supportCount} supporting file${supportCount > 1 ? 's' : ''}</span></div>`
          : '';

      return `
      <div class="skill-card ${isEnabled ? '' : 'disabled'}" data-skill-id="${escapeHtml(skill.id)}">
        <div class="skill-card-top">
          <div class="skill-card-title-group">
            <div class="skill-card-icon">${icon}</div>
            <div>
              <h3 class="skill-card-name">${escapeHtml(skill.name)}</h3>
              <div class="skill-card-id">${escapeHtml(skill.id)}</div>
            </div>
          </div>
          <div class="skill-card-top-right">
            <span class="skill-origin-badge ${originBadgeClass}">${escapeHtml(originLabel)}</span>
            <label class="skill-switch" title="${isEnabled ? 'Disable skill' : 'Enable skill'}">
              <input type="checkbox" ${isEnabled ? 'checked' : ''} data-action="toggle-skill" data-id="${escapeHtml(skill.id)}" aria-label="Toggle ${escapeHtml(skill.name || skill.id)}">
              <span class="skill-switch-slider"></span>
            </label>
          </div>
        </div>
        <p class="skill-card-desc">${escapeHtml(skill.description)}</p>
        ${supportBadge}
        <div class="skill-card-tags">${tagsHtml}</div>
        <div class="skill-card-footer">
          <span class="skill-category-label">${escapeHtml(skill.category || 'General')}</span>
          <div class="skill-card-actions">
            <button class="btn-card-action" title="View or Edit Skill" data-action="open-skill-editor" data-id="${escapeHtml(skill.id)}">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="12" height="12">
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
              </svg>
              <span>View/Edit</span>
            </button>
            ${isCustom ? `<button class="btn-delete-skill" title="Delete custom skill" data-action="delete-skill" data-id="${escapeHtml(skill.id)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg></button>` : ''}
            <button class="btn-run-skill" data-action="run-skill" data-id="${escapeHtml(skill.id)}">
              <span>Run</span>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="12" height="12">
                <polygon points="5 3 19 12 5 21 5 3"/>
              </svg>
            </button>
          </div>
        </div>
      </div>
    `;
    })
    .join('');
}

async function handleToggleSkillEnabled(skillId) {
  try {
    const res = await fetch(`/api/skills/${encodeURIComponent(skillId)}/toggle`, { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      const idx = cachedSkills.findIndex(s => s.id === skillId);
      if (idx !== -1) {
        cachedSkills[idx].enabled = data.enabled;
      }
      renderSkillsGrid();
      if (audioEngine) audioEngine.playBlip();
      showToast(`Skill '${skillId}' is now ${data.enabled ? 'enabled' : 'disabled'}.`, 'info');
    } else {
      showToast(`Failed to toggle skill: ${data.error}`, 'error');
    }
  } catch (err) {
    showToast(`Error toggling skill: ${err.message}`, 'error');
  }
}

async function openSkillEditorModal(skillId = null) {
  activeEditingSkillId = skillId;
  const modal = document.getElementById('createSkillModal');
  if (!modal) return;

  const titleEl = document.getElementById('skillModalTitle');
  const badgeEl = document.getElementById('skillModalOriginBadge');
  const copyNoticeEl = document.getElementById('skillCopyNotice');
  const deleteBtn = document.getElementById('btnDeleteSkillModal');
  const runBtn = document.getElementById('btnRunSkillFromModal');
  const rawTextarea = document.getElementById('skillEditorRawText');

  // Preview elements
  const prevId = document.getElementById('skillPreviewId');
  const prevCategory = document.getElementById('skillPreviewCategory');
  const prevStatus = document.getElementById('skillPreviewStatusBadge');
  const prevDesc = document.getElementById('skillPreviewDesc');
  const prevBody = document.getElementById('skillPreviewRenderedBody');
  const prevSupportRow = document.getElementById('skillPreviewSupportRow');
  const prevSupportFiles = document.getElementById('skillPreviewSupportFiles');

  if (!skillId) {
    // New Skill Creation
    if (titleEl) titleEl.textContent = 'Create Custom Skill';
    if (badgeEl) {
      badgeEl.textContent = 'CUSTOM';
      badgeEl.className = 'skill-origin-badge custom';
    }
    if (copyNoticeEl) copyNoticeEl.classList.add('hidden');
    if (deleteBtn) deleteBtn.classList.add('hidden');
    if (runBtn) runBtn.classList.add('hidden');

    const defaultTemplate = `---
name: my-workflow
description: When to load this skill, as a clear situation or trigger.
category: custom
tags: [workflow, automation]
---

# My Workflow

## When to use
- Use when the user requests...

## Procedure
1. Step 1: Inspect...
2. Step 2: Implement minimal changes...
3. Step 3: Verify and run tests...

## Verification
- Confirm 100% test pass rate with zero regressions.
`;
    if (rawTextarea) rawTextarea.value = defaultTemplate;
    if (prevId) prevId.textContent = 'my-workflow';
    if (prevCategory) prevCategory.textContent = 'custom';
    if (prevStatus) prevStatus.textContent = 'Enabled';
    if (prevDesc) prevDesc.textContent = 'When to load this skill, as a clear situation or trigger.';
    if (prevBody) prevBody.textContent = defaultTemplate;
    if (prevSupportRow) prevSupportRow.classList.add('hidden');

    switchSkillModalMode('editor');
    updateSkillEditorStats();
    modal.classList.remove('hidden');
    return;
  }

  // Load existing skill details
  try {
    const res = await fetch(`/api/skills/${encodeURIComponent(skillId)}`);
    const skill = await res.json();
    if (skill.error) {
      showToast(skill.error, 'error');
      return;
    }

    if (titleEl) titleEl.textContent = skill.name || skill.id;
    const isBuiltin = skill.source === 'builtin' || skill.origin === 'BUILT-IN';
    const isWorkspace = skill.source === 'workspace' || skill.origin === 'WORKSPACE';
    const isCustom = skill.source === 'custom' || skill.origin === 'CUSTOM';

    let originClass = 'builtin';
    if (isWorkspace) originClass = 'workspace';
    else if (isCustom) originClass = 'custom';

    if (badgeEl) {
      badgeEl.textContent = skill.origin || (isBuiltin ? 'BUILT-IN' : isWorkspace ? 'WORKSPACE' : 'CUSTOM');
      badgeEl.className = `skill-origin-badge ${originClass}`;
    }

    if (copyNoticeEl) {
      if (isBuiltin) copyNoticeEl.classList.remove('hidden');
      else copyNoticeEl.classList.add('hidden');
    }

    if (deleteBtn) {
      if (isCustom) deleteBtn.classList.remove('hidden');
      else deleteBtn.classList.add('hidden');
    }
    if (runBtn) runBtn.classList.remove('hidden');

    // Populate preview pane
    if (prevId) prevId.textContent = skill.id;
    if (prevCategory) prevCategory.textContent = skill.category || 'General';
    if (prevStatus) prevStatus.textContent = skill.enabled !== false ? 'Enabled' : 'Disabled';
    if (prevDesc) prevDesc.textContent = skill.description || '';

    const bodyText = skill.promptTemplate || skill.rawMarkdown || '';
    if (prevBody) prevBody.textContent = bodyText;

    // Support files list
    if (prevSupportRow && prevSupportFiles) {
      const files = skill.linkedFiles || [];
      if (files.length > 0) {
        prevSupportRow.classList.remove('hidden');
        prevSupportFiles.innerHTML = files
          .map(f => `<span class="skill-support-chip" title="Supporting file">${escapeHtml(f)}</span>`)
          .join('');
      } else {
        prevSupportRow.classList.add('hidden');
        prevSupportFiles.innerHTML = '';
      }
    }

    // Populate raw editor pane
    let rawContent = skill.rawMarkdown;
    if (!rawContent) {
      if (skill.promptTemplate) {
        rawContent = `---\nname: ${skill.id}\ndescription: ${skill.description || ''}\ncategory: ${skill.category || 'general'}\n---\n\n# ${skill.name}\n\n${skill.promptTemplate}\n`;
      } else {
        rawContent = skill.description || '';
      }
    }
    if (rawTextarea) rawTextarea.value = rawContent.trim() + '\n';

    switchSkillModalMode('preview');
    updateSkillEditorStats();
    modal.classList.remove('hidden');
  } catch (err) {
    showToast(`Failed to load skill: ${err.message}`, 'error');
  }
}

function switchSkillModalMode(mode) {
  const btnPreview = document.getElementById('btnSkillViewPreview');
  const btnEditor = document.getElementById('btnSkillViewEditor');
  const previewPane = document.getElementById('skillEditorPreviewPane');
  const rawPane = document.getElementById('skillEditorRawPane');

  if (mode === 'editor') {
    if (btnEditor) btnEditor.classList.add('active');
    if (btnPreview) btnPreview.classList.remove('active');
    if (rawPane) rawPane.classList.remove('hidden');
    if (previewPane) previewPane.classList.add('hidden');
  } else {
    if (btnPreview) btnPreview.classList.add('active');
    if (btnEditor) btnEditor.classList.remove('active');
    if (previewPane) previewPane.classList.remove('hidden');
    if (rawPane) rawPane.classList.add('hidden');

    // Sync preview body from raw text using sanitized markdown
    const rawTextarea = document.getElementById('skillEditorRawText');
    const prevBody = document.getElementById('skillPreviewRenderedBody');
    if (rawTextarea && prevBody && rawTextarea.value) {
      const rendered =
        typeof renderMarkdown === 'function' ? renderMarkdown(rawTextarea.value) : escapeHtml(rawTextarea.value);
      prevBody.innerHTML = typeof DOMPurify !== 'undefined' ? DOMPurify.sanitize(rendered) : rendered;
    }
  }
}

function updateSkillEditorStats() {
  const rawTextarea = document.getElementById('skillEditorRawText');
  const counterEl = document.getElementById('skillCharCounter');
  const valMsg = document.getElementById('skillEditorValidationMsg');
  const saveBtn = document.getElementById('saveCustomSkillBtn');
  if (!rawTextarea) return;

  const len = rawTextarea.value.length;
  const MAX_USER_CHARS = 20000;
  if (counterEl) {
    counterEl.textContent = `${len.toLocaleString()} / ${MAX_USER_CHARS.toLocaleString()} characters`;
    if (len > MAX_USER_CHARS) {
      counterEl.classList.add('limit-exceeded');
    } else {
      counterEl.classList.remove('limit-exceeded');
    }
  }

  // Quick frontmatter check
  const text = rawTextarea.value.trim();
  const startsWithFm = text.startsWith('---');
  const hasClosingFm = text.slice(3).includes('---');
  const validFm = startsWithFm && hasClosingFm;

  if (valMsg) {
    if (!validFm) {
      valMsg.textContent = 'Warning: Missing opening or closing --- frontmatter block';
      valMsg.style.color = '#f59e0b';
    } else {
      valMsg.textContent = 'Valid YAML frontmatter';
      valMsg.style.color = '#10b981';
    }
  }

  if (saveBtn) {
    saveBtn.disabled = len > MAX_USER_CHARS || !validFm;
  }
}

function closeSkillEditorModal() {
  const modal = document.getElementById('createSkillModal');
  if (modal) modal.classList.add('hidden');
  activeEditingSkillId = null;
}
if (window.ModalManager) {
  window.ModalManager.registerModal('createSkillModal', closeSkillEditorModal);
}

async function handleSaveSkillEditor() {
  const rawTextarea = document.getElementById('skillEditorRawText');
  const targetSelect = document.getElementById('skillSaveTarget');
  if (!rawTextarea) return;

  const content = rawTextarea.value.trim();
  if (!content) {
    showToast('Skill content cannot be empty.', 'warning');
    return;
  }
  if (content.length > 20000) {
    showToast('Skill exceeds maximum 20,000 character limit.', 'warning');
    return;
  }

  const target = targetSelect ? targetSelect.value : 'user';

  try {
    const res = await fetch('/api/skills', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, target }),
    });
    const data = await res.json();
    if (data.success) {
      closeSkillEditorModal();
      await loadSkillsHub();
      if (audioEngine) audioEngine.playSuccess();
      showToast(`Skill '${data.skill.id}' saved successfully.`, 'success');
    } else {
      showToast(`Failed to save skill: ${data.error}`, 'error');
    }
  } catch (err) {
    showToast(`Error saving skill: ${err.message}`, 'error');
  }
}

function runSkillInAgent(skillId) {
  const chatTab = document.querySelector('.nav-tab[data-tab="chat"]');
  if (chatTab) chatTab.click();

  const composer = document.getElementById('composerInput');
  if (composer) {
    composer.value = `/skill ${skillId} `;
    composer.focus();
    composer.selectionStart = composer.selectionEnd = composer.value.length;
  }
}

async function handleDeleteSkill(skillId) {
  if (
    !(await showConfirm(`Are you sure you want to delete custom skill "${skillId}"?`, {
      title: 'Delete Skill',
      okText: 'Delete',
      danger: true,
    }))
  )
    return;
  try {
    const res = await fetch(`/api/skills/${encodeURIComponent(skillId)}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      await loadSkillsHub();
      if (audioEngine) audioEngine.playSuccess();
      showToast('Skill deleted', 'info');
    } else {
      showToast(`Failed to delete skill: ${data.error}`, 'error');
    }
  } catch (err) {
    showToast(`Error: ${err.message}`, 'error');
  }
}

async function executeDirectTool(toolName, args, title) {
  const panel = document.getElementById('directToolOutputPanel');
  const titleEl = document.getElementById('directToolOutputTitle');
  const pre = document.getElementById('directToolOutputPre');

  if (panel && titleEl && pre) {
    panel.classList.remove('hidden');
    titleEl.textContent = `Running: ${title}...`;
    pre.textContent = 'Executing tool in workspace... please wait...';
  }

  if (audioEngine) audioEngine.playTool();

  try {
    const res = await fetch('/api/tools/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: toolName, args }),
    });
    const data = await res.json();
    if (titleEl) titleEl.textContent = `${title} — Finished`;
    if (pre) {
      const output = typeof data.result === 'string' ? data.result : JSON.stringify(data.result, null, 2);
      pre.textContent = output || (data.error ? `Error: ${data.error}` : 'Success (No output returned)');
    }
    if (audioEngine) audioEngine.playSuccess();
  } catch (err) {
    if (titleEl) titleEl.textContent = `${title} — Failed`;
    if (pre) pre.textContent = `Execution Error: ${err.message}`;
    if (audioEngine) audioEngine.playError();
  }
}

// ==========================================================================
// IMPORT SKILL MODAL LOGIC
// ==========================================================================
function setupImportSkillModal() {
  const modal = document.getElementById('importSkillModal');
  const openBtn = document.getElementById('btnImportSkillModal');
  const closeBtn = document.getElementById('closeImportSkillModalBtn');
  const cancelBtn = document.getElementById('cancelImportSkillBtn');
  const submitBtn = document.getElementById('submitImportSkillBtn');
  const errorEl = document.getElementById('importSkillError');

  let importedFileContent = '';
  let importedFileName = '';
  let activeImportTab = 'file';

  if (!modal) return;

  function openModal() {
    modal.classList.remove('hidden');
    resetImportForm();
  }

  function closeModal() {
    modal.classList.add('hidden');
    resetImportForm();
  }
  if (window.ModalManager) {
    window.ModalManager.registerModal('importSkillModal', closeModal);
  }

  function resetImportForm() {
    importedFileContent = '';
    importedFileName = '';
    if (errorEl) {
      errorEl.textContent = '';
      errorEl.classList.add('hidden');
    }
    const fileInput = document.getElementById('skillFileInput');
    if (fileInput) fileInput.value = '';
    const nameEl = document.getElementById('selectedSkillFileName');
    if (nameEl) {
      nameEl.textContent = '';
      nameEl.classList.add('hidden');
    }
    const contentArea = document.getElementById('importSkillContent');
    if (contentArea) contentArea.value = '';
    const urlInput = document.getElementById('importSkillUrl');
    if (urlInput) urlInput.value = '';
    switchImportTab('file');
  }

  function switchImportTab(tabKey) {
    activeImportTab = tabKey;
    document.querySelectorAll('.import-source-tabs .cat-pill').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.importtab === tabKey);
    });
    const paneFile = document.getElementById('importPaneFile');
    const panePaste = document.getElementById('importPanePaste');
    const paneUrl = document.getElementById('importPaneUrl');
    if (paneFile) paneFile.classList.toggle('hidden', tabKey !== 'file');
    if (panePaste) panePaste.classList.toggle('hidden', tabKey !== 'paste');
    if (paneUrl) paneUrl.classList.toggle('hidden', tabKey !== 'url');
  }

  if (openBtn) openBtn.addEventListener('click', openModal);
  if (closeBtn) closeBtn.addEventListener('click', closeModal);
  if (cancelBtn) cancelBtn.addEventListener('click', closeModal);

  // Tab switching
  document.querySelectorAll('.import-source-tabs .cat-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      switchImportTab(btn.dataset.importtab);
    });
  });

  // File Upload Handlers
  const dropArea = document.getElementById('skillDropArea');
  const fileInput = document.getElementById('skillFileInput');
  const browseBtn = document.getElementById('btnBrowseSkillFile');
  const selectedName = document.getElementById('selectedSkillFileName');

  if (browseBtn && fileInput) {
    browseBtn.addEventListener('click', e => {
      e.stopPropagation();
      fileInput.click();
    });
  }

  if (dropArea && fileInput) {
    dropArea.addEventListener('click', () => fileInput.click());
    dropArea.addEventListener('dragover', e => {
      e.preventDefault();
      dropArea.style.borderColor = 'var(--primary)';
    });
    dropArea.addEventListener('dragleave', () => {
      dropArea.style.borderColor = 'var(--border-color)';
    });
    dropArea.addEventListener('drop', e => {
      e.preventDefault();
      dropArea.style.borderColor = 'var(--border-color)';
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        handleFileSelect(e.dataTransfer.files[0]);
      }
    });
  }

  if (fileInput) {
    fileInput.addEventListener('change', e => {
      if (e.target.files && e.target.files.length > 0) {
        handleFileSelect(e.target.files[0]);
      }
    });
  }

  function handleFileSelect(file) {
    importedFileName = file.name;
    if (selectedName) {
      selectedName.textContent = `Selected: ${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
      selectedName.classList.remove('hidden');
    }
    const reader = new FileReader();
    reader.onload = evt => {
      importedFileContent = evt.target.result;
    };
    reader.onerror = () => {
      showError('Failed to read file contents');
    };
    reader.readAsText(file);
  }

  function showError(msg) {
    if (errorEl) {
      errorEl.textContent = msg;
      errorEl.classList.remove('hidden');
    }
  }

  // Submit Import
  if (submitBtn) {
    submitBtn.addEventListener('click', async () => {
      if (errorEl) errorEl.classList.add('hidden');

      let payload = {};
      if (activeImportTab === 'file') {
        if (!importedFileContent) {
          showError('Please choose or drop a .json or SKILL.md file first.');
          return;
        }
        payload = { content: importedFileContent, filename: importedFileName };
      } else if (activeImportTab === 'paste') {
        const text = (
          document.getElementById('importSkillContent') ? document.getElementById('importSkillContent').value : ''
        ).trim();
        if (!text) {
          showError('Please paste your skill JSON or Markdown text.');
          return;
        }
        payload = { content: text };
      } else if (activeImportTab === 'url') {
        const url = (
          document.getElementById('importSkillUrl') ? document.getElementById('importSkillUrl').value : ''
        ).trim();
        if (!url) {
          showError('Please enter a valid remote skill URL.');
          return;
        }
        payload = { url };
      }

      submitBtn.disabled = true;
      submitBtn.textContent = 'Importing...';

      try {
        const res = await fetch('/api/skills/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (data.success && data.skill) {
          closeModal();
          await loadSkillsHub();
          if (typeof audioEngine !== 'undefined' && audioEngine) audioEngine.playSuccess();
          appendAssistantNotification(
            `⚡ **Skill Imported Successfully:** \`${data.skill.name}\` (\`${data.skill.id}\`)\nYou can now execute it using \`/skill ${data.skill.id}\` or from the Skills tab.`,
          );
        } else {
          showError(data.error || 'Failed to import skill');
          if (typeof audioEngine !== 'undefined' && audioEngine) audioEngine.playError();
        }
      } catch (err) {
        showError(`Import error: ${err.message}`);
        if (typeof audioEngine !== 'undefined' && audioEngine) audioEngine.playError();
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Import & Install Skill';
      }
    });
  }
}

// ==========================================================================
// COMMAND PALETTE MODULE (Ctrl+K Spotlight)
// ==========================================================================
let cmdPaletteState = {
  visible: false,
  selectedIndex: 0,
  items: [],
};

function setupCommandPalette() {
  window.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (cmdPaletteState.visible) {
        closeCommandPalette();
      } else {
        openCommandPalette();
      }
    }
  });

  const modal = document.getElementById('commandPaletteModal');
  if (modal) {
    modal.addEventListener('click', e => {
      if (e.target === modal) closeCommandPalette();
    });
  }

  const closeBtn = document.getElementById('closeCmdPaletteBtn');
  if (closeBtn) closeBtn.addEventListener('click', closeCommandPalette);

  const listEl = document.getElementById('cmdPaletteList');
  if (listEl) {
    listEl.addEventListener('click', e => {
      const itemEl = e.target.closest('.cmd-palette-item');
      if (itemEl && itemEl.dataset.index != null) {
        executeCommandPaletteItem(Number(itemEl.dataset.index));
      }
    });
  }

  const input = document.getElementById('cmdPaletteInput');
  if (input) {
    input.addEventListener('input', () => {
      filterCommandPaletteItems();
    });

    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (cmdPaletteState.items.length > 0) {
          cmdPaletteState.selectedIndex = (cmdPaletteState.selectedIndex + 1) % cmdPaletteState.items.length;
          renderCommandPaletteItems();
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (cmdPaletteState.items.length > 0) {
          cmdPaletteState.selectedIndex =
            (cmdPaletteState.selectedIndex - 1 + cmdPaletteState.items.length) % cmdPaletteState.items.length;
          renderCommandPaletteItems();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        executeCommandPaletteItem(cmdPaletteState.selectedIndex);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeCommandPalette();
      }
    });
  }

  // Pre-initialize registry asynchronously so first Ctrl+K is instant
  initCommandRegistry().catch(() => {});
}

let commandRegistryInstance = null;
async function initCommandRegistry() {
  if (commandRegistryInstance) return commandRegistryInstance;
  try {
    const { createCommandRegistry } = await import('../src/shared/commandRegistry.js');
    commandRegistryInstance = createCommandRegistry();
  } catch (err) {
    console.warn('[command-palette] failed to load CommandRegistry module:', err);
    return null;
  }
  window.__harnessCommandRegistry__ = commandRegistryInstance;

  const initialCommands = [
    // Navigation Targets
    {
      id: 'nav_chat',
      title: 'Switch to Chat',
      category: 'Navigation',
      icon: '💬',
      desc: 'Agent conversation view',
      keywords: ['chat', 'agent', 'talk'],
      handler: () => activateTab('chat'),
    },
    {
      id: 'nav_terminal',
      title: 'Switch to Terminal',
      category: 'Navigation',
      icon: '💻',
      desc: 'Integrated PowerShell terminal',
      keywords: ['terminal', 'cli', 'console', 'bash', 'powershell'],
      handler: () => activateTab('terminal'),
    },
    {
      id: 'nav_files',
      title: 'Switch to Files & Editor',
      category: 'Navigation',
      icon: '📁',
      desc: 'Workspace file browser and editor',
      keywords: ['files', 'editor', 'code', 'workspace'],
      handler: () => activateTab('files'),
    },
    {
      id: 'nav_diffs',
      title: 'Switch to Workspace Diffs',
      category: 'Navigation',
      icon: '🔀',
      desc: 'Git status and unstaged changes',
      keywords: ['diff', 'git', 'changes', 'staging'],
      handler: () => activateTab('diffs'),
    },
    {
      id: 'nav_browser',
      title: 'Switch to Browser Preview',
      category: 'Navigation',
      icon: '🌐',
      desc: 'Live web preview and screencast',
      keywords: ['browser', 'preview', 'web', 'viewport'],
      handler: () => activateTab('preview'),
    },
    {
      id: 'nav_skills',
      title: 'Switch to Skills & Tools Hub',
      category: 'Navigation',
      icon: '⭐',
      desc: 'Browse available skills and methodologies',
      keywords: ['skills', 'tools', 'hub'],
      handler: () => activateTab('skills'),
    },
    {
      id: 'nav_mcp',
      title: 'Switch to MCP Manager',
      category: 'Navigation',
      icon: '🔌',
      desc: 'Model Context Protocol server manager',
      keywords: ['mcp', 'servers', 'protocol'],
      handler: () => activateTab('mcp'),
    },
    {
      id: 'nav_history',
      title: 'Switch to Chat History',
      category: 'Navigation',
      icon: '📜',
      desc: 'Browse and resume previous sessions',
      keywords: ['history', 'sessions', 'archive'],
      handler: () => activateTab('history'),
    },
    {
      id: 'nav_library',
      title: 'Switch to Media Library',
      category: 'Navigation',
      icon: '🖼️',
      desc: 'Browse generated images, videos & audio',
      keywords: ['media', 'library', 'gallery', 'images', 'videos', 'audio'],
      handler: () => activateTab('library'),
    },
    {
      id: 'nav_studio',
      title: 'Switch to Media Studio',
      category: 'Navigation',
      icon: '🎬',
      desc: '3D Scene Stage, Prompt Engineer & Multi-Modal Generation Studio',
      keywords: ['studio', 'media', 'image', 'video', 'audio', '3d', 'scene', 'prompt', 'generate'],
      handler: () => activateTab('studio'),
    },
    {
      id: 'nav_doctor',
      title: 'Switch to System Diagnostics',
      category: 'Navigation',
      icon: '🩺',
      desc: 'Environment and tool diagnostics',
      keywords: ['doctor', 'diagnostics', 'health'],
      handler: () => activateTab('doctor'),
    },
    {
      id: 'nav_upstream',
      title: 'Switch to Repo Sync',
      category: 'Navigation',
      icon: '🐙',
      desc: 'Synchronize upstream repository',
      keywords: ['upstream', 'git', 'pull', 'sync', 'remote'],
      handler: () => activateTab('upstream'),
    },

    // Power Tools
    {
      id: 'tool_tests',
      title: 'Run Test Suites',
      category: 'Direct Power Tools',
      icon: '🧪',
      desc: 'Auto-detect and run workspace test suites',
      keywords: ['test', 'unit', 'e2e', 'jest', 'vitest', 'node'],
      handler: () => executeDirectTool('run_tests', {}, 'Test Suite Execution'),
    },
    {
      id: 'tool_secrets',
      title: 'Secret & Credential Audit',
      category: 'Direct Power Tools',
      icon: '🔒',
      desc: 'Scan workspace for leaked API keys and tokens',
      keywords: ['secret', 'security', 'leak', 'token', 'key'],
      handler: () => executeDirectTool('secret_scan', {}, 'Security & Secret Scan'),
    },
    {
      id: 'tool_lint',
      title: 'Code Linter Execution',
      category: 'Direct Power Tools',
      icon: '🧹',
      desc: 'Run workspace linters (ESLint, Prettier, Ruff, Clippy)',
      keywords: ['lint', 'eslint', 'format', 'prettier', 'clippy'],
      handler: () => executeDirectTool('code_lint', {}, 'Code Linter Execution'),
    },
    {
      id: 'tool_sysinfo',
      title: 'Windows System Telemetry',
      category: 'Direct Power Tools',
      icon: '💻',
      desc: 'Inspect Windows OS, CPU, RAM and hardware status',
      keywords: ['sysinfo', 'telemetry', 'hardware', 'cpu', 'memory'],
      handler: () => executeDirectTool('system_info', {}, 'Windows System Telemetry'),
    },

    // Built-in Skills
    {
      id: 'skill_tdd',
      title: 'TDD Workflow',
      category: 'Engineering Skills',
      icon: '🧪',
      desc: 'Test-driven red-green-refactor methodology',
      keywords: ['tdd', 'test', 'workflow'],
      handler: () => runSkillInAgent('tdd-workflow'),
    },
    {
      id: 'skill_sec',
      title: 'Security Audit',
      category: 'Engineering Skills',
      icon: '🛡️',
      desc: 'Inspect vulnerabilities, injection vectors, and auth flows',
      keywords: ['security', 'audit', 'vulnerability'],
      handler: () => runSkillInAgent('security-audit'),
    },
    {
      id: 'skill_perf',
      title: 'Performance Profiler',
      category: 'Engineering Skills',
      icon: '⚡',
      desc: 'Diagnose CPU/memory hotspots, I/O bottlenecks and bundles',
      keywords: ['performance', 'profile', 'memory', 'cpu'],
      handler: () => runSkillInAgent('performance-profiler'),
    },
    {
      id: 'skill_refactor',
      title: 'Code Refactoring',
      category: 'Engineering Skills',
      icon: '🏗️',
      desc: 'Clean architecture, SOLID patterns, and deduplication',
      keywords: ['refactor', 'clean', 'architecture'],
      handler: () => runSkillInAgent('code-refactoring'),
    },
    {
      id: 'skill_research',
      title: 'Web Researcher',
      category: 'Engineering Skills',
      icon: '🔍',
      desc: 'Multi-query web exploration and technical briefing',
      keywords: ['web', 'research', 'search'],
      handler: () => runSkillInAgent('web-researcher'),
    },
    {
      id: 'skill_win',
      title: 'Windows Automation',
      category: 'Engineering Skills',
      icon: '🪟',
      desc: 'PowerShell 7/5 automation, services, and registry tools',
      keywords: ['windows', 'automation', 'powershell'],
      handler: () => runSkillInAgent('windows-automation'),
    },
    {
      id: 'skill_api',
      title: 'API Craft',
      category: 'Engineering Skills',
      icon: '🌐',
      desc: 'REST, WebSocket, OpenAPI 3.1 contracts and mock design',
      keywords: ['api', 'rest', 'websocket', 'openapi'],
      handler: () => runSkillInAgent('api-craft'),
    },
    {
      id: 'skill_git',
      title: 'Git Power',
      category: 'Engineering Skills',
      icon: '🐙',
      desc: 'Branch hygiene, squash rebasing, stashes, and changelogs',
      keywords: ['git', 'power', 'rebase', 'stash'],
      handler: () => runSkillInAgent('git-power'),
    },

    // Agent Workflows
    {
      id: 'act_newchat',
      title: 'New Conversation',
      category: 'Agent Workflows',
      icon: '⚡',
      desc: 'Start a fresh agent session',
      keywords: ['new', 'chat', 'fresh', 'reset'],
      handler: () => document.getElementById('newChatBtn')?.click(),
    },
    {
      id: 'act_clearchat',
      title: 'Clear Chat History',
      category: 'Agent Workflows',
      icon: '🗑️',
      desc: 'Clear messages in active view',
      keywords: ['clear', 'empty', 'clean'],
      handler: () => clearChatHistory(),
    },
    {
      id: 'act_sessions',
      title: 'Chat Sessions & History',
      category: 'Agent Workflows',
      icon: '📜',
      desc: 'Browse, export, and resume past agent turns',
      keywords: ['history', 'sessions', 'archive'],
      handler: () => openSessionsModal(),
    },
    {
      id: 'act_split',
      title: 'Toggle Side-by-Side View',
      category: 'Agent Workflows',
      icon: '🖥️',
      desc: 'Open agent chat and browser preview concurrently',
      keywords: ['split', 'dual', 'side by side'],
      handler: () => toggleSplitMode(),
    },
    {
      id: 'act_plan',
      title: 'Toggle Plan / Act Mode',
      category: 'Agent Workflows',
      icon: '📋',
      desc: 'Switch between read-only planning and execution',
      keywords: ['plan', 'act', 'permission', 'mode'],
      handler: () => toggleAgentMode(),
    },
    {
      id: 'act_doctor',
      title: 'Run Diagnostics (/doctor)',
      category: 'Agent Workflows',
      icon: '🩺',
      desc: 'Verify PowerShell, Git, Node & Python health',
      keywords: ['doctor', 'diagnose', 'health'],
      handler: () => runDoctorCommand(),
    },
    {
      id: 'act_sound',
      title: 'Toggle Sound Effects',
      category: 'Agent Workflows',
      icon: '🔊',
      desc: 'Enable or mute synthetic audio feedback cues',
      keywords: ['sound', 'audio', 'fx', 'mute'],
      handler: () => toggleSoundFX(),
    },
    {
      id: 'act_inspector',
      title: 'Toggle Execution Inspector',
      category: 'Agent Workflows',
      icon: '🛰️',
      desc: 'Open live Timeline, Context X-Ray & Cost HUD (Ctrl+I)',
      keywords: ['inspector', 'timeline', 'xray', 'cost', 'telemetry'],
      handler: () => window.__harnessCockpit?.toggleInspector?.(),
    },
    {
      id: 'act_zen',
      title: 'Toggle Focus / Zen Mode',
      category: 'Agent Workflows',
      icon: '🎯',
      desc: 'Hide chrome for distraction-free coding (Ctrl+Shift+Z)',
      keywords: ['zen', 'focus', 'fullscreen', 'distraction'],
      handler: () => window.__harnessCockpit?.toggleZenMode?.(),
    },
    {
      id: 'act_sidebar_rail',
      title: 'Collapse / Expand Sidebar Rail',
      category: 'Agent Workflows',
      icon: '📐',
      desc: 'Switch sidebar between full labels and compact icon rail (Ctrl+\\)',
      keywords: ['sidebar', 'rail', 'collapse', 'width'],
      handler: () => window.__harnessCockpit?.toggleSidebarRail?.(),
    },
    {
      id: 'act_settings',
      title: 'Open Settings',
      category: 'Agent Workflows',
      icon: '⚙️',
      desc: 'Configure AI providers, models, API keys, and workspace',
      keywords: ['settings', 'config', 'preferences', 'models'],
      handler: () => openSettingsModal(),
    },
  ];

  for (const cmd of initialCommands) {
    commandRegistryInstance.register(cmd);
  }

  return commandRegistryInstance;
}

function getCommandPaletteRegistry() {
  if (commandRegistryInstance) return commandRegistryInstance.all();
  return [];
}

async function openCommandPalette() {
  const modal = document.getElementById('commandPaletteModal');
  const input = document.getElementById('cmdPaletteInput');
  if (!modal || !input) return;

  cmdPaletteState.visible = true;
  cmdPaletteState.selectedIndex = 0;
  modal.classList.remove('hidden');
  input.value = '';
  input.focus();

  await filterCommandPaletteItems();
}

function closeCommandPalette() {
  const modal = document.getElementById('commandPaletteModal');
  if (modal) modal.classList.add('hidden');
  cmdPaletteState.visible = false;
}
if (window.ModalManager) {
  window.ModalManager.registerModal('commandPaletteModal', closeCommandPalette);
}

function syncDynamicCommandRegistry(reg) {
  if (!reg) return;
  // Clear previously synced dynamic items before re-registering current state
  for (const existing of reg.all()) {
    if (existing.id.startsWith('dyn_skill_') || existing.id.startsWith('dyn_ws_')) {
      reg.unregister(existing.id);
    }
  }
  if (Array.isArray(cachedSkills)) {
    for (const s of cachedSkills) {
      if (!s || !s.id) continue;
      reg.register({
        id: `dyn_skill_${s.id}`,
        title: `Run Skill: ${s.name || s.id}`,
        category: s.category || 'Workspace Skills',
        icon: '⭐',
        desc: s.description || 'Execute skill workflow in chat',
        keywords: ['skill', s.id, s.name || '', s.category || ''],
        handler: () => runSkillInAgent(s.id),
      });
    }
  }
  const wsHist =
    typeof currentSettings !== 'undefined' && Array.isArray(currentSettings?.workspaceHistory)
      ? currentSettings.workspaceHistory
      : [];
  for (const wsPath of wsHist) {
    if (!wsPath) continue;
    const label = wsPath.split(/[\\/]/).filter(Boolean).pop() || wsPath;
    reg.register({
      id: `dyn_ws_${wsPath}`,
      title: `Switch Workspace: ${label}`,
      category: 'Recent Workspaces',
      icon: '📁',
      desc: wsPath,
      keywords: ['workspace', 'project', 'folder', label, wsPath],
      handler: () => {
        if (typeof switchWorkspaceTo === 'function') switchWorkspaceTo(wsPath);
      },
    });
  }
}

async function filterCommandPaletteItems() {
  const input = document.getElementById('cmdPaletteInput');
  const query = (input ? input.value : '').trim();
  const reg = await initCommandRegistry();

  if (reg) {
    syncDynamicCommandRegistry(reg);
    cmdPaletteState.items = reg.search(query);
  } else {
    cmdPaletteState.items = [];
  }

  cmdPaletteState.selectedIndex = 0;
  renderCommandPaletteItems();
}

function renderCommandPaletteItems() {
  const listEl = document.getElementById('cmdPaletteList');
  if (!listEl) return;

  if (cmdPaletteState.items.length === 0) {
    listEl.innerHTML = `<div class="empty-hint" style="padding: 24px; text-align: center;">No matching commands found.</div>`;
    return;
  }

  let html = '';
  let currentGroup = '';

  cmdPaletteState.items.forEach((item, idx) => {
    const groupName = item.category || item.group || 'Commands';
    if (groupName !== currentGroup) {
      currentGroup = groupName;
      html += `<div class="cmd-group-label">${escapeHtml(currentGroup)}</div>`;
    }

    const isActive = idx === cmdPaletteState.selectedIndex;
    html += `
      <div class="cmd-palette-item ${isActive ? 'active' : ''}" data-index="${idx}" role="option" aria-selected="${isActive ? 'true' : 'false'}">
        <div class="cmd-item-left">
          <span class="cmd-item-icon">${item.icon || '⚡'}</span>
          <div class="cmd-item-info">
            <span class="cmd-item-title">${escapeHtml(item.title)}</span>
            <span class="cmd-item-desc">${escapeHtml(item.desc || '')}</span>
          </div>
        </div>
        <div class="cmd-item-right">
          <span class="cmd-badge">Jump</span>
        </div>
      </div>
    `;
  });

  listEl.innerHTML = html;

  // Ensure active item is visible in scroll
  const activeEl = listEl.querySelector('.cmd-palette-item.active');
  if (activeEl) {
    activeEl.scrollIntoView({ block: 'nearest' });
  }
}

function executeCommandPaletteItem(index) {
  const item = cmdPaletteState.items[index];
  if (!item) return;
  closeCommandPalette();
  if (commandRegistryInstance) {
    commandRegistryInstance.execute(item.id);
  } else if (typeof item.handler === 'function') {
    item.handler();
  } else if (typeof item.action === 'function') {
    item.action();
  }
}
