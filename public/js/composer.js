// Slash Commands and Autocomplete State
const SLASH_COMMANDS = [
  { cmd: '/image', title: 'Generate Image', desc: 'Create images, artwork, photos and graphics from text prompt' },
  { cmd: '/video', title: 'Generate Video', desc: 'Generate cinematic video scenes and animations from text prompt' },
  { cmd: '/test', title: 'Run Workspace Tests', desc: 'Auto-detect and execute unit/integration test suites' },
  { cmd: '/review', title: 'Code Review Persona', desc: 'Perform deep architectural & security code review' },
  { cmd: '/skill', title: 'Execute Skill', desc: 'Load specialized methodology from the Skills Library' },
  { cmd: '/research', title: 'Web Research', desc: 'Execute live research across documentation and web' },
  { cmd: '/init', title: 'Initialize AGENTS.md', desc: 'Scan workspace & generate tailored rules' },
  {
    cmd: '/compact',
    title: 'Compact Context',
    desc: 'Auto-compact older context via Tiered Sieve Memory (lossless archive)',
  },
  {
    cmd: '/autocompact',
    title: 'Auto-Compaction Threshold',
    desc: 'Inspect or configure the auto-compaction trigger threshold (e.g. 64k, 120k, auto)',
  },
  { cmd: '/tiered', title: 'Tiered Memory', desc: 'Show lossless archive, epoch summaries & fact ledger stats' },
  { cmd: '/undo', title: 'Undo Agent Turn', desc: 'Rollback files modified during last agent turn' },
  { cmd: '/doctor', title: 'Run Diagnostics', desc: 'Verify Windows PowerShell, Git, Node & Python' },
  { cmd: '/plan', title: 'Toggle Plan Mode', desc: 'Switch between Act mode and Plan mode' },
  { cmd: '/repomap', title: 'Workspace Repo Map', desc: 'Display workspace file & folder structure' },
  { cmd: '/cost', title: 'Token & Cost Stats', desc: 'Inspect context usage and estimates' },
  { cmd: '/clear', title: 'Clear History', desc: 'Clear conversation chat history' },
  { cmd: '/help', title: 'Help & Shortcuts', desc: 'List all commands and developer tips' },
  {
    cmd: '/goal',
    title: 'Set Autonomous Goal',
    desc: 'Work across turns until an independent check (and optional test command) passes',
  },
  {
    cmd: '/caveman',
    title: 'Caveman Reply Mode',
    desc: 'Set response verbosity: /caveman off | lite | full | ultra',
  },
  {
    cmd: '/btw',
    title: 'Quick Side Question',
    desc: 'Ask a side question without disturbing the current conversation',
  },
];

// Conversation Type State & Manager
const CONV_TYPES = {
  auto: {
    id: 'auto',
    label: 'Auto',
    icon: '✨',
    placeholder: 'Ask a question, describe a task, or type / for commands...',
    btnText: 'Send message (Enter)',
  },
  chat: {
    id: 'chat',
    label: 'Chat',
    icon: '💬',
    placeholder: 'Ask a question or request code changes (Pure Chat & Code)...',
    btnText: 'Send message (Enter)',
  },
  image: {
    id: 'image',
    label: 'Image',
    icon: '🖼️',
    placeholder: 'Describe the image, photo, or visual artwork to generate...',
    btnText: 'Generate Image 🖼️',
  },
  video: {
    id: 'video',
    label: 'Video',
    icon: '🎬',
    placeholder: 'Describe the video scene, motion, or animation to generate...',
    btnText: 'Generate Video 🎬',
  },
  audio: {
    id: 'audio',
    label: 'Audio',
    icon: '🎵',
    placeholder: 'Enter speech script or audio prompt to synthesize...',
    btnText: 'Generate Audio 🎵',
  },
};

let currentConvType = 'auto';

function getCurrentConversationType() {
  return currentConvType;
}

function setConversationType(type, silent = false) {
  if (!CONV_TYPES[type]) type = 'auto';
  currentConvType = type;
  if (typeof currentSettings !== 'undefined' && currentSettings && typeof currentSettings === 'object') {
    currentSettings.conversationType = type;
  }

  // Header pill update
  const pillIcon = document.querySelector('#convTypePickerBtn .conv-type-icon');
  const pillText = document.getElementById('currentConvTypeText');
  if (pillIcon) pillIcon.textContent = CONV_TYPES[type].icon;
  if (pillText) pillText.textContent = CONV_TYPES[type].label;

  // Composer bar buttons
  const bar = document.getElementById('composerConvTypeBar');
  if (bar) {
    bar.querySelectorAll('.conv-type-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.type === type);
    });
  }

  // Textarea placeholder & send button label
  const textarea = document.getElementById('composerInput');
  if (textarea && !textarea.value.trim()) {
    textarea.placeholder = CONV_TYPES[type].placeholder;
  }
  const sendBtn = document.getElementById('sendBtn');
  if (sendBtn && typeof isAgentRunning !== 'undefined' && !isAgentRunning) {
    sendBtn.title = CONV_TYPES[type].btnText;
  }

  if (!silent && typeof showToast === 'function') {
    showToast(`Switched conversation mode to ${CONV_TYPES[type].icon} ${CONV_TYPES[type].label}`, 'info');
  }
}

function cycleConversationType() {
  const types = ['auto', 'chat', 'image', 'video', 'audio'];
  const curIdx = types.indexOf(currentConvType);
  const nextType = types[(curIdx + 1) % types.length];
  setConversationType(nextType);
}

window.ConvTypeManager = {
  getCurrentConversationType,
  setConversationType,
  cycleConversationType,
  CONV_TYPES,
};

let cachedWorkspaceFiles = [];
let autocompleteState = {
  visible: false,
  mode: null, // 'slash' | 'file'
  query: '',
  selectedIndex: 0,
  items: [],
  slashFilter: 'all', // 'all' | 'commands' | 'skills'
  slashMatchStart: 0,
  slashMatchEnd: 0,
};

async function refreshWorkspaceFilesList() {
  try {
    const res = await fetch('/api/files?recursive=true');
    const data = await res.json();
    const list = data.entries || data.matches || (Array.isArray(data) ? data : []);
    cachedWorkspaceFiles = list
      .map(m => (typeof m === 'string' ? m : m.path || m.name || m.file || ''))
      .map(p => p.replace(/\\/g, '/'))
      .filter(Boolean);
  } catch (e) {}
}

function applyContextUsageUpdate(payload) {
  if (!payload) return;
  const total = payload.total ?? payload.estimatedTokens ?? 0;
  const limit = payload.limit ?? payload.maxTokens ?? 128000;
  const pct = Math.max(0, Math.min(100, payload.utilizationPct ?? Math.round((total / limit) * 100)));

  const prog = document.getElementById('contextRadialProg');
  const txt = document.getElementById('contextMeterText');
  const badge = document.getElementById('contextMeterBadge');
  const strokeColor = pct >= 80 ? '#ef4444' : pct >= 60 ? '#f59e0b' : '#10b981';

  if (prog) {
    prog.setAttribute('stroke-dasharray', `${pct.toFixed(1)}, 100`);
    prog.style.stroke = strokeColor;
  }
  if (txt) {
    txt.textContent = `${Math.round(pct)}%`;
  }
  if (badge) {
    badge.title = `Context Utilization: ${Math.round(pct)}% (${total.toLocaleString()} / ${limit.toLocaleString()} tokens) · Click for breakdown`;
  }

  // Update Popover elements if open
  const popoverUsed = document.getElementById('popoverUsedTokens');
  const popoverBar = document.getElementById('popoverProgBar');
  const popoverMsg = document.getElementById('popoverMsgTokens');
  const popoverSys = document.getElementById('popoverSysTokens');
  const popoverTool = document.getElementById('popoverToolTokens');

  if (popoverUsed) popoverUsed.textContent = `${total.toLocaleString()} / ${limit.toLocaleString()} tokens (${pct}%)`;
  if (popoverBar) {
    popoverBar.style.width = `${pct}%`;
    popoverBar.style.background = strokeColor;
  }
  if (popoverMsg) popoverMsg.textContent = `${(payload.messagesTokens || 0).toLocaleString()} tok`;
  if (popoverSys) popoverSys.textContent = `${(payload.systemTokens || 0).toLocaleString()} tok`;
  if (popoverTool) popoverTool.textContent = `${(payload.toolsTokens || 0).toLocaleString()} tok`;
}

async function updateContextStats() {
  try {
    const res = await fetch('/api/history/stats');
    const data = await res.json();
    const fill = document.getElementById('gaugeBarFill');
    const text = document.getElementById('gaugeText');
    const undoBtn = document.getElementById('undoLastTurnBtn');

    if (data.breakdown) {
      applyContextUsageUpdate(data.breakdown);
    } else {
      applyContextUsageUpdate({
        total: data.estimatedTokens,
        limit: data.maxTokens,
        utilizationPct: data.percentUsed,
      });
    }

    const popoverThresh = document.getElementById('popoverThresholdTokens');
    if (popoverThresh && data.autoCompact) {
      const eth = data.autoCompact.effectiveThreshold || Math.floor((data.maxTokens || 128000) * 0.8);
      const pct = Math.round((eth / (data.maxTokens || 128000)) * 100);
      popoverThresh.textContent = `${pct}% (${eth.toLocaleString()} tok)`;
    }

    if (fill && text) {
      const pct = Math.max(2, Math.min(100, data.percentUsed || 0));
      fill.style.width = `${pct}%`;
      if (pct >= 80) fill.style.background = '#ef4444';
      else if (pct >= 50) fill.style.background = '#f59e0b';
      else fill.style.background = '#10b981';

      const tokenK = (data.estimatedTokens / 1000).toFixed(1);
      text.textContent = `~${tokenK}k / 128k (${data.percentUsed}%)`;
    }

    const pill = document.getElementById('contextLivePill');
    if (pill) {
      const pct = data.percentUsed || 0;
      const tokenK = ((data.estimatedTokens || 0) / 1000).toFixed(1);
      pill.textContent = `~${tokenK}k tok · ${pct}%`;
      pill.classList.remove('hidden');
      pill.style.color = pct >= 80 ? '#ef4444' : pct >= 50 ? '#f59e0b' : '#10b981';
      pill.title = `Estimated context: ${pct}% of 128k tokens`;
    }

    if (undoBtn) {
      if (data.canUndo) {
        undoBtn.classList.remove('disabled');
        undoBtn.style.opacity = '1';
        undoBtn.title = `Undo last turn (${(data.lastModifiedFiles || []).length} file changes recorded)`;
      } else {
        undoBtn.classList.add('disabled');
        undoBtn.style.opacity = '0.6';
        undoBtn.title = 'No file changes recorded to undo';
      }
    }

    // Tiered Sieve Memory badge — reflects the lossless archive, warm epochs,
    // and the fact ledger for the current session.
    if (typeof currentSessionId !== 'undefined') {
      const tieredRes = await fetch(`/api/history/tiered/stats?sessionId=${encodeURIComponent(currentSessionId)}`);
      const tiered = await tieredRes.json();
      const badge = document.getElementById('tieredMemoryBadge');
      const label = document.getElementById('tieredBadgeLabel');
      if (badge && label && tiered.success && tiered.memory) {
        const m = tiered.memory;
        label.textContent = `${m.archivedMessages} archived · ${m.epochCount} epochs · ${m.factCount} facts`;
        badge.style.display = 'inline-flex';
        badge.title =
          `Tiered Sieve Memory (session: ${m.sessionId})\n` +
          `Lossless archive: ${m.archivedMessages} messages\n` +
          `Warm epoch summaries: ${m.epochCount}\n` +
          `Fact ledger: ${m.factCount}\n` +
          `Soft limit: ${m.softLimit} tokens · Hard limit: ${m.hardLimit}\n` +
          (m.lastCompactAt
            ? `Last auto-compaction: ${new Date(m.lastCompactAt).toLocaleTimeString()}`
            : 'No auto-compaction yet');
      }
    }
  } catch (e) {}
}

function renderAutocompletePopover() {
  const popover = document.getElementById('autocompletePopover');
  const list = document.getElementById('autocompleteList');
  const title = document.getElementById('autocompleteTitle');
  const chipsWrap = document.getElementById('autocompleteFilterChips');

  if (!autocompleteState.visible || autocompleteState.items.length === 0) {
    popover.classList.add('hidden');
    if (chipsWrap) chipsWrap.classList.add('hidden');
    return;
  }

  title.textContent = autocompleteState.mode === 'slash' ? 'Slash Commands & Skills' : 'Workspace Files (@)';
  if (chipsWrap) {
    chipsWrap.classList.toggle('hidden', autocompleteState.mode !== 'slash');
    chipsWrap.querySelectorAll('.ac-chip').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.acFilter === autocompleteState.slashFilter);
    });
  }
  list.innerHTML = '';

  autocompleteState.items.forEach((item, index) => {
    const el = document.createElement('div');
    el.className = `autocomplete-item ${index === autocompleteState.selectedIndex ? 'active' : ''}`;

    if (autocompleteState.mode === 'slash') {
      const icon = item.kind === 'skill' ? '🧩' : '⚡';
      el.innerHTML = `
        <div class="autocomplete-item-left">
          <span class="autocomplete-item-icon">${icon}</span>
          <span style="font-weight: 600;">${escapeHtml(item.cmd)}</span>
          <span class="autocomplete-item-desc">${escapeHtml(item.desc)}</span>
        </div>
      `;
    } else {
      el.innerHTML = `
        <div class="autocomplete-item-left">
          <span class="autocomplete-item-icon">📄</span>
          <span>${escapeHtml(item)}</span>
        </div>
      `;
    }

    el.addEventListener('mousedown', e => {
      e.preventDefault();
      applyAutocompleteItem(index);
    });

    list.appendChild(el);
  });

  popover.classList.remove('hidden');

  const activeEl = list.children[autocompleteState.selectedIndex];
  if (activeEl) {
    activeEl.scrollIntoView({ block: 'nearest' });
  }
}

function applyAutocompleteItem(index) {
  const textarea = document.getElementById('composerInput');
  const val = textarea.value;
  const item = autocompleteState.items[index];
  if (!item) return;

  if (autocompleteState.mode === 'slash') {
    const start = autocompleteState.slashMatchStart ?? 0;
    const end = autocompleteState.slashMatchEnd ?? val.length;
    const before = val.slice(0, start);
    const after = val.slice(end).replace(/^\s*/, '');
    const cmdText = item.kind === 'skill' ? `/skill ${item.skillId} ` : `${item.cmd} `;
    // Place slash command cleanly at start if mid-sentence or inline, preserving surrounding text
    if (before.trim()) {
      const combinedRest = `${before.trimEnd()} ${after}`.trim();
      textarea.value = `${cmdText}${combinedRest}`;
    } else {
      textarea.value = `${cmdText}${after}`;
    }
    textarea.focus();
  } else if (autocompleteState.mode === 'file') {
    const cursorPos = textarea.selectionStart;
    const textBefore = val.slice(0, cursorPos);
    const textAfter = val.slice(cursorPos);
    const atIdx = textBefore.lastIndexOf('@');
    if (atIdx !== -1) {
      textarea.value = textBefore.slice(0, atIdx) + `@${item} ` + textAfter;
      textarea.selectionStart = textarea.selectionEnd = atIdx + item.length + 2;
      textarea.focus();
    }
  }

  autocompleteState.visible = false;
  renderAutocompletePopover();
}

function getSlashCatalogItems() {
  const cmdItems = SLASH_COMMANDS.map(c => ({ ...c, kind: 'command' }));
  const skillItems = Array.isArray(window.__cachedSkillsList)
    ? window.__cachedSkillsList
        .filter(s => s && s.enabled !== false)
        .map(s => ({
          cmd: `/${s.id}`,
          skillId: s.id,
          title: s.name || s.id,
          desc: s.description || 'Workspace/User Skill',
          kind: 'skill',
        }))
    : [];
  const all = [...cmdItems, ...skillItems];
  if (autocompleteState.slashFilter === 'commands') return all.filter(i => i.kind === 'command');
  if (autocompleteState.slashFilter === 'skills') return all.filter(i => i.kind === 'skill');
  return all;
}

/**
 * Find a `/word` token immediately before the cursor, ignoring filesystem paths or URLs.
 */
function findSlashTokenAtCursor(val, cursorPos) {
  const before = val.slice(0, cursorPos);
  const m = /(?:^|[\s])(\/[a-z0-9_-]*)$/i.exec(before);
  if (!m) return null;
  const token = m[1];
  const tokenStart = before.length - token.length;
  // Ignore URLs (`https://...`) or Windows/Unix multi-segment paths (`/sdcard/foo`)
  if (tokenStart > 0 && /[:\\/]/.test(before[tokenStart - 1])) return null;
  return { query: token.slice(1).toLowerCase(), start: tokenStart, end: cursorPos };
}

// Composer & Chat
function setupComposer() {
  const textarea = document.getElementById('composerInput');
  const sendBtn = document.getElementById('sendBtn');
  const stopBtn = document.getElementById('stopAgentBtn');
  const undoBtn = document.getElementById('undoLastTurnBtn');
  const compactBtn = document.getElementById('compactHistoryBtn');
  const initAgentsBtn = document.getElementById('initAgentsBtn');
  const modeToggleBtn = document.getElementById('composerModeToggleBtn');
  const copyConversationBtn = document.getElementById('copyConversationBtn');

  // Textarea auto-resize
  const autoResizeComposer = () => {
    requestAnimationFrame(() => {
      textarea.style.height = 'auto';
      const newHeight = Math.max(44, Math.min(textarea.scrollHeight, 220));
      textarea.style.height = newHeight + 'px';
    });
  };
  textarea.addEventListener('input', autoResizeComposer);
  textarea.addEventListener('focus', autoResizeComposer);
  autoResizeComposer();

  // Filter chip clicks inside slash menu
  const chipsWrap = document.getElementById('autocompleteFilterChips');
  if (chipsWrap && !chipsWrap._bound) {
    chipsWrap._bound = true;
    chipsWrap.addEventListener('mousedown', e => {
      const chip = e.target.closest('.ac-chip');
      if (!chip) return;
      e.preventDefault();
      autocompleteState.slashFilter = chip.dataset.acFilter || 'all';
      textarea.dispatchEvent(new Event('input'));
    });
  }

  // Warm cached skills for slash autocomplete
  if (!window.__cachedSkillsList) {
    fetch('/api/skills')
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (d && Array.isArray(d.skills)) window.__cachedSkillsList = d.skills;
      })
      .catch(() => {});
  }

  // Input listener for Autocomplete triggers (/ anywhere at cursor, and @)
  textarea.addEventListener('input', () => {
    const val = textarea.value;
    const cursorPos = textarea.selectionStart;
    const textBefore = val.slice(0, cursorPos);

    const slashHit = findSlashTokenAtCursor(val, cursorPos);
    if (slashHit) {
      const query = slashHit.query;
      const filtered = getSlashCatalogItems().filter(
        c =>
          c.cmd.toLowerCase().includes('/' + query) ||
          (c.title || '').toLowerCase().includes(query) ||
          (c.desc || '').toLowerCase().includes(query),
      );
      if (filtered.length > 0) {
        autocompleteState.visible = true;
        autocompleteState.mode = 'slash';
        autocompleteState.items = filtered;
        autocompleteState.selectedIndex = 0;
        autocompleteState.slashMatchStart = slashHit.start;
        autocompleteState.slashMatchEnd = slashHit.end;
        renderAutocompletePopover();
        return;
      }
    }

    const atIdx = textBefore.lastIndexOf('@');
    if (atIdx !== -1) {
      const query = textBefore.slice(atIdx + 1).toLowerCase();
      if (!query.includes(' ') && !query.includes('\n')) {
        const filtered = cachedWorkspaceFiles.filter(f => f.toLowerCase().includes(query)).slice(0, 15);
        if (filtered.length > 0) {
          autocompleteState.visible = true;
          autocompleteState.mode = 'file';
          autocompleteState.items = filtered;
          autocompleteState.selectedIndex = 0;
          renderAutocompletePopover();
          return;
        }
      }
    }

    autocompleteState.visible = false;
    renderAutocompletePopover();
  });

  textarea.addEventListener('keydown', e => {
    // Intercept keyboard navigation when popover is open
    if (autocompleteState.visible && autocompleteState.items.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        autocompleteState.selectedIndex = (autocompleteState.selectedIndex + 1) % autocompleteState.items.length;
        renderAutocompletePopover();
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        autocompleteState.selectedIndex =
          (autocompleteState.selectedIndex - 1 + autocompleteState.items.length) % autocompleteState.items.length;
        renderAutocompletePopover();
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.ctrlKey && !e.metaKey)) {
        e.preventDefault();
        applyAutocompleteItem(autocompleteState.selectedIndex);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        autocompleteState.visible = false;
        renderAutocompletePopover();
        return;
      }
    }

    if (e.key === 'Enter') {
      if (e.shiftKey) {
        // Shift+Enter creates a newline
        return;
      }
      e.preventDefault();
      handleSendPrompt();
    }
  });

  sendBtn.addEventListener('click', handleSendPrompt);
  if (stopBtn) {
    stopBtn.addEventListener('click', () => {
      if (typeof handleStopAgent === 'function') {
        handleStopAgent();
      }
    });
  }

  // Quick Action Buttons
  if (undoBtn) undoBtn.addEventListener('click', runUndoTurnCommand);
  if (compactBtn) compactBtn.addEventListener('click', runCompactHistoryCommand);
  if (initAgentsBtn) initAgentsBtn.addEventListener('click', runInitAgentsCommand);
  if (modeToggleBtn) modeToggleBtn.addEventListener('click', toggleAgentMode);
  if (copyConversationBtn) copyConversationBtn.addEventListener('click', copyConversationText);

  const subagentBtn = document.getElementById('subagentBtn');
  if (subagentBtn) subagentBtn.addEventListener('click', spawnSubagent);

  // Quick Chips
  document.querySelectorAll('.chip-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      textarea.value = btn.dataset.prompt;
      handleSendPrompt();
    });
  });

  // Conversation Type Switcher wiring
  const convTypePickerBtn = document.getElementById('convTypePickerBtn');
  if (convTypePickerBtn) {
    convTypePickerBtn.addEventListener('click', cycleConversationType);
  }
  const convBar = document.getElementById('composerConvTypeBar');
  if (convBar) {
    convBar.querySelectorAll('.conv-type-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        setConversationType(btn.dataset.type);
      });
    });
  }

  setupContextMeter();
}

// Slash Command Actions
async function runInitAgentsCommand() {
  const container = document.getElementById('chatMessages');
  const tempRow = document.createElement('div');
  tempRow.className = 'chatgpt-message assistant';
  tempRow.innerHTML = `<div class="chatgpt-bubble"><div class="chatgpt-bubble-content">⚙️ Scanning workspace and generating <code>AGENTS.md</code>...</div></div>`;
  container.appendChild(tempRow);
  container.scrollTop = container.scrollHeight;

  try {
    const res = await fetch('/api/agents/init', { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      tempRow.querySelector('.chatgpt-bubble-content').innerHTML = `
        <div style="border-left: 3px solid #10b981; padding-left: 10px;">
          <h3 style="color: #10b981; margin: 0 0 6px 0;">✅ AGENTS.md Generated Successfully</h3>
          <p>Created <code>AGENTS.md</code> in workspace root with detected tech stack rules.</p>
          <pre><code class="language-markdown">${escapeHtml(data.content)}</code></pre>
          <p style="margin-top: 8px; font-size: 12px; color: #94a3b8;">Windows Harness will automatically include these rules in all future agent prompts.</p>
        </div>
      `;
      loadFilesTree();
      refreshWorkspaceFilesList();
    } else {
      tempRow.querySelector('.chatgpt-bubble-content').innerHTML =
        `<p style="color: #ef4444;">Failed to generate AGENTS.md: ${escapeHtml(data.error)}</p>`;
    }
  } catch (err) {
    tempRow.querySelector('.chatgpt-bubble-content').innerHTML =
      `<p style="color: #ef4444;">Error: ${escapeHtml(err.message)}</p>`;
  }
  updateContextStats();
}

async function runCompactHistoryCommand() {
  const container = document.getElementById('chatMessages');
  const tempRow = document.createElement('div');
  tempRow.className = 'chatgpt-message assistant';
  tempRow.innerHTML = `<div class="chatgpt-bubble"><div class="chatgpt-bubble-content">🧠 Compacting conversation with Tiered Sieve Memory...</div></div>`;
  container.appendChild(tempRow);
  container.scrollTop = container.scrollHeight;

  try {
    const body = { sessionId: currentSessionId };
    const res = await fetch('/api/history/tiered/compact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (data.success) {
      const u = data.utilization || {};
      if (data.compacted) {
        const epochs = data.compaction?.newEpochs ?? 0;
        const facts = data.compaction?.newFacts ?? 0;
        tempRow.querySelector('.chatgpt-bubble-content').innerHTML = `
          <div style="border-left: 3px solid #6366f1; padding-left: 10px;">
            <h4 style="color: #a5b4fc; margin: 0 0 4px 0;">🧠 Tiered Memory Compacted</h4>
            <p>Auto-generated <strong>${epochs}</strong> epoch summary${epochs === 1 ? '' : 's'} and extracted <strong>${facts}</strong> durable fact${facts === 1 ? '' : 's'}.</p>
            <p style="font-size: 11px; color: #94a3b8;">Full conversation retained losslessly in the cold archive. Resident window now ~${u.utilizationPct ?? '?'}% of hard limit.</p>
          </div>
        `;
      } else {
        tempRow.querySelector('.chatgpt-bubble-content').innerHTML =
          `<p>Conversation is under the compaction threshold — resident context is healthily sized (< ${u.softLimit ?? '?'} tokens).</p>`;
      }
    } else {
      tempRow.querySelector('.chatgpt-bubble-content').innerHTML =
        `<p style="color: #ef4444;">Compact error: ${escapeHtml(data.error)}</p>`;
    }
  } catch (err) {
    // Fallback to the legacy micro-compaction endpoint if tiered route is unavailable.
    try {
      const legacy = await fetch('/api/history/compact', { method: 'POST' });
      const data = await legacy.json();
      if (data.success && data.compactedCount > 0) {
        tempRow.querySelector('.chatgpt-bubble-content').innerHTML = `
          <div style="border-left: 3px solid #6366f1; padding-left: 10px;">
            <h4 style="color: #a5b4fc; margin: 0 0 4px 0;">⚡ Legacy context compacted</h4>
            <p>Compacted <strong>${data.compactedCount}</strong> older tool responses (~${data.tokensSavedEst} tokens saved).</p>
          </div>
        `;
      } else {
        tempRow.querySelector('.chatgpt-bubble-content').innerHTML =
          `<p>History is already compact under the legacy path.</p>`;
      }
    } catch (err2) {
      tempRow.querySelector('.chatgpt-bubble-content').innerHTML =
        `<p style="color: #ef4444;">Error: ${escapeHtml(err.message)}</p>`;
    }
  }
  updateContextStats();
}

async function runAutoCompactCommand(commandText = '/autocompact') {
  const container = document.getElementById('chatMessages');
  const tempRow = document.createElement('div');
  tempRow.className = 'chatgpt-message assistant';
  tempRow.innerHTML = `<div class="chatgpt-bubble"><div class="chatgpt-bubble-content">⚙️ Processing autocompact configuration...</div></div>`;
  container.appendChild(tempRow);
  container.scrollTop = container.scrollHeight;

  const parts = commandText.trim().split(/\s+/);
  const arg = parts.slice(1).join(' ').trim();

  try {
    if (!arg) {
      // Query current threshold
      const res = await fetch('/api/history/autocompact');
      const data = await res.json();
      const cfgLabel = data.configured > 0 ? `${data.configured.toLocaleString()} tokens` : 'auto (80% default)';
      tempRow.querySelector('.chatgpt-bubble-content').innerHTML = `
        <div style="border-left: 3px solid #6366f1; padding-left: 10px;">
          <h4 style="color: #a5b4fc; margin: 0 0 4px 0;">⚙️ Auto-Compaction Configuration</h4>
          <p>Effective threshold: <strong>${data.effectiveThreshold.toLocaleString()} tokens</strong> (${data.pctOfLimit}% of ${data.maxTokens.toLocaleString()} ceiling).</p>
          <p style="font-size: 11px; color: #94a3b8;">Configured value: <code>${cfgLabel}</code>. To change, type <code>/autocompact &lt;tokens&gt;</code> (e.g. <code>/autocompact 64k</code>, <code>/autocompact 120k</code>, or <code>/autocompact auto</code>).</p>
        </div>
      `;
    } else {
      // Set new threshold
      const res = await fetch('/api/history/autocompact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: arg }),
      });
      const data = await res.json();
      if (data.success) {
        const cfgLabel = data.configured > 0 ? `${data.configured.toLocaleString()} tokens` : 'auto (80% default)';
        tempRow.querySelector('.chatgpt-bubble-content').innerHTML = `
          <div style="border-left: 3px solid #10b981; padding-left: 10px;">
            <h4 style="color: #10b981; margin: 0 0 4px 0;">✅ Auto-Compaction Threshold Updated</h4>
            <p>New threshold: <strong>${data.effectiveThreshold.toLocaleString()} tokens</strong> (${data.pctOfLimit}% of ceiling).</p>
            <p style="font-size: 11px; color: #94a3b8;">Setting saved: <code>${cfgLabel}</code>. Background runs will automatically summarize when context reaches this threshold.</p>
          </div>
        `;
        updateContextStats();
      } else {
        tempRow.querySelector('.chatgpt-bubble-content').innerHTML = `
          <p style="color: #ef4444;">Autocompact error: ${escapeHtml(data.error)}</p>
        `;
      }
    }
  } catch (err) {
    tempRow.querySelector('.chatgpt-bubble-content').innerHTML = `
      <p style="color: #ef4444;">Error: ${escapeHtml(err.message)}</p>
    `;
  }
}

/**
 * Subagent — spawn a parallel opencode run to handle a task independently.
 * Uses the same `subagent_run` tool the agent can call, but exposed as a
 * one-click UI button. Respects the subagents-enabled setting and reports
 * progress inline in the chat.
 */
async function spawnSubagent() {
  const settingAllowSubagents = document.getElementById('settingAllowSubagents');
  if (settingAllowSubagents && !settingAllowSubagents.checked) {
    showToast('Subagents are disabled in Settings → Autonomy & General. Enable "Allow Subagents" first.', 'warning');
    return;
  }

  const task = await showPrompt('Describe the task for the sub-agent (it runs in parallel via opencode):', {
    title: 'Spawn Subagent',
    placeholder: 'e.g. Generate a unit test for server/lib/backup.js',
    multiLine: true,
  });
  if (!task || !task.trim()) return;

  const container = document.getElementById('chatMessages');
  const card = document.createElement('div');
  card.className = 'chatgpt-message assistant';
  card.id = 'subagentProgressCard';
  const escapedTask = escapeHtml(task.trim());
  card.innerHTML = `
    <div class="chatgpt-bubble">
      <div class="chatgpt-tag-badge">🛠️ Subagent · running</div>
      <div class="chatgpt-bubble-content">
        <div style="font-size:12px; color:#94a3b8; margin-bottom:6px;">Task: ${escapedTask}</div>
        <div class="subagent-progress">⏳ Spawning sub-agent…</div>
      </div>
    </div>
  `;
  container.appendChild(card);
  container.scrollTop = container.scrollHeight;

  try {
    const res = await fetch('/api/tools/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'subagent_run', args: { task: task.trim() } }),
    });
    const data = await res.json();
    const bodyEl = card.querySelector('.chatgpt-bubble-content');
    if (data.success && data.result && data.result.success) {
      bodyEl.innerHTML = `
        <div style="font-size:12px; color:#94a3b8; margin-bottom:6px;">Task: ${escapedTask}</div>
        <div class="subagent-progress" style="color:#10b981;">✅ Sub-agent finished (exit ${data.result.exitCode})</div>
        <pre class="subagent-output">${escapeHtml((data.result.output || '').slice(0, 4000))}</pre>
      `;
      showToast('Subagent completed', 'success');
    } else {
      const err = (data.result && data.result.error) || data.error || 'Subagent failed';
      bodyEl.innerHTML = `
        <div style="font-size:12px; color:#94a3b8; margin-bottom:6px;">Task: ${escapedTask}</div>
        <div class="subagent-progress" style="color:#ef4444;">⚠️ ${escapeHtml(String(err))}</div>
      `;
      showToast(err, 'error');
    }
  } catch (err) {
    const bodyEl = card.querySelector('.chatgpt-bubble-content');
    if (bodyEl) bodyEl.innerHTML = `<p style="color:#ef4444;">Error: ${escapeHtml(err.message)}</p>`;
    showToast(err.message, 'error');
  }
  container.scrollTop = container.scrollHeight;
}
window.spawnSubagent = spawnSubagent;

function setupContextMeter() {
  const badge = document.getElementById('contextMeterBadge');
  const popover = document.getElementById('contextUsagePopover');
  const closeBtn = document.getElementById('closeContextPopoverBtn');
  const compactNowBtn = document.getElementById('popoverCompactNowBtn');
  const setAutoBtn = document.getElementById('popoverSetAutoBtn');

  if (badge && popover) {
    badge.addEventListener('click', e => {
      e.stopPropagation();
      popover.classList.toggle('hidden');
      if (!popover.classList.contains('hidden')) {
        updateContextStats();
      }
    });

    document.addEventListener('click', e => {
      if (!popover.contains(e.target) && !badge.contains(e.target)) {
        popover.classList.add('hidden');
      }
    });
  }

  if (closeBtn && popover) {
    closeBtn.addEventListener('click', e => {
      e.stopPropagation();
      popover.classList.add('hidden');
    });
  }

  if (compactNowBtn) {
    compactNowBtn.addEventListener('click', () => {
      if (popover) popover.classList.add('hidden');
      runCompactHistoryCommand();
    });
  }

  if (setAutoBtn) {
    setAutoBtn.addEventListener('click', async () => {
      const val =
        typeof showPrompt === 'function'
          ? await showPrompt('Enter new autocompact threshold (e.g. 64k, 120k, 1m, 75%, or auto):', {
              title: 'Auto-Compaction Threshold',
              placeholder: 'auto',
            })
          : null;
      if (val !== null && val.trim()) {
        runAutoCompactCommand(`/autocompact ${val.trim()}`);
      }
    });
  }
}

async function runUndoTurnCommand() {
  if (
    !(await showConfirm('Rollback all file changes made in the last agent turn?', {
      title: 'Undo Turn',
      okText: 'Rollback',
      danger: true,
    }))
  )
    return;

  const container = document.getElementById('chatMessages');
  const tempRow = document.createElement('div');
  tempRow.className = 'chatgpt-message assistant';
  tempRow.innerHTML = `<div class="chatgpt-bubble"><div class="chatgpt-bubble-content">⏪ Rolling back checkpoint...</div></div>`;
  container.appendChild(tempRow);
  container.scrollTop = container.scrollHeight;

  try {
    const res = await fetch('/api/history/undo', { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      const filesList = (data.reverted || [])
        .map(r => `<li><code>${escapeHtml(r.file)}</code> — <em>${r.action}</em></li>`)
        .join('');
      tempRow.querySelector('.chatgpt-bubble-content').innerHTML = `
        <div style="border-left: 3px solid #f59e0b; padding-left: 10px;">
          <h4 style="color: #fbbf24; margin: 0 0 4px 0;">⏪ Last Turn Undone (Rollback Complete)</h4>
          <p>Reverted modifications for <strong>${(data.reverted || []).length}</strong> file(s):</p>
          <ul style="padding-left: 20px; font-size: 12px; margin: 6px 0;">${filesList}</ul>
          <p style="font-size: 11px; color: #94a3b8;">Chat history popped back to before the turn.</p>
        </div>
      `;
      loadFilesTree();
      loadWorkspaceDiff();
    } else {
      tempRow.querySelector('.chatgpt-bubble-content').innerHTML =
        `<p style="color: #f59e0b;">${escapeHtml(data.message || 'No changes to undo')}</p>`;
    }
  } catch (err) {
    tempRow.querySelector('.chatgpt-bubble-content').innerHTML =
      `<p style="color: #ef4444;">Error: ${escapeHtml(err.message)}</p>`;
  }
  updateContextStats();
}

async function runDoctorCommand() {
  const container = document.getElementById('chatMessages');
  const tempRow = document.createElement('div');
  tempRow.className = 'chatgpt-message assistant';
  tempRow.innerHTML = `<div class="chatgpt-bubble"><div class="chatgpt-bubble-content">🔍 Running Windows environment diagnostics...</div></div>`;
  container.appendChild(tempRow);
  container.scrollTop = container.scrollHeight;

  try {
    const res = await fetch('/api/doctor');
    const data = await res.json();
    const checks = (data.checks || [])
      .map(c => {
        const icon = c.status === 'ok' ? '✅' : '❌';
        return `<div>${icon} <strong>${escapeHtml(c.name)}</strong>: <span style="font-family: monospace; font-size: 11px;">${escapeHtml(c.detail || c.error || '')}</span></div>`;
      })
      .join('');

    tempRow.querySelector('.chatgpt-bubble-content').innerHTML = `
      <div style="border-left: 3px solid #6366f1; padding-left: 10px;">
        <h4 style="color: #a5b4fc; margin: 0 0 6px 0;">🔍 Diagnostics Results</h4>
        <div style="display: flex; flex-direction: column; gap: 4px;">${checks}</div>
      </div>
    `;
  } catch (err) {
    tempRow.querySelector('.chatgpt-bubble-content').innerHTML =
      `<p style="color: #ef4444;">Doctor error: ${escapeHtml(err.message)}</p>`;
  }
}

async function runRepoMapCommand() {
  const container = document.getElementById('chatMessages');
  const tempRow = document.createElement('div');
  tempRow.className = 'chatgpt-message assistant';
  tempRow.innerHTML = `<div class="chatgpt-bubble"><div class="chatgpt-bubble-content">📂 Generating workspace repo map...</div></div>`;
  container.appendChild(tempRow);
  container.scrollTop = container.scrollHeight;

  try {
    const res = await fetch('/api/agents/repomap');
    const data = await res.json();
    tempRow.querySelector('.chatgpt-bubble-content').innerHTML = `
      <div style="border-left: 3px solid #6366f1; padding-left: 10px;">
        <h4 style="color: #a5b4fc; margin: 0 0 4px 0;">📂 Workspace Repo Map</h4>
        <p style="font-size: 11px; color: #94a3b8;">${escapeHtml(data.workspace)}</p>
        <pre style="max-height: 300px; overflow-y: auto;"><code>${escapeHtml(data.repomap)}</code></pre>
      </div>
    `;
  } catch (err) {
    tempRow.querySelector('.chatgpt-bubble-content').innerHTML =
      `<p style="color: #ef4444;">Repo Map error: ${escapeHtml(err.message)}</p>`;
  }
}

async function runCostStatsCommand() {
  try {
    const res = await fetch('/api/history/stats');
    const data = await res.json();

    let tieredLine = '';
    if (typeof currentSessionId !== 'undefined') {
      try {
        const tieredRes = await fetch(`/api/history/tiered/stats?sessionId=${encodeURIComponent(currentSessionId)}`);
        const tiered = await tieredRes.json();
        if (tiered.success && tiered.memory) {
          const m = tiered.memory;
          tieredLine =
            `\n- **Tiered Memory Archive (lossless):** \`${m.archivedMessages}\` messages kept verbatim\n` +
            `- **Warm Epoch Summaries:** \`${m.epochCount}\`\n` +
            `- **Fact Ledger:** \`${m.factCount}\` durable facts/decisions\n` +
            `- **Last Auto-Compaction:** ${m.lastCompactAt ? new Date(m.lastCompactAt).toLocaleString() : '_none yet_'}`;
        }
      } catch (e) {
        /* tiered stats optional */
      }
    }

    appendAssistantNotification(`
📊 **Context Window & Cost Telemetry**

- **Estimated Tokens in History:** \`~${data.estimatedTokens.toLocaleString()}\`
- **Context Capacity:** \`${data.maxTokens.toLocaleString()}\` tokens
- **Context Window Used:** \`${data.percentUsed}%\`
- **Messages in Conversation:** \`${data.messageCount}\`
- **Can Undo Last Turn:** \`${data.canUndo ? 'Yes' : 'No'}\`
- **Last Modified Files:** ${data.lastModifiedFiles && data.lastModifiedFiles.length > 0 ? data.lastModifiedFiles.map(f => '`' + f + '`').join(', ') : '_None_'}${tieredLine}
    `);
  } catch (err) {
    appendAssistantNotification(`Failed to fetch stats: ${err.message}`);
  }
}

function showHelpCommandCard() {
  appendAssistantNotification(`
💡 **Windows Harness Developer Commands & Best Practices**

| Command | Action |
|---|---|
| \`/init\` | Scan workspace tech stack & generate \`AGENTS.md\` project rulebook |
| \`/compact\` | Auto-compact older context via Tiered Sieve Memory (lossless archive) |
| \`/tiered\` | Show lossless archive, epoch summaries & fact ledger stats |
| \`/undo\` | Roll back all file changes made in the last agent turn |
| \`/doctor\` | Run environment self-test (PowerShell, Node, Git, Python) |
| \`/plan\` | Toggle between **ACT MODE** and **PLAN MODE** (read-only plan) |
| \`/repomap\` | View interactive directory & file hierarchy tree |
| \`/cost\` | Show current conversation token usage and context percentage |
| \`/history\` | View & search saved chat sessions & historical conversations |
| \`/clear\` | Clear chat conversation history |
| \`/help\` | Display this help card |

**Keyboard Shortcuts & Features:**
- **\`@filename\`**: Type \`@\` in composer to autocomplete workspace files and reference them directly.
- **\`/\`**: Type \`/\` in composer to trigger the interactive slash commands popover.
- **\`Ctrl + Enter\`**: Send prompt immediately.
- **\`Ctrl + H\`**: View saved chat history & sessions list.
- **\`Ctrl + N\`**: Start a new chat session.
- **\`Ctrl + B\`**: Toggle Side-by-Side Agent & Browser split screen.
  `);
}

// ==========================================================================
