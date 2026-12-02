/* ==========================================================================
   Windows Harness — Cockpit UI & Studio Execution Inspector (cockpit.js)
   Handles Sidebar Rail Collapse, Zen Mode, Composer Prompt Macros + Draft
   Token Meter, Statusbar Live Telemetry, and the Execution Inspector Drawer.
   ========================================================================== */

(function initHarnessCockpit() {
  const BUILTIN_MACROS = [
    {
      id: 'builtin_diff_review',
      title: 'Review Pending Diff',
      prompt:
        'Inspect the current git diff (`git diff`), highlight bugs, edge cases, or security risks, and suggest concrete improvements.',
      desc: 'Audits staged & unstaged workspace changes',
      tags: ['git', 'review'],
    },
    {
      id: 'builtin_test_suite',
      title: 'Run & Fix Failing Tests',
      prompt:
        'Run the project test suite, diagnose any failures with exact root causes, fix them cleanly, and re-run to verify all pass.',
      desc: 'Executes tests and iterates until green',
      tags: ['test', 'quality'],
    },
    {
      id: 'builtin_arch_brief',
      title: 'Architecture Walkthrough',
      prompt:
        'Map the entrypoints, data flow, API surface, and state stores of this workspace in a concise architectural brief.',
      desc: 'Summarizes modules and data flow',
      tags: ['docs', 'architecture'],
    },
    {
      id: 'builtin_security_scan',
      title: 'Security & Secret Audit',
      prompt:
        'Audit this workspace for leaked secrets, auth/CORS gaps, command injection, or unsafe file path resolution.',
      desc: 'Inspects routes and shell execution paths',
      tags: ['security', 'audit'],
    },
  ];

  const state = {
    inspectorOpen: false,
    activeInspectorTab: 'timeline',
    sidebarCollapsed: false,
    zenMode: false,
    macroTagFilter: '',
    lastCostData: null,
    lastStatsData: null,
    featureFlags: null,
    agentFsm: null,
    widgetRegistry: null,
    sandboxBridge: null,
  };

  let _phase5ReadyPromise = null;
  async function ensurePhase5Modules() {
    if (!_phase5ReadyPromise) {
      _phase5ReadyPromise = Promise.all([
        import('../src/shared/featureFlags.js'),
        import('../src/shared/agentStates.js'),
        import('../src/shared/widgetRegistry.js'),
        import('../src/shared/sandboxBridge.js'),
      ])
        .then(([ffMod, fsmMod, wrMod, sbMod]) => {
          state.featureFlags = ffMod.createFeatureFlags({
            get: k => {
              try {
                return localStorage.getItem(k);
              } catch {
                return null;
              }
            },
            defaults: {
              cockpit: true,
              inspector: true,
              agentStates: true,
              widgetRegistry: true,
              sandboxBridge: true,
            },
          });
          window.__harnessFeatures = state.featureFlags;

          state.agentFsm = fsmMod.createAgentStateReducer();
          state.widgetRegistry = wrMod.createWidgetRegistry();
          syncWidgetRegistry();

          state.sandboxBridge = sbMod.createSandboxBridge({
            allowedTypes: ['ready', 'resize', 'log', 'copy', 'action'],
            onMessage(type, data) {
              if (type === 'resize' && data && typeof data.height === 'number' && data.frameId) {
                const frame = document.querySelector(`iframe[data-sb-id="${CSS.escape(String(data.frameId))}"]`);
                if (frame) frame.style.height = `${Math.max(120, Math.min(520, Number(data.height)))}px`;
              } else if (type === 'copy' && data?.text && navigator.clipboard) {
                navigator.clipboard.writeText(String(data.text)).catch(() => {});
              }
            },
          });
          window.__harnessSandboxBridge = state.sandboxBridge;
          return true;
        })
        .catch(() => false);
    }
    return _phase5ReadyPromise;
  }

  function syncWidgetRegistry() {
    if (!state.widgetRegistry) return;
    for (const existing of state.widgetRegistry.list()) {
      state.widgetRegistry.unregister(existing.id);
    }
    const all = [...loadCustomMacros(), ...BUILTIN_MACROS];
    for (const m of all) {
      state.widgetRegistry.register({
        id: m.id,
        name: m.title,
        tags: Array.isArray(m.tags) && m.tags.length ? m.tags : [m.custom ? 'custom' : 'workflow'],
        prompt: m.prompt,
        desc: m.desc || '',
        custom: Boolean(m.custom),
      });
    }
  }

  function onAgentLifecycle(transition, meta = {}) {
    const sid = meta.sessionId || window.currentSessionId || 'default';
    if (!state.agentFsm) {
      ensurePhase5Modules().then(() => {
        if (state.agentFsm) onAgentLifecycle(transition, meta);
      });
      return;
    }
    if (transition === 'done' || transition === 'error' || transition === 'cancelled') {
      const cur = state.agentFsm.get(sid);
      if (!cur || cur.state === 'idle') state.agentFsm.apply(sid, 'starting');
      if (state.agentFsm.get(sid)?.state === 'starting') state.agentFsm.apply(sid, 'running');
    } else if (transition === 'running') {
      const cur = state.agentFsm.get(sid);
      if (!cur || cur.state === 'idle') state.agentFsm.apply(sid, 'starting');
    }
    state.agentFsm.apply(sid, transition, meta);
    refreshStatusAndCost().catch(() => {});
    if (state.inspectorOpen) renderInspector().catch(() => {});
  }

  function scopeKey(suffix) {
    return typeof window.hsScopeKey === 'function' ? window.hsScopeKey(suffix) : `wh_${suffix}`;
  }

  function esc(v) {
    return typeof window.escapeHtml === 'function'
      ? window.escapeHtml(String(v ?? ''))
      : String(v ?? '').replace(
          /[&<>"']/g,
          c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
        );
  }

  function loadCustomMacros() {
    try {
      const raw = localStorage.getItem(scopeKey('cockpit_macros'));
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }

  function saveCustomMacros(list) {
    try {
      localStorage.setItem(scopeKey('cockpit_macros'), JSON.stringify(list));
    } catch {}
  }

  function setSidebarCollapsed(collapsed) {
    state.sidebarCollapsed = Boolean(collapsed);
    document.body.classList.toggle('sidebar-collapsed', state.sidebarCollapsed);
    const btn = document.getElementById('sidebarCollapseBtn');
    if (btn) {
      btn.setAttribute('aria-expanded', state.sidebarCollapsed ? 'false' : 'true');
      btn.title = state.sidebarCollapsed ? 'Expand sidebar (Ctrl+\\)' : 'Collapse sidebar (Ctrl+\\)';
    }
    try {
      localStorage.setItem(scopeKey('sidebar_collapsed'), state.sidebarCollapsed ? '1' : '0');
    } catch {}
  }

  function setZenMode(enabled) {
    state.zenMode = Boolean(enabled);
    document.body.classList.toggle('zen-mode', state.zenMode);
    const pill = document.getElementById('zenExitPill');
    if (pill) pill.classList.toggle('hidden', !state.zenMode);
    const btn = document.getElementById('zenModeBtn');
    if (btn) {
      btn.classList.toggle('active', state.zenMode);
      btn.setAttribute('aria-pressed', state.zenMode ? 'true' : 'false');
    }
  }

  function insertPromptMacro(text, autoSend = false) {
    const input = document.getElementById('composerInput');
    if (!input) return;
    if (typeof window.activateTab === 'function') window.activateTab('chat');
    input.value = input.value.trim() ? `${input.value.trim()}\n\n${text}` : text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
    const pop = document.getElementById('promptTemplatesPopover');
    if (pop) pop.classList.add('hidden');
    if (autoSend && typeof window.handleSendPrompt === 'function') {
      window.handleSendPrompt();
    }
  }

  function updateDraftMetric() {
    const input = document.getElementById('composerInput');
    const metric = document.getElementById('composerDraftMetric');
    if (!input || !metric) return;
    const len = input.value.length;
    if (len === 0) {
      metric.textContent = '0 tok';
      metric.title = 'Draft length estimate';
      return;
    }
    const approxTokens = Math.max(1, Math.ceil(len / 4));
    metric.textContent = `${len} ch · ~${approxTokens} tok`;
  }

  function renderMacrosPopover() {
    const listEl = document.getElementById('promptTemplatesGrid');
    if (!listEl) return;
    const all = [...loadCustomMacros(), ...BUILTIN_MACROS];
    listEl.innerHTML = all
      .map(
        m => `
        <button type="button" class="composer-macro-chip" data-macro-id="${esc(m.id)}">
          <strong>${esc(m.title)}</strong>
          <span>${esc(m.desc || m.prompt.slice(0, 64))}</span>
        </button>`,
      )
      .join('');
    listEl.querySelectorAll('[data-macro-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const match = all.find(x => x.id === btn.dataset.macroId);
        if (match) insertPromptMacro(match.prompt, false);
      });
    });
  }

  async function collectSessionEvents() {
    const sid = typeof window.currentSessionId === 'string' ? window.currentSessionId : '';
    try {
      const log = window.__harnessSubstrate__?.eventLog;
      if (log && typeof log.list === 'function' && sid) {
        const items = await log.list(sid);
        if (Array.isArray(items) && items.length > 0) return items;
      }
    } catch {}

    // Fallback synthesis from live chatHistory + tool cards in DOM so cold sessions still populate
    const out = [];
    const hist = Array.isArray(window.chatHistory) ? window.chatHistory : [];
    hist.forEach((m, idx) => {
      if (!m) return;
      const text = typeof m.content === 'string' ? m.content : JSON.stringify(m.content || '');
      const tokens = Math.max(1, Math.ceil(text.length / 4));
      out.push({
        id: `msg-${idx}`,
        type: m.role === 'user' ? 'user_message' : 'agent_text',
        ts: Date.now() - (hist.length - idx) * 1000,
        payload: { label: text.slice(0, 72), tokens: { total: tokens } },
      });
    });
    document.querySelectorAll('.chatgpt-tool-card').forEach((card, idx) => {
      const name = card.dataset.toolName || card.querySelector('.chatgpt-tool-name')?.textContent || 'tool';
      const statusText = card.querySelector('.chatgpt-tool-status')?.textContent || '';
      const rawText = card.querySelector('.chatgpt-tool-body')?.textContent || '';
      out.push({
        id: card.id || `dom-tool-${idx}`,
        type: 'agent_tool_start',
        ts: Date.now(),
        payload: {
          tool: name,
          label: `${name}${statusText ? ` (${statusText})` : ''}`,
          tokens: { total: Math.max(12, Math.ceil(rawText.length / 4)) },
        },
      });
    });
    return out;
  }

  async function refreshStatusAndCost() {
    if (typeof window.authState !== 'undefined' && !window.authState?.authenticated) return;
    try {
      const [costRes, statsRes] = await Promise.all([
        fetch('/api/cost').catch(() => null),
        fetch('/api/history/stats').catch(() => null),
      ]);
      if (costRes && costRes.ok) {
        state.lastCostData = await costRes.json().catch(() => null);
      }
      if (statsRes && statsRes.ok) {
        state.lastStatsData = await statsRes.json().catch(() => null);
      }
    } catch {}

    const costWrap = document.getElementById('statusbarCostText');
    if (costWrap && state.lastCostData) {
      const usd = Number(state.lastCostData.sessionCostUsd ?? state.lastCostData.totalCostUsd ?? 0);
      const calls = Number(state.lastCostData.totalRequests ?? state.lastCostData.calls ?? 0);
      costWrap.textContent = `$${usd.toFixed(4)} (${calls})`;
    }
    const runText = document.getElementById('statusbarRunState');
    if (runText) {
      const activeTool = document.querySelector('.chatgpt-tool-status.running')?.closest('.chatgpt-tool-card')
        ?.dataset?.toolName;
      if (typeof window.isAgentRunning !== 'undefined' && window.isAgentRunning) {
        runText.textContent = activeTool ? `Running: ${activeTool}` : 'Agent Thinking';
      } else {
        runText.textContent = 'Ready';
      }
    }
  }

  async function renderInspector() {
    const body = document.getElementById('studioInspectorBody');
    if (!body || !state.inspectorOpen) return;

    await Promise.all([ensurePhase5Modules(), refreshStatusAndCost()]);

    if (state.activeInspectorTab === 'timeline') {
      const [{ buildTimeline }, { summarizeSession }] = await Promise.all([
        import('../src/shared/timeline.js'),
        import('../src/shared/analytics.js'),
      ]);
      const events = await collectSessionEvents();
      const tl = buildTimeline({ events });
      const metrics = summarizeSession({ events, sessionId: window.currentSessionId || '' });
      const stats = state.lastStatsData || {};
      const sid = window.currentSessionId || 'default';
      const fsmState = state.agentFsm?.get(sid)?.state || (window.isAgentRunning ? 'running' : 'idle');
      const fsmCls =
        fsmState === 'running' || fsmState === 'starting'
          ? 'is-running'
          : fsmState === 'done'
            ? 'is-done'
            : fsmState === 'error'
              ? 'is-error'
              : '';

      const undoBanner = stats.canUndo
        ? `<div class="cockpit-card">
             <div class="cockpit-card-head"><span>Checkpoint Ready</span><span>${(stats.lastModifiedFiles || []).length} files</span></div>
             <button type="button" class="btn-secondary-sm" id="inspectorUndoBtn">⏪ Rollback Last Turn</button>
           </div>`
        : '';

      const nodesHtml = tl.nodes.length
        ? `<div class="timeline-track">
            ${tl.nodes
              .slice(-30)
              .reverse()
              .map(n => {
                const isTool = String(n.kind).includes('tool');
                const isErr = String(n.kind).includes('error') || String(n.kind).includes('fail');
                const cls = isErr
                  ? 'kind-error'
                  : isTool
                    ? 'kind-tool'
                    : n.kind === 'session_checkpoint'
                      ? 'kind-checkpoint'
                      : 'kind-done';
                const timeStr = n.ts
                  ? new Date(n.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
                  : '';
                return `<div class="timeline-node ${cls}" data-node-id="${esc(n.id)}">
                  <div class="timeline-node-top">
                    <span>${esc(n.kind)}</span>
                    <span class="cockpit-tabular">${esc(timeStr)}</span>
                  </div>
                  <div class="timeline-node-sub">${esc(n.label || n.id)}</div>
                </div>`;
              })
              .join('')}
          </div>`
        : '<p class="empty-hint">Send a message or run a tool to inspect live execution steps.</p>';

      body.innerHTML = `
        <div class="cockpit-card">
          <div class="cockpit-card-head"><span>Session Telemetry</span><span class="fsm-state-badge ${fsmCls}">${esc(fsmState)}</span></div>
          <div class="cockpit-kpi-grid">
            <div class="cockpit-kpi"><span class="cockpit-kpi-label">Messages</span><span class="cockpit-kpi-val">${metrics.messageCount}</span></div>
            <div class="cockpit-kpi"><span class="cockpit-kpi-label">Tool Calls</span><span class="cockpit-kpi-val">${metrics.toolCallCount}</span></div>
            <div class="cockpit-kpi"><span class="cockpit-kpi-label">Errors</span><span class="cockpit-kpi-val">${metrics.errors}</span></div>
            <div class="cockpit-kpi"><span class="cockpit-kpi-label">Tracked Tokens</span><span class="cockpit-kpi-val">${metrics.tokenTotal.toLocaleString()}</span></div>
          </div>
        </div>
        ${undoBanner}
        <div class="cockpit-card">
          <div class="cockpit-card-head"><span>Execution Steps (${tl.nodes.length})</span><button type="button" class="btn-text-micro" id="inspectorRefreshBtn">↻</button></div>
          ${nodesHtml}
        </div>
      `;
      document.getElementById('inspectorRefreshBtn')?.addEventListener('click', () => renderInspector());
      document.getElementById('inspectorUndoBtn')?.addEventListener('click', () => {
        document.getElementById('undoLastTurnBtn')?.click();
      });
      body.querySelectorAll('[data-node-id]').forEach(el => {
        el.addEventListener('click', () => {
          const domTarget = document.getElementById(el.dataset.nodeId);
          if (domTarget) domTarget.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
      });
      return;
    }

    if (state.activeInspectorTab === 'xray') {
      const [{ summarizeContextUsage }] = await Promise.all([import('../src/shared/contextMeter.js')]);
      const events = await collectSessionEvents();
      const xray = summarizeContextUsage({ events });
      const stats = state.lastStatsData || {};
      const cost = state.lastCostData || {};
      const estTotal = Math.max(xray.total, Number(stats.estimatedTokens || 0));
      const limit = Number(stats.maxTokens || 128000);
      const pct = Math.min(100, Math.round((estTotal / Math.max(1, limit)) * 100));

      const segSum = Math.max(1, xray.total);
      const segPct = k => ((xray.per[k] || 0) / segSum) * 100;
      const usd = Number(cost.sessionCostUsd ?? cost.totalCostUsd ?? 0);
      const reqs = Number(cost.totalRequests ?? cost.calls ?? 0);

      body.innerHTML = `
        <div class="cockpit-card">
          <div class="cockpit-card-head"><span>Context X-Ray</span><span class="cockpit-tabular">${pct}%</span></div>
          <div class="xray-bar" role="img" aria-label="Context token distribution">
            <div class="xray-seg seg-system" style="width:${segPct('system').toFixed(1)}%"></div>
            <div class="xray-seg seg-files" style="width:${segPct('files').toFixed(1)}%"></div>
            <div class="xray-seg seg-mcp" style="width:${segPct('mcp_tools').toFixed(1)}%"></div>
            <div class="xray-seg seg-tools" style="width:${segPct('tool_outputs').toFixed(1)}%"></div>
            <div class="xray-seg seg-chat" style="width:${segPct('chat').toFixed(1)}%"></div>
          </div>
          <div class="xray-legend">
            <div class="xray-legend-row"><span class="xray-dot-label"><span class="xray-dot seg-chat"></span>Conversation</span><span class="cockpit-tabular">${(xray.per.chat || 0).toLocaleString()} tok</span></div>
            <div class="xray-legend-row"><span class="xray-dot-label"><span class="xray-dot seg-files"></span>Files &amp; Edits</span><span class="cockpit-tabular">${(xray.per.files || 0).toLocaleString()} tok</span></div>
            <div class="xray-legend-row"><span class="xray-dot-label"><span class="xray-dot seg-mcp"></span>Tools / MCP</span><span class="cockpit-tabular">${(xray.per.mcp_tools || 0).toLocaleString()} tok</span></div>
            <div class="xray-legend-row"><span class="xray-dot-label"><span class="xray-dot seg-tools"></span>Tool Outputs</span><span class="cockpit-tabular">${(xray.per.tool_outputs || 0).toLocaleString()} tok</span></div>
            <div class="xray-legend-row"><span class="xray-dot-label"><span class="xray-dot seg-system"></span>System</span><span class="cockpit-tabular">${(xray.per.system || 0).toLocaleString()} tok</span></div>
          </div>
          <button type="button" class="btn-secondary-sm" id="inspectorCompactBtn">🗜️ Compact Context Now</button>
        </div>
        <div class="cockpit-card">
          <div class="cockpit-card-head"><span>Spend &amp; Quota Ledger</span><span>USD</span></div>
          <div class="cockpit-kpi-grid">
            <div class="cockpit-kpi"><span class="cockpit-kpi-label">Session Spend</span><span class="cockpit-kpi-val">$${usd.toFixed(4)}</span></div>
            <div class="cockpit-kpi"><span class="cockpit-kpi-label">LLM Calls</span><span class="cockpit-kpi-val">${reqs}</span></div>
          </div>
        </div>
      `;
      document.getElementById('inspectorCompactBtn')?.addEventListener('click', () => {
        document.getElementById('compactHistoryBtn')?.click();
      });
      return;
    }

    // Macros & Widgets tab (backed by WidgetRegistry)
    const custom = loadCustomMacros();
    const allMacros = [...custom, ...BUILTIN_MACROS];
    syncWidgetRegistry();
    const filteredWidgets = state.widgetRegistry
      ? state.widgetRegistry.search(state.macroTagFilter || '')
      : allMacros.map(m => ({ id: m.id, name: m.title, prompt: m.prompt, custom: m.custom, tags: m.tags || [] }));

    const allTags = ['all', 'git', 'test', 'docs', 'security', 'custom'];
    body.innerHTML = `
      <div class="cockpit-card">
        <div class="cockpit-card-head">
          <span>Prompt Macros (${filteredWidgets.length})</span>
          <button type="button" class="btn-primary-sm" id="saveCurrentPromptMacroBtn">+ Save Draft</button>
        </div>
        <div class="macro-filter-row">
          <input type="search" class="macro-filter-input" id="macroTagSearchInput" value="${esc(state.macroTagFilter)}" placeholder="Filter by tag or name..." />
          <div class="macro-tags-wrap">
            ${allTags
              .map(
                tag =>
                  `<button type="button" class="macro-tag-pill ${(state.macroTagFilter === '' && tag === 'all') || state.macroTagFilter === tag ? 'active' : ''}" data-macro-tag="${tag === 'all' ? '' : tag}">${esc(tag)}</button>`,
              )
              .join('')}
          </div>
        </div>
        ${filteredWidgets
          .map(
            m => `
          <div class="macro-item">
            <div class="macro-item-head">
              <span class="macro-item-title">${esc(m.name || m.title)}</span>
              ${m.custom ? `<button type="button" class="icon-btn-tiny" data-del-macro="${esc(m.id)}" title="Delete macro">&times;</button>` : ''}
            </div>
            <div class="macro-item-preview">${esc(m.prompt)}</div>
            <div class="macro-item-actions">
              <button type="button" class="btn-secondary-sm" data-insert-macro="${esc(m.id)}">Insert</button>
              <button type="button" class="btn-primary-sm" data-run-macro="${esc(m.id)}">Run</button>
            </div>
          </div>`,
          )
          .join('')}
      </div>
    `;
    document.getElementById('macroTagSearchInput')?.addEventListener('input', e => {
      state.macroTagFilter = e.target.value.trim();
      renderInspector();
    });
    body.querySelectorAll('[data-macro-tag]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.macroTagFilter = btn.dataset.macroTag || '';
        renderInspector();
      });
    });
    document.getElementById('saveCurrentPromptMacroBtn')?.addEventListener('click', async () => {
      const draft = document.getElementById('composerInput')?.value?.trim() || '';
      const text =
        draft ||
        (typeof window.showPrompt === 'function'
          ? await window.showPrompt('Enter prompt template text:', { title: 'New Prompt Macro' })
          : '');
      if (!text || !text.trim()) return;
      const title =
        typeof window.showPrompt === 'function'
          ? await window.showPrompt('Macro title:', { title: 'Save Prompt Macro', defaultValue: text.slice(0, 32) })
          : 'Custom Macro';
      if (!title || !title.trim()) return;
      const list = loadCustomMacros();
      list.unshift({
        id: `custom_${Date.now()}`,
        title: title.trim(),
        prompt: text.trim(),
        custom: true,
        tags: ['custom'],
      });
      saveCustomMacros(list);
      syncWidgetRegistry();
      renderMacrosPopover();
      renderInspector();
    });
    body.querySelectorAll('[data-insert-macro]').forEach(b => {
      b.addEventListener('click', () => {
        const m = allMacros.find(x => x.id === b.dataset.insertMacro);
        if (m) insertPromptMacro(m.prompt, false);
      });
    });
    body.querySelectorAll('[data-run-macro]').forEach(b => {
      b.addEventListener('click', () => {
        const m = allMacros.find(x => x.id === b.dataset.runMacro);
        if (m) insertPromptMacro(m.prompt, true);
      });
    });
    body.querySelectorAll('[data-del-macro]').forEach(b => {
      b.addEventListener('click', () => {
        saveCustomMacros(loadCustomMacros().filter(x => x.id !== b.dataset.delMacro));
        syncWidgetRegistry();
        renderMacrosPopover();
        renderInspector();
      });
    });
  }

  function setInspectorOpen(open, tabName) {
    state.inspectorOpen = Boolean(open);
    if (tabName) state.activeInspectorTab = tabName;
    const drawer = document.getElementById('studioInspectorDrawer');
    const toggleBtn = document.getElementById('inspectorToggleBtn');
    if (drawer) drawer.classList.toggle('hidden', !state.inspectorOpen);
    if (toggleBtn) {
      toggleBtn.classList.toggle('active', state.inspectorOpen);
      toggleBtn.setAttribute('aria-expanded', state.inspectorOpen ? 'true' : 'false');
    }
    if (state.inspectorOpen) {
      document.querySelectorAll('#studioInspectorDrawer .inspector-tab-btn').forEach(btn => {
        const isActive = btn.dataset.inspectorTab === state.activeInspectorTab;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      });
      renderInspector().catch(() => {});
    }
  }

  function setup() {
    // Restore sidebar collapsed state
    try {
      if (localStorage.getItem(scopeKey('sidebar_collapsed')) === '1') {
        setSidebarCollapsed(true);
      }
    } catch {}

    document.getElementById('sidebarCollapseBtn')?.addEventListener('click', () => {
      setSidebarCollapsed(!state.sidebarCollapsed);
    });
    document.getElementById('zenModeBtn')?.addEventListener('click', () => setZenMode(!state.zenMode));
    document.getElementById('zenExitPill')?.addEventListener('click', () => setZenMode(false));

    document.getElementById('inspectorToggleBtn')?.addEventListener('click', () => {
      setInspectorOpen(!state.inspectorOpen);
    });
    document.getElementById('closeInspectorBtn')?.addEventListener('click', () => {
      setInspectorOpen(false);
    });
    document.querySelectorAll('#studioInspectorDrawer .inspector-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => setInspectorOpen(true, btn.dataset.inspectorTab));
    });

    // Statusbar interactive shortcuts
    document.getElementById('statusbarCostWrap')?.addEventListener('click', () => setInspectorOpen(true, 'xray'));
    document
      .getElementById('statusbarRunStateBtn')
      ?.addEventListener('click', () => setInspectorOpen(true, 'timeline'));

    // Composer draft token counter + Prompt Macros popover
    const compInput = document.getElementById('composerInput');
    if (compInput) {
      compInput.addEventListener('input', updateDraftMetric);
      updateDraftMetric();
    }

    const macrosBtn = document.getElementById('composerMacrosBtn');
    const macrosPop = document.getElementById('promptTemplatesPopover');
    if (macrosBtn && macrosPop) {
      macrosBtn.addEventListener('click', e => {
        e.stopPropagation();
        renderMacrosPopover();
        macrosPop.classList.toggle('hidden');
      });
      document
        .getElementById('closeMacrosPopoverBtn')
        ?.addEventListener('click', () => macrosPop.classList.add('hidden'));
      document.addEventListener('click', e => {
        if (!macrosPop.contains(e.target) && !macrosBtn.contains(e.target)) {
          macrosPop.classList.add('hidden');
        }
      });
    }

    // Keyboard shortcuts: Ctrl+\ (sidebar), Ctrl+Shift+Z (zen mode), Ctrl+I (inspector), Escape (exit zen)
    window.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
        e.preventDefault();
        setSidebarCollapsed(!state.sidebarCollapsed);
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        setZenMode(!state.zenMode);
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'i') {
        const activeTag = document.activeElement?.tagName;
        if (activeTag !== 'INPUT' && activeTag !== 'TEXTAREA') {
          e.preventDefault();
          setInspectorOpen(!state.inspectorOpen);
        }
      } else if (e.key === 'Escape' && state.zenMode) {
        setZenMode(false);
      }
    });

    // Phase 5 sandboxed iframe preview for HTML/SVG code blocks + envelope listener
    ensurePhase5Modules();
    window.addEventListener('message', e => {
      if (state.sandboxBridge && e?.data && e.data.__sb === 1) {
        state.sandboxBridge.handle(e.data);
      }
    });

    document.addEventListener('click', e => {
      const btn = e.target.closest('[data-action="preview-sandbox-code"]');
      if (!btn) return;
      const wrapper = btn.closest('.code-block-wrapper');
      const codeEl = wrapper?.querySelector('pre code');
      if (!wrapper || !codeEl) return;

      const existing = wrapper.querySelector('.sandbox-preview-wrap');
      if (existing) {
        existing.remove();
        btn.textContent = '▶ Preview';
        return;
      }

      const rawCode = codeEl.textContent || '';
      const frameId = `sbframe_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const wrap = document.createElement('div');
      wrap.className = 'sandbox-preview-wrap';
      wrap.innerHTML = `<div class="sandbox-preview-bar"><span>Sandboxed Live Preview</span><button type="button" class="btn-text-micro" data-action="close-sandbox-preview">&times;</button></div>`;
      wrap.querySelector('[data-action="close-sandbox-preview"]')?.addEventListener('click', () => {
        wrap.remove();
        btn.textContent = '▶ Preview';
      });

      const iframe = document.createElement('iframe');
      iframe.className = 'sandbox-preview-frame';
      iframe.setAttribute('sandbox', 'allow-scripts');
      iframe.setAttribute('title', 'Sandboxed HTML/SVG preview');
      iframe.dataset.sbId = frameId;
      const reporter = `<${'script'}>window.addEventListener('load',function(){try{var h=document.documentElement.scrollHeight;parent.postMessage({__sb:1,type:'resize',id:'r1',data:{frameId:${JSON.stringify(frameId)},height:h}},'*');parent.postMessage({__sb:1,type:'ready',id:'r0',data:{frameId:${JSON.stringify(frameId)}}},'*');}catch(e){}});</${'script'}>`;
      iframe.srcdoc = `${rawCode}\n${reporter}`;
      wrap.appendChild(iframe);
      wrapper.appendChild(wrap);
      btn.textContent = '✕ Hide Preview';
    });

    window.__harnessCockpit = {
      toggleInspector: () => setInspectorOpen(!state.inspectorOpen),
      openInspectorTab: tab => setInspectorOpen(true, tab),
      toggleZenMode: () => setZenMode(!state.zenMode),
      toggleSidebarRail: () => setSidebarCollapsed(!state.sidebarCollapsed),
      onLifecycle: onAgentLifecycle,
      getModules: () => ({
        featureFlags: state.featureFlags,
        agentFsm: state.agentFsm,
        widgetRegistry: state.widgetRegistry,
        sandboxBridge: state.sandboxBridge,
      }),
      refresh: () => {
        refreshStatusAndCost().catch(() => {});
        if (state.inspectorOpen) renderInspector().catch(() => {});
      },
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setup);
  } else {
    setup();
  }
})();
