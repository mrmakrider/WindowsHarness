// mcp-manager.js — MCP Servers management panel (render, connect/disconnect,
// enable/disable, add, delete, and inspect tools for each registered server).

(function () {
  const LIST_EL = () => document.getElementById('mcpServerList');
  const STATUS_EL = () => document.getElementById('mcpStatusLine');

  let servers = [];
  let allTools = [];
  let presets = [];
  let workspaceBannerHtml = '';

  function activeWorkspacePath() {
    const pill = document.getElementById('workspacePathLabel');
    return (typeof currentSettings !== 'undefined' && currentSettings?.currentWorkspace) || (pill && pill.title) || '';
  }

  function escapeHtml(s) {
    if (window.__harnessEscapeHtml) return window.__harnessEscapeHtml(s);
    return String(s ?? '').replace(
      /[&<>"']/g,
      c =>
        ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#39;',
        })[c],
    );
  }

  async function api(path, opts) {
    const r = await fetch(path, opts);
    let j = {};
    try {
      j = await r.json();
    } catch {
      /* non-JSON */
    }
    if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
    return j;
  }

  function showStatus(msg, kind) {
    const el = STATUS_EL();
    if (!el) return;
    el.textContent = msg;
    el.className = 'mcp-statusline ' + (kind || 'info');
  }

  function statusMeta(s) {
    const st = (s.status || 'idle').toLowerCase();
    const map = {
      connected: ['✓', 'ok'],
      idle: ['∘', 'idle'],
      disabled: ['⛔', 'disabled'],
      error: ['✗', 'error'],
      auth: ['🔑', 'auth'],
    };
    const [dot, cls] = map[st] || ['·', 'idle'];
    return { dot, cls, st };
  }

  async function loadMcpServers() {
    const listEl = LIST_EL();
    if (!listEl) return;
    listEl.innerHTML = '<div class="mcp-empty">Loading MCP servers…</div>';
    try {
      servers = await api('/api/mcp/servers');
      try {
        allTools = (await api('/api/mcp/tools')).tools || [];
      } catch {
        allTools = [];
      }
      try {
        presets = await api('/api/mcp/presets');
      } catch {
        presets = [];
      }
      await renderWorkspaceBanner();
      renderList();
    } catch (e) {
      listEl.innerHTML = '<div class="mcp-empty">Failed to load MCP servers: ' + escapeHtml(e.message) + '</div>';
    }
  }

  async function renderWorkspaceBanner() {
    workspaceBannerHtml = '';
    const wsPath = activeWorkspacePath();
    let ws;
    try {
      const q = wsPath ? `?path=${encodeURIComponent(wsPath)}` : '';
      ws = await api('/api/mcp/workspace' + q);
    } catch {
      return;
    }
    if (!ws || !ws.hasConfig) return;
    const items = Array.isArray(ws.trustItems) ? ws.trustItems : [];
    const pendingCount = items.filter(it => it.state === 'new' || it.state === 'changed').length;
    if (ws.approved && pendingCount === 0 && ws.mode !== 'block_all') return;

    const rowsHtml = items
      .map(it => {
        const checked = it.approved || it.state === 'new' || it.state === 'changed' ? 'checked' : '';
        return (
          '<label class="mcp-trust-item-row">' +
          '<span><input type="checkbox" class="mcp-trust-cb" value="' +
          escapeHtml(it.key) +
          '" ' +
          checked +
          ' /> <strong>' +
          escapeHtml(it.name) +
          '</strong> <span class="mcp-type-badge">' +
          escapeHtml(it.state) +
          '</span></span>' +
          '<span style="color:var(--text-muted); font-size:11px;">' +
          escapeHtml(it.summary || '') +
          '</span></label>'
        );
      })
      .join('');

    workspaceBannerHtml =
      '<div class="mcp-workspace-banner" data-workspace-banner style="flex-direction:column; align-items:stretch; gap:8px;">' +
      '<div class="mcp-ws-text">' +
      '<strong>Allow this workspace’s tools? (Per-item trust)</strong>' +
      '<div style="font-size:12px; color:var(--text-muted);">Choose which servers may run. Editing instructions never re-prompts.</div>' +
      '</div>' +
      rowsHtml +
      '<div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">' +
      '<select id="mcpTrustModeSelect" class="btn-secondary btn-sm">' +
      '<option value="ask_changes"' +
      (ws.mode === 'ask_changes' ? ' selected' : '') +
      '>Ask new &amp; changed</option>' +
      '<option value="ask_new"' +
      (ws.mode === 'ask_new' ? ' selected' : '') +
      '>Ask new only</option>' +
      '<option value="trust_all"' +
      (ws.mode === 'trust_all' ? ' selected' : '') +
      '>Trust everything</option>' +
      '<option value="block_all"' +
      (ws.mode === 'block_all' ? ' selected' : '') +
      '>Never run them</option>' +
      '</select>' +
      '<button class="btn-primary btn-sm" data-action="save-workspace-trust">Save Trust Choices</button>' +
      '<button class="btn-secondary btn-sm" data-action="approve-workspace">Approve All</button>' +
      '</div></div>';
  }

  function toolNames(serverId) {
    return allTools
      .filter(t => t.serverId === serverId)
      .map(t => (t.tool && t.tool.name) || '')
      .filter(Boolean);
  }

  function renderList() {
    const listEl = LIST_EL();
    if (!listEl) return;
    const existingNames = new Set(servers.map(s => String(s.id || s.name || '').toLowerCase()));
    const availablePresets = (Array.isArray(presets) ? presets : []).filter(
      p => !existingNames.has(String(p.id || p.name || '').toLowerCase()),
    );
    const presetsHtml = availablePresets.length
      ? '<div class="mcp-presets-section" style="margin-top:16px;">' +
        '<div style="font-size:12px; font-weight:600; color:var(--text-muted); margin-bottom:8px;">Recommended Presets</div>' +
        availablePresets
          .map(
            p =>
              '<div class="mcp-server-row">' +
              '<div class="mcp-server-main">' +
              '<span class="mcp-dot idle" title="preset"></span>' +
              '<div class="mcp-server-info">' +
              '<div class="mcp-server-name">' +
              escapeHtml(p.name) +
              ' <span class="mcp-type-badge">' +
              escapeHtml(p.type || 'stdio') +
              '</span></div>' +
              '<div class="mcp-server-desc">' +
              escapeHtml(p.description || '') +
              '</div></div>' +
              '<div class="mcp-server-actions">' +
              '<button class="btn-secondary btn-sm" data-action="add-preset" data-id="' +
              escapeHtml(p.id) +
              '">+ Add Preset</button>' +
              '</div></div></div>',
          )
          .join('') +
        '</div>'
      : '';

    if (!servers.length) {
      listEl.innerHTML =
        workspaceBannerHtml +
        '<div class="mcp-empty">No MCP servers registered yet. Use “+ Add Server”.</div>' +
        presetsHtml;
      return;
    }
    const serversHtml = servers
      .map(s => {
        const meta = statusMeta(s);
        const isBuiltin = s.type === 'builtin';
        const isConnected = meta.st === 'connected';
        const tools = toolNames(s.id);
        const toolCount = s.toolsCount ?? tools.length;
        const chips = tools.length
          ? tools.map(t => '<span class="mcp-tool-chip">' + escapeHtml(t) + '</span>').join('')
          : '<span class="mcp-no-tools">no tools listed</span>';

        const actions = [];
        if (toolCount > 0 || tools.length > 0) {
          actions.push(
            '<button class="btn-secondary btn-sm" data-action="toggle-tools" data-id="' +
              escapeHtml(s.id) +
              '">Tools (' +
              toolCount +
              ')</button>',
          );
        }
        if (!isBuiltin) {
          actions.push(
            isConnected
              ? '<button class="btn-secondary btn-sm" data-action="disconnect" data-id="' +
                  escapeHtml(s.id) +
                  '">Disconnect</button>'
              : '<button class="btn-secondary btn-sm" data-action="connect" data-id="' +
                  escapeHtml(s.id) +
                  '">Connect</button>',
          );
          if (meta.st === 'auth') {
            actions.push(
              '<button class="btn-secondary btn-sm" data-action="authenticate" data-id="' +
                escapeHtml(s.id) +
                '">Authenticate</button>',
            );
          }
          actions.push(
            '<button class="btn-secondary btn-sm" data-action="toggle" data-id="' +
              escapeHtml(s.id) +
              '">' +
              (s.enabled ? 'Disable' : 'Enable') +
              '</button>',
          );
          actions.push(
            '<button class="btn-danger btn-sm" data-action="delete" data-id="' + escapeHtml(s.id) + '">Delete</button>',
          );
        }

        return (
          '<div class="mcp-server-row">' +
          '<div class="mcp-server-main">' +
          '<span class="mcp-dot ' +
          meta.cls +
          '" title="' +
          meta.st +
          '"></span>' +
          '<div class="mcp-server-info">' +
          '<div class="mcp-server-name">' +
          escapeHtml(s.name) +
          ' <span class="mcp-type-badge">' +
          escapeHtml(s.type) +
          '</span></div>' +
          '<div class="mcp-server-desc">' +
          escapeHtml(s.description || '') +
          '</div>' +
          '<div class="mcp-server-meta">' +
          meta.dot +
          ' ' +
          meta.st +
          ' · ' +
          toolCount +
          ' tools</div>' +
          '</div>' +
          '<div class="mcp-server-actions">' +
          actions.join('') +
          '</div>' +
          '</div>' +
          '<div class="mcp-tools hidden">' +
          chips +
          '</div>' +
          '</div>'
        );
      })
      .join('');
    listEl.innerHTML = workspaceBannerHtml + serversHtml + presetsHtml;
  }

  async function act(action, id, btnEl) {
    try {
      if (action === 'toggle-tools') {
        const row = btnEl && btnEl.closest('.mcp-server-row');
        const toolsEl = row && row.querySelector('.mcp-tools');
        if (toolsEl) toolsEl.classList.toggle('hidden');
        return;
      } else if (action === 'add-preset') {
        const preset = (Array.isArray(presets) ? presets : []).find(p => p.id === id);
        if (!preset) return;
        await api('/api/mcp/servers', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(preset),
        });
        showStatus('Added preset: ' + preset.name, 'success');
      } else if (action === 'connect') {
        await api('/api/mcp/connect/' + encodeURIComponent(id), { method: 'POST' });
      } else if (action === 'disconnect') {
        await api('/api/mcp/disconnect/' + encodeURIComponent(id), { method: 'POST' });
      } else if (action === 'authenticate') {
        const r = await api('/api/mcp/auth/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id }),
        });
        const url = r && r.url ? r.url : null;
        if (!url) {
          showStatus('Server did not return an authorization URL.', 'error');
          return;
        }
        // Open the OAuth authorization URL in the embedded browser so the user
        // can approve access; the redirect returns to this client via the
        // custom scheme handled in the browser (see below).
        if (window.openMcpOAuth) {
          window.openMcpOAuth(url, id);
        } else {
          window.open(url, '_blank');
        }
        showStatus('Authorization opened in browser. Complete it there, then re-check server status.', 'success');
      } else if (action === 'toggle') {
        const s = servers.find(x => x.id === id);
        await api('/api/mcp/servers/' + encodeURIComponent(id) + '/toggle', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: !s.enabled }),
        });
      } else if (action === 'delete') {
        const s = servers.find(x => x.id === id);
        const msg = 'Delete MCP server "' + (s?.name || id) + '"? This cannot be undone.';
        const ok =
          typeof showConfirm === 'function'
            ? await showConfirm(msg, { title: 'Delete MCP Server', okText: 'Delete', danger: true })
            : confirm(msg);
        if (!ok) return;
        await api('/api/mcp/servers/' + encodeURIComponent(id), { method: 'DELETE' });
      } else if (action === 'approve-workspace') {
        await api('/api/mcp/workspace/approve', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: activeWorkspacePath() || undefined }),
        });
        showStatus('Project MCP servers approved.', 'success');
      } else if (action === 'save-workspace-trust') {
        const cbs = Array.from(document.querySelectorAll('.mcp-trust-cb'));
        const approveKeys = cbs.filter(c => c.checked).map(c => c.value);
        const declineKeys = cbs.filter(c => !c.checked).map(c => c.value);
        const mode = document.getElementById('mcpTrustModeSelect')?.value || 'ask_changes';
        await api('/api/mcp/workspace/trust-mode', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: activeWorkspacePath() || undefined, mode }),
        });
        await api('/api/mcp/workspace/trust-items', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: activeWorkspacePath() || undefined, approveKeys, declineKeys }),
        });
        showStatus('Workspace per-item trust updated.', 'success');
      }
      await loadMcpServers();
    } catch (e) {
      showStatus(e.message, 'error');
    }
  }

  function setFormMode() {
    const t = document.getElementById('mcpFType').value;
    document.querySelectorAll('.mcp-stdio-field').forEach(el => el.classList.toggle('hidden', t !== 'stdio'));
    document.querySelectorAll('.mcp-url-field').forEach(el => el.classList.toggle('hidden', t !== 'url'));
  }

  function resetAddForm() {
    document.getElementById('mcpAddFormInner').reset();
    setFormMode();
  }

  async function submitAdd(e) {
    e.preventDefault();
    // If a paste is provided, parse it on the server and register each entry.
    const paste = document.getElementById('mcpFPaste').value.trim();
    if (paste) {
      try {
        const r = await api('/api/mcp/parse-paste', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ paste }),
        });
        const parsed = (r && r.servers) || [];
        if (!parsed.length) {
          showStatus('Nothing parseable found in the paste.', 'error');
          return;
        }
        const created = [];
        for (const s of parsed) {
          await api('/api/mcp/servers', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: s.name,
              type: s.type,
              command: s.command || '',
              args: s.args || [],
              env: s.env || {},
              headers: s.headers || {},
              url: s.url || '',
              enabled: s.enabled !== false,
              description: 'Imported from pasted config',
            }),
          });
          created.push(s.name);
        }
        showStatus('Imported ' + created.length + ' server(s): ' + created.join(', '), 'success');
        document.getElementById('mcpAddForm').classList.add('hidden');
        resetAddForm();
        await loadMcpServers();
        return;
      } catch (err) {
        showStatus('Paste failed: ' + err.message, 'error');
        return;
      }
    }

    const type = document.getElementById('mcpFType').value;
    const name = document.getElementById('mcpFName').value.trim();
    if (!name) {
      showStatus('A server name is required.', 'error');
      return;
    }
    const desc = document.getElementById('mcpFDesc').value.trim();
    const enabled = document.getElementById('mcpFEnabled').checked;
    const payload = { name, type, description: desc, enabled };

    if (type === 'stdio') {
      payload.command = document.getElementById('mcpFCommand').value.trim();
      payload.args = document.getElementById('mcpFArgs').value.trim().split(/\s+/).filter(Boolean);
    } else {
      payload.url = document.getElementById('mcpFUrl').value.trim();
      if (!/^https?:\/\//i.test(payload.url)) {
        showStatus('A valid http(s):// URL is required for URL-type servers.', 'error');
        return;
      }
      const token = document.getElementById('mcpFToken').value.trim();
      const tokenFile = document.getElementById('mcpFTokenFile').value.trim();
      const auth = { kind: 'bearer' };
      if (token) auth.token = token;
      if (tokenFile) {
        auth.tokenFile = tokenFile;
        auth.tokenPath = document.getElementById('mcpFTokenPath').value;
      }
      payload.auth = auth;
    }

    try {
      await api('/api/mcp/servers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      showStatus('Server registered: ' + name, 'success');
      document.getElementById('mcpAddForm').classList.add('hidden');
      resetAddForm();
      await loadMcpServers();
    } catch (err) {
      showStatus('Failed to add server: ' + err.message, 'error');
    }
  }

  function setupMcpManager() {
    document.getElementById('mcpRefreshBtn').addEventListener('click', loadMcpServers);

    document.getElementById('mcpAddBtn').addEventListener('click', () => {
      const form = document.getElementById('mcpAddForm');
      form.classList.toggle('hidden');
      if (!form.classList.contains('hidden')) resetAddForm();
    });

    document.getElementById('mcpCancelAdd').addEventListener('click', () => {
      document.getElementById('mcpAddForm').classList.add('hidden');
    });

    document.getElementById('mcpAddFormInner').addEventListener('submit', submitAdd);
    document.getElementById('mcpFType').addEventListener('change', setFormMode);

    const parsePasteBtn = document.getElementById('mcpParsePasteBtn');
    if (parsePasteBtn) {
      parsePasteBtn.addEventListener('click', async () => {
        const paste = document.getElementById('mcpFPaste').value.trim();
        if (!paste) {
          showStatus('Paste something first.', 'error');
          return;
        }
        try {
          const r = await api('/api/mcp/parse-paste', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ paste }),
          });
          const parsed = (r && r.servers) || [];
          if (!parsed.length) {
            showStatus('Nothing parseable found.', 'error');
            return;
          }
          const first = parsed[0];
          document.getElementById('mcpFName').value = first.name || '';
          document.getElementById('mcpFType').value = first.type === 'http' || first.type === 'sse' ? 'url' : 'stdio';
          document.getElementById('mcpFCommand').value = first.command || '';
          document.getElementById('mcpFArgs').value = (first.args || []).join(' ');
          document.getElementById('mcpFUrl').value = first.url || '';
          setFormMode();
          showStatus('Parsed ' + parsed.length + ' server(s). Review, then Add.', 'success');
        } catch (err) {
          showStatus('Parse failed: ' + err.message, 'error');
        }
      });
    }

    document.getElementById('mcpServerList').addEventListener('click', async ev => {
      const btn = ev.target.closest('button[data-action]');
      if (!btn) return;
      ev.preventDefault();
      await act(btn.dataset.action, btn.dataset.id, btn);
    });

    // OAuth callback: the authorization server redirects to
    // `windows-harness://mcp/oauth?code=...&state=...`. A native handler
    // (host app) forwards that payload here, or we poll the token endpoint
    // via the /api/mcp/auth/complete route when a manual callback URL is
    // provided. Expose it for the harness shell.
    window.completeMcpOAuth = async (code, state) => {
      try {
        const r = await api('/api/mcp/auth/complete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code, state }),
        });
        if (r && r.serverName) {
          showStatus('Authenticated ' + r.serverName, 'success');
        }
      } catch (e) {
        showStatus('OAuth completion failed: ' + e.message, 'error');
      }
      await loadMcpServers();
    };
  }

  window.setupMcpManager = setupMcpManager;
  window.loadMcpServers = loadMcpServers;
})();
