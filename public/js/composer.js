// Slash Commands and Autocomplete State
const SLASH_COMMANDS = [
  { cmd: '/test', title: 'Run Workspace Tests', desc: 'Auto-detect and execute unit/integration test suites' },
  { cmd: '/review', title: 'Code Review Persona', desc: 'Perform deep architectural & security code review' },
  { cmd: '/skill', title: 'Execute Skill', desc: 'Load specialized methodology from the Skills Library' },
  { cmd: '/research', title: 'Web Research', desc: 'Execute live research across documentation and web' },
  { cmd: '/init', title: 'Initialize AGENTS.md', desc: 'Scan workspace & generate tailored rules' },
  { cmd: '/compact', title: 'Compact Context', desc: 'Auto-compact older context via Tiered Sieve Memory (lossless archive)' },
  { cmd: '/tiered', title: 'Tiered Memory', desc: 'Show lossless archive, epoch summaries & fact ledger stats' },
  { cmd: '/undo', title: 'Undo Agent Turn', desc: 'Rollback files modified during last agent turn' },
  { cmd: '/doctor', title: 'Run Diagnostics', desc: 'Verify Windows PowerShell, Git, Node & Python' },
  { cmd: '/plan', title: 'Toggle Plan Mode', desc: 'Switch between Act mode and Plan mode' },
  { cmd: '/repomap', title: 'Workspace Repo Map', desc: 'Display workspace file & folder structure' },
  { cmd: '/cost', title: 'Token & Cost Stats', desc: 'Inspect context usage and estimates' },
  { cmd: '/clear', title: 'Clear History', desc: 'Clear conversation chat history' },
  { cmd: '/help', title: 'Help & Shortcuts', desc: 'List all commands and developer tips' },
];

let cachedWorkspaceFiles = [];
let autocompleteState = {
  visible: false,
  mode: null, // 'slash' | 'file'
  query: '',
  selectedIndex: 0,
  items: [],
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

async function updateContextStats() {
  try {
    const res = await fetch('/api/history/stats');
    const data = await res.json();
    const fill = document.getElementById('gaugeBarFill');
    const text = document.getElementById('gaugeText');
    const undoBtn = document.getElementById('undoLastTurnBtn');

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
          (m.lastCompactAt ? `Last auto-compaction: ${new Date(m.lastCompactAt).toLocaleTimeString()}` : 'No auto-compaction yet');
      }
    }
  } catch (e) {}
}

function renderAutocompletePopover() {
  const popover = document.getElementById('autocompletePopover');
  const list = document.getElementById('autocompleteList');
  const title = document.getElementById('autocompleteTitle');

  if (!autocompleteState.visible || autocompleteState.items.length === 0) {
    popover.classList.add('hidden');
    return;
  }

  title.textContent = autocompleteState.mode === 'slash' ? 'Slash Commands' : 'Workspace Files (@)';
  list.innerHTML = '';

  autocompleteState.items.forEach((item, index) => {
    const el = document.createElement('div');
    el.className = `autocomplete-item ${index === autocompleteState.selectedIndex ? 'active' : ''}`;

    if (autocompleteState.mode === 'slash') {
      el.innerHTML = `
        <div class="autocomplete-item-left">
          <span class="autocomplete-item-icon">⚡</span>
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
    textarea.value = item.cmd + ' ';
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
    textarea.style.height = 'auto';
    textarea.style.height = Math.min(textarea.scrollHeight, 220) + 'px';
  };
  textarea.addEventListener('input', autoResizeComposer);
  textarea.addEventListener('focus', autoResizeComposer);

  // Input listener for Autocomplete triggers (/ and @)
  textarea.addEventListener('input', () => {
    const val = textarea.value;
    const cursorPos = textarea.selectionStart;
    const textBefore = val.slice(0, cursorPos);

    if (val.startsWith('/')) {
      const query = val.slice(1).trim().toLowerCase();
      const filtered = SLASH_COMMANDS.filter(
        c => c.cmd.toLowerCase().includes('/' + query) || c.desc.toLowerCase().includes(query),
      );
      if (filtered.length > 0) {
        autocompleteState.visible = true;
        autocompleteState.mode = 'slash';
        autocompleteState.items = filtered;
        autocompleteState.selectedIndex = 0;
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
  stopBtn.addEventListener('click', handleStopAgent);

  // Quick Action Buttons
  if (undoBtn) undoBtn.addEventListener('click', runUndoTurnCommand);
  if (compactBtn) compactBtn.addEventListener('click', runCompactHistoryCommand);
  if (initAgentsBtn) initAgentsBtn.addEventListener('click', runInitAgentsCommand);
  if (modeToggleBtn) modeToggleBtn.addEventListener('click', toggleAgentMode);
  if (copyConversationBtn) copyConversationBtn.addEventListener('click', copyConversationText);

  // Quick Chips
  document.querySelectorAll('.chip-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      textarea.value = btn.dataset.prompt;
      handleSendPrompt();
    });
  });
}

// Slash Command Actions
async function runInitAgentsCommand() {
  const container = document.getElementById('chatMessages');
  const tempRow = document.createElement('div');
  tempRow.className = 'message-row message-assistant';
  tempRow.innerHTML = `<div class="bubble-body"><div class="bubble-text">⚙️ Scanning workspace and generating <code>AGENTS.md</code>...</div></div>`;
  container.appendChild(tempRow);
  container.scrollTop = container.scrollHeight;

  try {
    const res = await fetch('/api/agents/init', { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      tempRow.querySelector('.bubble-text').innerHTML = `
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
      tempRow.querySelector('.bubble-text').innerHTML =
        `<p style="color: #ef4444;">Failed to generate AGENTS.md: ${escapeHtml(data.error)}</p>`;
    }
  } catch (err) {
    tempRow.querySelector('.bubble-text').innerHTML =
      `<p style="color: #ef4444;">Error: ${escapeHtml(err.message)}</p>`;
  }
  updateContextStats();
}

async function runCompactHistoryCommand() {
  const container = document.getElementById('chatMessages');
  const tempRow = document.createElement('div');
  tempRow.className = 'message-row message-assistant';
  tempRow.innerHTML = `<div class="bubble-body"><div class="bubble-text">🧠 Compacting conversation with Tiered Sieve Memory...</div></div>`;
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
        tempRow.querySelector('.bubble-text').innerHTML = `
          <div style="border-left: 3px solid #6366f1; padding-left: 10px;">
            <h4 style="color: #a5b4fc; margin: 0 0 4px 0;">🧠 Tiered Memory Compacted</h4>
            <p>Auto-generated <strong>${epochs}</strong> epoch summary${epochs === 1 ? '' : 's'} and extracted <strong>${facts}</strong> durable fact${facts === 1 ? '' : 's'}.</p>
            <p style="font-size: 11px; color: #94a3b8;">Full conversation retained losslessly in the cold archive. Resident window now ~${u.utilizationPct ?? '?'}% of hard limit.</p>
          </div>
        `;
      } else {
        tempRow.querySelector('.bubble-text').innerHTML =
          `<p>Conversation is under the compaction threshold — resident context is healthily sized (< ${u.softLimit ?? '?'} tokens).</p>`;
      }
    } else {
      tempRow.querySelector('.bubble-text').innerHTML =
        `<p style="color: #ef4444;">Compact error: ${escapeHtml(data.error)}</p>`;
    }
  } catch (err) {
    // Fallback to the legacy micro-compaction endpoint if tiered route is unavailable.
    try {
      const legacy = await fetch('/api/history/compact', { method: 'POST' });
      const data = await legacy.json();
      if (data.success && data.compactedCount > 0) {
        tempRow.querySelector('.bubble-text').innerHTML = `
          <div style="border-left: 3px solid #6366f1; padding-left: 10px;">
            <h4 style="color: #a5b4fc; margin: 0 0 4px 0;">⚡ Legacy context compacted</h4>
            <p>Compacted <strong>${data.compactedCount}</strong> older tool responses (~${data.tokensSavedEst} tokens saved).</p>
          </div>
        `;
      } else {
        tempRow.querySelector('.bubble-text').innerHTML =
          `<p>History is already compact under the legacy path.</p>`;
      }
    } catch (err2) {
      tempRow.querySelector('.bubble-text').innerHTML =
        `<p style="color: #ef4444;">Error: ${escapeHtml(err.message)}</p>`;
    }
  }
  updateContextStats();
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
  tempRow.className = 'message-row message-assistant';
  tempRow.innerHTML = `<div class="bubble-body"><div class="bubble-text">⏪ Rolling back checkpoint...</div></div>`;
  container.appendChild(tempRow);
  container.scrollTop = container.scrollHeight;

  try {
    const res = await fetch('/api/history/undo', { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      const filesList = (data.reverted || [])
        .map(r => `<li><code>${escapeHtml(r.file)}</code> — <em>${r.action}</em></li>`)
        .join('');
      tempRow.querySelector('.bubble-text').innerHTML = `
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
      tempRow.querySelector('.bubble-text').innerHTML =
        `<p style="color: #f59e0b;">${escapeHtml(data.message || 'No changes to undo')}</p>`;
    }
  } catch (err) {
    tempRow.querySelector('.bubble-text').innerHTML =
      `<p style="color: #ef4444;">Error: ${escapeHtml(err.message)}</p>`;
  }
  updateContextStats();
}

async function runDoctorCommand() {
  const container = document.getElementById('chatMessages');
  const tempRow = document.createElement('div');
  tempRow.className = 'message-row message-assistant';
  tempRow.innerHTML = `<div class="bubble-body"><div class="bubble-text">🔍 Running Windows environment diagnostics...</div></div>`;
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

    tempRow.querySelector('.bubble-text').innerHTML = `
      <div style="border-left: 3px solid #6366f1; padding-left: 10px;">
        <h4 style="color: #a5b4fc; margin: 0 0 6px 0;">🔍 Diagnostics Results</h4>
        <div style="display: flex; flex-direction: column; gap: 4px;">${checks}</div>
      </div>
    `;
  } catch (err) {
    tempRow.querySelector('.bubble-text').innerHTML =
      `<p style="color: #ef4444;">Doctor error: ${escapeHtml(err.message)}</p>`;
  }
}

async function runRepoMapCommand() {
  const container = document.getElementById('chatMessages');
  const tempRow = document.createElement('div');
  tempRow.className = 'message-row message-assistant';
  tempRow.innerHTML = `<div class="bubble-body"><div class="bubble-text">📂 Generating workspace repo map...</div></div>`;
  container.appendChild(tempRow);
  container.scrollTop = container.scrollHeight;

  try {
    const res = await fetch('/api/agents/repomap');
    const data = await res.json();
    tempRow.querySelector('.bubble-text').innerHTML = `
      <div style="border-left: 3px solid #6366f1; padding-left: 10px;">
        <h4 style="color: #a5b4fc; margin: 0 0 4px 0;">📂 Workspace Repo Map</h4>
        <p style="font-size: 11px; color: #94a3b8;">${escapeHtml(data.workspace)}</p>
        <pre style="max-height: 300px; overflow-y: auto;"><code>${escapeHtml(data.repomap)}</code></pre>
      </div>
    `;
  } catch (err) {
    tempRow.querySelector('.bubble-text').innerHTML =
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
